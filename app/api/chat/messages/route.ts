import { serverError } from "@/lib/api-errors"
import { createClient } from "@/lib/supabase/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { NextRequest, NextResponse } from "next/server"
import { sendPushToUsers } from "@/lib/push"

export const runtime = "nodejs"

const MENTION_RE = /(?:^|\s)@([\w.-]+)/g

interface IncomingAttachment {
    path: string
    file_url: string
    file_name: string
    mime_type?: string | null
    size_bytes?: number | null
}

// GET /api/chat/messages?channel_id=xxx&limit=50&before=timestamp
export async function GET(request: NextRequest) {
    try {
        const supabase = await createClient()
        const { data: { user } } = await supabase.auth.getUser()
        if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

        const { searchParams } = new URL(request.url)
        const channelId = searchParams.get("channel_id")
        const limit = Math.min(parseInt(searchParams.get("limit") || "50"), 100)
        const before = searchParams.get("before")
        if (!channelId) return NextResponse.json({ error: "channel_id is required" }, { status: 400 })

        const admin = await createAdminClient()
        const { data: membership } = await admin
            .from("chat_channel_members")
            .select("id")
            .eq("channel_id", channelId)
            .eq("user_id", user.id)
            .maybeSingle()
        if (!membership) return NextResponse.json({ error: "Not a member" }, { status: 403 })

        let query = admin
            .from("chat_messages")
            .select("*, sender:profiles!chat_messages_sender_id_fkey(id, full_name, avatar_url, role)")
            .eq("channel_id", channelId)
            .order("created_at", { ascending: false })
            .limit(limit)
        if (before) query = query.lt("created_at", before)

        const { data: messages, error } = await query
        if (error) throw error

        const ids = (messages || []).map(m => m.id)
        const reactionsByMsg: Record<string, any[]> = {}
        const attachmentsByMsg: Record<string, any[]> = {}

        if (ids.length > 0) {
            const [{ data: reactions }, { data: attachments }] = await Promise.all([
                admin.from("chat_message_reactions").select("*").in("message_id", ids),
                admin.from("chat_attachments").select("*").in("message_id", ids),
            ])
            for (const r of reactions || []) {
                (reactionsByMsg[r.message_id] = reactionsByMsg[r.message_id] || []).push(r)
            }
            for (const a of attachments || []) {
                (attachmentsByMsg[a.message_id] = attachmentsByMsg[a.message_id] || []).push(a)
            }
        }

        // Update last_read_at
        await admin
            .from("chat_channel_members")
            .update({ last_read_at: new Date().toISOString() })
            .eq("channel_id", channelId)
            .eq("user_id", user.id)

        const enriched = (messages || []).map(m => ({
            ...m,
            reactions: reactionsByMsg[m.id] || [],
            attachments: attachmentsByMsg[m.id] || [],
        })).reverse()

        return NextResponse.json(enriched)
    } catch (error: any) {
        console.error("GET /api/chat/messages error:", error)
        return serverError(error, "Internal server error", 500)
    }
}

// POST /api/chat/messages — send a message (with optional attachments)
export async function POST(request: NextRequest) {
    try {
        const supabase = await createClient()
        const { data: { user } } = await supabase.auth.getUser()
        if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

        const body = await request.json()
        const { channel_id, content, reply_to, attachments } = body as {
            channel_id?: string
            content?: string
            reply_to?: string | null
            attachments?: IncomingAttachment[]
        }

        if (!channel_id) return NextResponse.json({ error: "channel_id is required" }, { status: 400 })
        const trimmed = (content || "").trim()
        const atts = Array.isArray(attachments) ? attachments : []
        if (!trimmed && atts.length === 0) {
            return NextResponse.json({ error: "Message is empty" }, { status: 400 })
        }

        const admin = await createAdminClient()
        const { data: membership } = await admin
            .from("chat_channel_members")
            .select("id")
            .eq("channel_id", channel_id)
            .eq("user_id", user.id)
            .maybeSingle()
        if (!membership) return NextResponse.json({ error: "Not a member" }, { status: 403 })

        const { data: message, error: msgErr } = await admin
            .from("chat_messages")
            .insert({
                channel_id,
                sender_id: user.id,
                content: trimmed || "",
                reply_to: reply_to || null,
            })
            .select("*, sender:profiles!chat_messages_sender_id_fkey(id, full_name, avatar_url, role)")
            .single()
        if (msgErr) throw msgErr

        if (atts.length > 0) {
            const rows = atts.map(a => ({
                message_id: message.id,
                file_url: a.file_url,
                file_name: a.file_name,
                mime_type: a.mime_type || null,
                size_bytes: a.size_bytes || null,
            }))
            await admin.from("chat_attachments").insert(rows)
        }

        // @mention notifications (best-effort)
        if (trimmed) {
            const tokens = new Set<string>()
            let m: RegExpExecArray | null
            while ((m = MENTION_RE.exec(trimmed)) !== null) tokens.add(m[1].toLowerCase())
            MENTION_RE.lastIndex = 0

            if (tokens.size > 0) {
                const { data: profiles } = await admin
                    .from("profiles")
                    .select("id, full_name, email")
                    .neq("role", "client")
                const matched: string[] = []
                for (const p of profiles || []) {
                    const slug = (p.full_name || "").toLowerCase().replace(/\s+/g, ".").replace(/[^\w.-]/g, "")
                    const emailLocal = (p.email || "").split("@")[0]?.toLowerCase()
                    if ((slug && tokens.has(slug)) || (emailLocal && tokens.has(emailLocal))) {
                        if (p.id !== user.id) matched.push(p.id)
                    }
                }

                if (matched.length > 0) {
                    const { data: senderProfile } = await admin
                        .from("profiles").select("full_name").eq("id", user.id).maybeSingle()
                    const { data: channelRow } = await admin
                        .from("chat_channels").select("name, is_dm").eq("id", channel_id).maybeSingle()
                    const senderName = senderProfile?.full_name || "Someone"
                    const where = channelRow?.is_dm ? "in a direct message" : `in #${channelRow?.name || "chat"}`
                    const preview = trimmed.length > 80 ? trimmed.slice(0, 80) + "…" : trimmed

                    const rows = matched.map(uid => ({
                        user_id: uid,
                        admin_id: uid,
                        type: "chat_mention",
                        message: `${senderName} mentioned you ${where}: ${preview}`,
                        task_id: message.id, // reused as message id pointer (see migration 050 note)
                        is_read: false,
                    }))
                    await admin.from("notifications").insert(rows)
                }
            }
        }

        // Push notifications: fan out to every channel member who:
        //   - is not the sender
        //   - has not muted this channel (or mute has expired)
        // The SW additionally suppresses the popup when the recipient already
        // has this channel focused.
        ;(async () => {
            try {
                const { data: members } = await admin
                    .from("chat_channel_members")
                    .select("user_id, is_muted, muted_until")
                    .eq("channel_id", channel_id)
                if (!members || members.length === 0) return

                const now = Date.now()
                const targets: string[] = []
                for (const m of members) {
                    if (m.user_id === user.id) continue
                    const mutedUntil = m.muted_until ? new Date(m.muted_until).getTime() : 0
                    const isMuted = m.is_muted && (!m.muted_until || mutedUntil > now)
                    if (isMuted) continue
                    targets.push(m.user_id)
                }
                if (targets.length === 0) return

                const { data: senderProfile } = await admin
                    .from("profiles").select("full_name").eq("id", user.id).maybeSingle()
                const { data: channelRow } = await admin
                    .from("chat_channels").select("name, is_dm").eq("id", channel_id).maybeSingle()

                const senderName = senderProfile?.full_name || "Someone"
                const hasAttachments = atts.length > 0
                const previewSource = trimmed || (hasAttachments ? `Sent ${atts.length} attachment${atts.length > 1 ? "s" : ""}` : "")
                const preview = previewSource.length > 120 ? previewSource.slice(0, 120) + "…" : previewSource

                const title = channelRow?.is_dm
                    ? senderName
                    : `${senderName} in #${channelRow?.name || "chat"}`

                await sendPushToUsers(targets, {
                    title,
                    body: preview,
                    tag: `chat-${channel_id}`,
                    url: `/dashboard?chat=${channel_id}`,
                    type: "chat",
                    channelId: channel_id,
                })
            } catch (pushErr) {
                console.error("[chat push] failed:", pushErr)
            }
        })()

        return NextResponse.json(message, { status: 201 })
    } catch (error: any) {
        console.error("POST /api/chat/messages error:", error)
        return serverError(error, "Internal server error", 500)
    }
}
