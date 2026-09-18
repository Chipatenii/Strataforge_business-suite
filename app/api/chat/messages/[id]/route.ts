import { serverError } from "@/lib/api-errors"
import { createClient } from "@/lib/supabase/server"
import { NextRequest, NextResponse } from "next/server"

const EDIT_WINDOW_MS = 15 * 60 * 1000

// PATCH — edit own message within 15 minutes
export async function PATCH(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
    try {
        const { id } = await ctx.params
        const supabase = await createClient()
        const { data: { user } } = await supabase.auth.getUser()
        if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

        const body = await request.json()
        const content = (body.content || "").toString().trim()
        if (!content) return NextResponse.json({ error: "content required" }, { status: 400 })

        const { data: existing } = await supabase
            .from("chat_messages")
            .select("id, sender_id, created_at, deleted_at")
            .eq("id", id)
            .maybeSingle()
        if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 })
        if (existing.deleted_at) return NextResponse.json({ error: "Cannot edit a deleted message" }, { status: 400 })
        if (existing.sender_id !== user.id) return NextResponse.json({ error: "Forbidden" }, { status: 403 })
        const age = Date.now() - new Date(existing.created_at).getTime()
        if (age > EDIT_WINDOW_MS) return NextResponse.json({ error: "Edit window has passed" }, { status: 403 })

        const { data, error } = await supabase
            .from("chat_messages")
            .update({ content, edited_at: new Date().toISOString() })
            .eq("id", id)
            .select()
            .maybeSingle()
        if (error) throw error
        return NextResponse.json(data)
    } catch (error: any) {
        console.error("PATCH /api/chat/messages/[id] error:", error)
        return serverError(error, "Internal server error", 500)
    }
}

// DELETE — soft-delete (sender or admin)
export async function DELETE(_request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
    try {
        const { id } = await ctx.params
        const supabase = await createClient()
        const { data: { user } } = await supabase.auth.getUser()
        if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

        const { data: existing } = await supabase
            .from("chat_messages")
            .select("id, sender_id, deleted_at")
            .eq("id", id)
            .maybeSingle()
        if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 })
        if (existing.deleted_at) return NextResponse.json({ ok: true })

        const { data: profile } = await supabase
            .from("profiles").select("role").eq("id", user.id).maybeSingle()
        const isAdmin = profile?.role === "owner" || profile?.role === "admin"
        if (existing.sender_id !== user.id && !isAdmin) {
            return NextResponse.json({ error: "Forbidden" }, { status: 403 })
        }

        const { error } = await supabase
            .from("chat_messages")
            .update({ deleted_at: new Date().toISOString(), content: "" })
            .eq("id", id)
        if (error) throw error

        return NextResponse.json({ ok: true })
    } catch (error: any) {
        console.error("DELETE /api/chat/messages/[id] error:", error)
        return serverError(error, "Internal server error", 500)
    }
}
