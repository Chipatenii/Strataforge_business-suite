import { serverError } from "@/lib/api-errors"
import { createClient } from "@/lib/supabase/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { NextRequest, NextResponse } from "next/server"
import { hasPermission } from "@/lib/permissions"
import type { UserProfile } from "@/lib/types"

// GET /api/chat/channels — list channels the user belongs to.
// Uses the admin client to read profile joins (profiles RLS hides other staff
// from most roles); access is gated by the caller's own channel membership.
export async function GET() {
    try {
        const supabase = await createClient()
        const { data: { user } } = await supabase.auth.getUser()
        if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

        const admin = await createAdminClient()

        const { data: memberships, error: memErr } = await admin
            .from("chat_channel_members")
            .select("channel_id, last_read_at")
            .eq("user_id", user.id)
        if (memErr) throw memErr

        const channelIds = (memberships || []).map(m => m.channel_id)
        if (channelIds.length === 0) return NextResponse.json([])

        const { data: channels, error: chErr } = await admin
            .from("chat_channels")
            .select("*, members:chat_channel_members(user_id, user:profiles!chat_channel_members_user_id_fkey(id, full_name, avatar_url, role))")
            .in("id", channelIds)
            .order("created_at", { ascending: true })
        if (chErr) throw chErr

        const enriched = await Promise.all((channels || []).map(async (ch) => {
            const { data: lastMsg } = await admin
                .from("chat_messages")
                .select("content, created_at, sender:profiles!chat_messages_sender_id_fkey(full_name)")
                .eq("channel_id", ch.id)
                .is("deleted_at", null)
                .order("created_at", { ascending: false })
                .limit(1)
                .maybeSingle()

            const membership = memberships?.find(m => m.channel_id === ch.id)
            const lastReadAt = membership?.last_read_at || new Date(0).toISOString()
            const { count: unreadCount } = await admin
                .from("chat_messages")
                .select("id", { count: "exact", head: true })
                .eq("channel_id", ch.id)
                .gt("created_at", lastReadAt)

            return { ...ch, last_message: lastMsg || null, unread_count: unreadCount || 0 }
        }))

        // Sort: unread first, then most recent activity
        enriched.sort((a, b) => {
            if ((a.unread_count > 0) !== (b.unread_count > 0)) return a.unread_count > 0 ? -1 : 1
            const aTime = a.last_message?.created_at || a.created_at
            const bTime = b.last_message?.created_at || b.created_at
            return bTime.localeCompare(aTime)
        })

        return NextResponse.json(enriched)
    } catch (error: any) {
        console.error("GET /api/chat/channels error:", error)
        return serverError(error, "Internal server error", 500)
    }
}

// POST /api/chat/channels — create a group channel or DM
export async function POST(request: NextRequest) {
    try {
        const supabase = await createClient()
        const { data: { user } } = await supabase.auth.getUser()
        if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

        const body = await request.json()
        const { name, description, is_dm, is_announcement, is_open, member_ids } = body
        const memberIds: string[] = Array.isArray(member_ids) ? member_ids : []

        const admin = await createAdminClient()
        const { data: profile } = await admin
            .from("profiles").select("role").eq("id", user.id).maybeSingle()
        const role = profile?.role as UserProfile["role"] | undefined
        if (!role || role === "client") return NextResponse.json({ error: "Forbidden" }, { status: 403 })

        if (is_dm) {
            if (memberIds.length !== 1 || memberIds[0] === user.id) {
                return NextResponse.json({ error: "DM requires exactly one other member" }, { status: 400 })
            }
            const peerId = memberIds[0]

            // Idempotency: find an existing DM between these two users
            const { data: existing } = await supabase
                .from("chat_channels")
                .select("id, members:chat_channel_members(user_id)")
                .eq("is_dm", true)
            const found = (existing || []).find(c => {
                const ids = (c.members || []).map((m: any) => m.user_id).sort()
                const wanted = [user.id, peerId].sort()
                return ids.length === 2 && ids[0] === wanted[0] && ids[1] === wanted[1]
            })
            if (found) {
                return NextResponse.json({ id: found.id }, { status: 200 })
            }

            const dmName = `dm:${[user.id, peerId].sort().join(":")}`
            const { data: channel, error: chErr } = await supabase
                .from("chat_channels")
                .insert({ name: dmName, description: null, is_dm: true, created_by: user.id })
                .select()
                .single()
            if (chErr) throw chErr

            const { error: memErr } = await supabase
                .from("chat_channel_members")
                .insert([{ channel_id: channel.id, user_id: user.id }, { channel_id: channel.id, user_id: peerId }])
            if (memErr) throw memErr

            return NextResponse.json(channel, { status: 201 })
        }

        // Group channel — owner/admin only
        if (!hasPermission(role, "chat:create_channel")) {
            return NextResponse.json({ error: "Only owners and admins can create channels" }, { status: 403 })
        }
        const trimmedName = (name || "").toString().trim().toLowerCase().replace(/\s+/g, "-").replace(/[^\w-]/g, "")
        if (!trimmedName) return NextResponse.json({ error: "Channel name is required" }, { status: 400 })

        const { data: channel, error: chErr } = await supabase
            .from("chat_channels")
            .insert({
                name: trimmedName,
                description: description || null,
                is_dm: false,
                is_announcement: !!is_announcement,
                is_open: !!is_open,
                created_by: user.id,
            })
            .select()
            .single()
        if (chErr) throw chErr

        let finalMemberIds: string[]
        if (is_open) {
            const { data: staff } = await admin
                .from("profiles")
                .select("id")
                .neq("role", "client")
            finalMemberIds = (staff || []).map((p: any) => p.id)
        } else {
            finalMemberIds = Array.from(new Set([user.id, ...memberIds]))
        }
        if (!finalMemberIds.includes(user.id)) finalMemberIds.push(user.id)

        const { error: memErr } = await supabase
            .from("chat_channel_members")
            .insert(finalMemberIds.map(uid => ({ channel_id: channel.id, user_id: uid })))
        if (memErr) throw memErr

        return NextResponse.json(channel, { status: 201 })
    } catch (error: any) {
        console.error("POST /api/chat/channels error:", error)
        return serverError(error, "Internal server error", 500)
    }
}
