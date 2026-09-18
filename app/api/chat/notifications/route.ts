import { serverError } from "@/lib/api-errors"
import { createClient } from "@/lib/supabase/server"
import { NextRequest, NextResponse } from "next/server"

// GET /api/chat/notifications — returns the caller's own chat_mention notifications
export async function GET() {
    try {
        const supabase = await createClient()
        const { data: { user } } = await supabase.auth.getUser()
        if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

        const { data, error } = await supabase
            .from("notifications")
            .select("*")
            .or(`user_id.eq.${user.id},admin_id.eq.${user.id}`)
            .eq("type", "chat_mention")
            .order("created_at", { ascending: false })
            .limit(50)
        if (error) throw error
        return NextResponse.json(data || [])
    } catch (error: any) {
        console.error("GET /api/chat/notifications error:", error)
        return serverError(error, "Internal server error", 500)
    }
}

// PATCH /api/chat/notifications  body: { id?: string; markAllRead?: boolean }
export async function PATCH(request: NextRequest) {
    try {
        const supabase = await createClient()
        const { data: { user } } = await supabase.auth.getUser()
        if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

        const body = await request.json()
        if (body.markAllRead) {
            const { error } = await supabase
                .from("notifications")
                .update({ is_read: true })
                .or(`user_id.eq.${user.id},admin_id.eq.${user.id}`)
                .eq("type", "chat_mention")
                .eq("is_read", false)
            if (error) throw error
            return NextResponse.json({ ok: true })
        }
        if (body.id) {
            const { error } = await supabase
                .from("notifications")
                .update({ is_read: true })
                .eq("id", body.id)
                .or(`user_id.eq.${user.id},admin_id.eq.${user.id}`)
            if (error) throw error
            return NextResponse.json({ ok: true })
        }
        return NextResponse.json({ error: "Invalid request" }, { status: 400 })
    } catch (error: any) {
        console.error("PATCH /api/chat/notifications error:", error)
        return serverError(error, "Internal server error", 500)
    }
}
