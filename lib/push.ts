import webpush from "web-push"
import { createAdminClient } from "@/lib/supabase/admin"

const PUBLIC_KEY = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY
const PRIVATE_KEY = process.env.VAPID_PRIVATE_KEY
const SUBJECT = process.env.VAPID_SUBJECT || "mailto:innocentmanda70@gmail.com"

let configured = false
function ensureConfigured() {
    if (configured) return true
    if (!PUBLIC_KEY || !PRIVATE_KEY) {
        console.warn("[push] VAPID keys not configured; push notifications disabled")
        return false
    }
    webpush.setVapidDetails(SUBJECT, PUBLIC_KEY, PRIVATE_KEY)
    configured = true
    return true
}

export interface PushPayload {
    title: string
    body: string
    /** Group key — repeated notifications with the same tag collapse. */
    tag?: string
    /** Where to deep-link when the user clicks. */
    url?: string
    /** Optional: 'chat' | 'task' — used by SW for focus suppression. */
    type?: "chat" | "task"
    /** When type='chat', supply the channel id so the SW can suppress
     *  the popup if the user already has that channel focused. */
    channelId?: string
    icon?: string
    badge?: string
}

/**
 * Send a push payload to every active subscription owned by `userId`.
 * Skips silently if push is not configured or the user has it disabled.
 * Cleans up subscriptions that the push service rejects (404/410).
 */
export async function sendPushToUser(userId: string, payload: PushPayload): Promise<void> {
    if (!ensureConfigured()) return
    const admin = await createAdminClient()

    const { data: profile } = await admin
        .from("profiles")
        .select("push_notifications_enabled")
        .eq("id", userId)
        .maybeSingle()
    if (profile && profile.push_notifications_enabled === false) return

    const { data: subs } = await admin
        .from("push_subscriptions")
        .select("id, endpoint, p256dh, auth")
        .eq("user_id", userId)

    if (!subs || subs.length === 0) return

    const body = JSON.stringify({
        title: payload.title,
        body: payload.body,
        tag: payload.tag,
        url: payload.url || "/dashboard",
        type: payload.type,
        channelId: payload.channelId,
        icon: payload.icon || "/icon-192.png",
        badge: payload.badge || "/icon-192.png",
    })

    const deadIds: string[] = []
    await Promise.all(
        subs.map(async (s) => {
            try {
                await webpush.sendNotification(
                    { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
                    body
                )
            } catch (err: any) {
                const status = err?.statusCode
                if (status === 404 || status === 410) {
                    deadIds.push(s.id)
                } else {
                    console.error("[push] send failed for", s.endpoint.slice(0, 60), status, err?.body)
                }
            }
        })
    )

    if (deadIds.length > 0) {
        await admin.from("push_subscriptions").delete().in("id", deadIds)
    } else {
        const ids = subs.map((s) => s.id)
        await admin
            .from("push_subscriptions")
            .update({ last_used_at: new Date().toISOString() })
            .in("id", ids)
    }
}

export async function sendPushToUsers(userIds: string[], payload: PushPayload): Promise<void> {
    const unique = Array.from(new Set(userIds.filter(Boolean)))
    if (unique.length === 0) return
    await Promise.all(unique.map((id) => sendPushToUser(id, payload)))
}
