import { serverError } from "@/lib/api-errors"
import { createClient } from "@/lib/supabase/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { NextRequest, NextResponse } from "next/server"

export const runtime = "nodejs"

// PATCH /api/chat/channels/:id/mute  body: { is_muted: boolean, muted_until?: string|null }
export async function PATCH(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
    try {
        const { id: channelId } = await ctx.params
        if (!channelId) return NextResponse.json({ error: "channel id required" }, { status: 400 })

        const supabase = await createClient()
        const { data: { user } } = await supabase.auth.getUser()
        if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

        const body = await request.json()
        const isMuted = !!body?.is_muted
        const mutedUntil: string | null = body?.muted_until ?? null

        const admin = await createAdminClient()
        const { data: membership } = await admin
            .from("chat_channel_members")
            .select("id")
            .eq("channel_id", channelId)
            .eq("user_id", user.id)
            .maybeSingle()
        if (!membership) return NextResponse.json({ error: "Not a member" }, { status: 403 })

        const { error } = await admin
            .from("chat_channel_members")
            .update({ is_muted: isMuted, muted_until: mutedUntil })
            .eq("id", membership.id)
        if (error) throw error

        return NextResponse.json({ ok: true, is_muted: isMuted, muted_until: mutedUntil })
    } catch (error: any) {
        console.error("PATCH /api/chat/channels/:id/mute error:", error)
        return serverError(error, "Internal server error", 500)
    }
}
