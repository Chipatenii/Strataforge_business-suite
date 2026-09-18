import { serverError } from "@/lib/api-errors"
import { createClient } from "@/lib/supabase/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { NextRequest, NextResponse } from "next/server"

// GET /api/chat/channels/[id]/members — uses admin client to read profile join
// (profiles RLS hides most staff from each other); access is gated by the
// caller's own channel membership first.
export async function GET(_request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
    try {
        const { id } = await ctx.params
        const supabase = await createClient()
        const { data: { user } } = await supabase.auth.getUser()
        if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

        const admin = await createAdminClient()
        const { data: myMembership } = await admin
            .from("chat_channel_members")
            .select("id")
            .eq("channel_id", id)
            .eq("user_id", user.id)
            .maybeSingle()
        const { data: callerProfile } = await admin
            .from("profiles").select("role").eq("id", user.id).maybeSingle()
        const callerRole = callerProfile?.role
        const isAdmin = callerRole === "owner" || callerRole === "admin"
        if (!myMembership && !isAdmin) {
            return NextResponse.json({ error: "Forbidden" }, { status: 403 })
        }

        const { data, error } = await admin
            .from("chat_channel_members")
            .select("user_id, joined_at, is_muted, muted_until, user:profiles!chat_channel_members_user_id_fkey(id, full_name, avatar_url, role, email)")
            .eq("channel_id", id)
            .order("joined_at", { ascending: true })
        if (error) throw error

        return NextResponse.json(data || [])
    } catch (error: any) {
        console.error("GET members error:", error)
        return serverError(error, "Internal server error", 500)
    }
}

// POST /api/chat/channels/[id]/members  body: { user_ids: string[] }
export async function POST(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
    try {
        const { id } = await ctx.params
        const supabase = await createClient()
        const { data: { user } } = await supabase.auth.getUser()
        if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

        const body = await request.json()
        const userIds: string[] = Array.isArray(body.user_ids) ? body.user_ids : []
        if (userIds.length === 0) return NextResponse.json({ error: "user_ids required" }, { status: 400 })

        // RLS will reject if the caller is neither admin nor creator
        const rows = userIds.map(uid => ({ channel_id: id, user_id: uid }))
        const { error } = await supabase
            .from("chat_channel_members")
            .upsert(rows, { onConflict: "channel_id,user_id", ignoreDuplicates: true })
        if (error) throw error

        return NextResponse.json({ ok: true })
    } catch (error: any) {
        console.error("POST members error:", error)
        return serverError(error, "Internal server error", 500)
    }
}

// DELETE /api/chat/channels/[id]/members?user_id=...
export async function DELETE(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
    try {
        const { id } = await ctx.params
        const supabase = await createClient()
        const { data: { user } } = await supabase.auth.getUser()
        if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

        const userId = new URL(request.url).searchParams.get("user_id")
        if (!userId) return NextResponse.json({ error: "user_id required" }, { status: 400 })

        const { error } = await supabase
            .from("chat_channel_members")
            .delete()
            .eq("channel_id", id)
            .eq("user_id", userId)
        if (error) throw error

        return NextResponse.json({ ok: true })
    } catch (error: any) {
        console.error("DELETE members error:", error)
        return serverError(error, "Internal server error", 500)
    }
}
