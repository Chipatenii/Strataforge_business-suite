import { serverError } from "@/lib/api-errors"
import { createClient } from "@/lib/supabase/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { NextRequest, NextResponse } from "next/server"

export const runtime = "nodejs"

// POST /api/push/subscribe — store a browser PushSubscription for the current user
export async function POST(request: NextRequest) {
    try {
        const supabase = await createClient()
        const { data: { user } } = await supabase.auth.getUser()
        if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

        const body = await request.json()
        const endpoint: string | undefined = body?.endpoint
        const p256dh: string | undefined = body?.keys?.p256dh
        const auth: string | undefined = body?.keys?.auth
        const userAgent: string | null = request.headers.get("user-agent")

        if (!endpoint || !p256dh || !auth) {
            return NextResponse.json({ error: "Invalid subscription" }, { status: 400 })
        }

        const admin = await createAdminClient()
        // Idempotent upsert — endpoint is unique. If the same endpoint is
        // re-subscribed by a different user (rare but possible after device
        // hand-off), the row gets re-owned.
        const { error } = await admin
            .from("push_subscriptions")
            .upsert(
                {
                    user_id: user.id,
                    endpoint,
                    p256dh,
                    auth,
                    user_agent: userAgent,
                    last_used_at: new Date().toISOString(),
                },
                { onConflict: "endpoint" }
            )
        if (error) throw error

        return NextResponse.json({ ok: true })
    } catch (error: any) {
        console.error("POST /api/push/subscribe error:", error)
        return serverError(error, "Internal server error", 500)
    }
}

// DELETE /api/push/subscribe — remove a single endpoint for the current user
export async function DELETE(request: NextRequest) {
    try {
        const supabase = await createClient()
        const { data: { user } } = await supabase.auth.getUser()
        if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

        const body = await request.json().catch(() => ({}))
        const endpoint: string | undefined = body?.endpoint
        if (!endpoint) return NextResponse.json({ error: "endpoint required" }, { status: 400 })

        const admin = await createAdminClient()
        const { error } = await admin
            .from("push_subscriptions")
            .delete()
            .eq("user_id", user.id)
            .eq("endpoint", endpoint)
        if (error) throw error

        return NextResponse.json({ ok: true })
    } catch (error: any) {
        console.error("DELETE /api/push/subscribe error:", error)
        return serverError(error, "Internal server error", 500)
    }
}
