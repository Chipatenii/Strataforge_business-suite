import { serverError } from "@/lib/api-errors"
import { createClient } from "@/lib/supabase/server"
import { NextRequest, NextResponse } from "next/server"

// POST /api/chat/messages/[id]/reactions  body: { emoji }
// Toggles the reaction for the current user.
export async function POST(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
    try {
        const { id } = await ctx.params
        const supabase = await createClient()
        const { data: { user } } = await supabase.auth.getUser()
        if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

        const body = await request.json()
        const emoji = (body.emoji || "").toString().slice(0, 8)
        if (!emoji) return NextResponse.json({ error: "emoji required" }, { status: 400 })

        const { data: existing } = await supabase
            .from("chat_message_reactions")
            .select("id")
            .eq("message_id", id)
            .eq("user_id", user.id)
            .eq("emoji", emoji)
            .maybeSingle()

        if (existing) {
            const { error } = await supabase.from("chat_message_reactions").delete().eq("id", existing.id)
            if (error) throw error
            return NextResponse.json({ toggled: "off" })
        } else {
            const { error } = await supabase
                .from("chat_message_reactions")
                .insert({ message_id: id, user_id: user.id, emoji })
            if (error) throw error
            return NextResponse.json({ toggled: "on" })
        }
    } catch (error: any) {
        console.error("POST /api/chat/messages/[id]/reactions error:", error)
        return serverError(error, "Internal server error", 500)
    }
}

// GET /api/chat/messages/[id]/reactions
export async function GET(_request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
    try {
        const { id } = await ctx.params
        const supabase = await createClient()
        const { data: { user } } = await supabase.auth.getUser()
        if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

        const { data, error } = await supabase
            .from("chat_message_reactions")
            .select("*")
            .eq("message_id", id)
        if (error) throw error
        return NextResponse.json(data || [])
    } catch (error: any) {
        return serverError(error, "Internal server error", 500)
    }
}
