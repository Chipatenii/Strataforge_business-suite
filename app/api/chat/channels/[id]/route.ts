import { serverError } from "@/lib/api-errors"
import { createClient } from "@/lib/supabase/server"
import { NextRequest, NextResponse } from "next/server"

// PATCH /api/chat/channels/[id] — update name or description (admin/creator)
export async function PATCH(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
    try {
        const { id } = await ctx.params
        const supabase = await createClient()
        const { data: { user } } = await supabase.auth.getUser()
        if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

        const body = await request.json()
        const updates: Record<string, any> = {}
        if (typeof body.description === "string") updates.description = body.description.trim() || null
        if (typeof body.name === "string") {
            const cleaned = body.name.trim().toLowerCase().replace(/\s+/g, "-").replace(/[^\w-]/g, "")
            if (cleaned) updates.name = cleaned
        }
        if (Object.keys(updates).length === 0) {
            return NextResponse.json({ error: "Nothing to update" }, { status: 400 })
        }

        const { data, error } = await supabase
            .from("chat_channels")
            .update(updates)
            .eq("id", id)
            .select()
            .maybeSingle()
        if (error) throw error
        if (!data) return NextResponse.json({ error: "Forbidden" }, { status: 403 })

        return NextResponse.json(data)
    } catch (error: any) {
        console.error("PATCH /api/chat/channels/[id] error:", error)
        return serverError(error, "Internal server error", 500)
    }
}

// DELETE /api/chat/channels/[id] — admin or creator
export async function DELETE(_request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
    try {
        const { id } = await ctx.params
        const supabase = await createClient()
        const { data: { user } } = await supabase.auth.getUser()
        if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

        const { error } = await supabase.from("chat_channels").delete().eq("id", id)
        if (error) throw error
        return NextResponse.json({ ok: true })
    } catch (error: any) {
        console.error("DELETE /api/chat/channels/[id] error:", error)
        return serverError(error, "Internal server error", 500)
    }
}
