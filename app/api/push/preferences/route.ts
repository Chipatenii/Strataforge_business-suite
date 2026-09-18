import { serverError } from "@/lib/api-errors"
import { createClient } from "@/lib/supabase/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { NextRequest, NextResponse } from "next/server"

export const runtime = "nodejs"

// GET /api/push/preferences — current user's global push toggle
export async function GET() {
    try {
        const supabase = await createClient()
        const { data: { user } } = await supabase.auth.getUser()
        if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

        const admin = await createAdminClient()
        const { data } = await admin
            .from("profiles")
            .select("push_notifications_enabled")
            .eq("id", user.id)
            .maybeSingle()

        return NextResponse.json({
            push_notifications_enabled: data?.push_notifications_enabled ?? true,
        })
    } catch (error: any) {
        console.error("GET /api/push/preferences error:", error)
        return serverError(error, "Internal server error", 500)
    }
}

// PATCH /api/push/preferences  body: { enabled: boolean }
export async function PATCH(request: NextRequest) {
    try {
        const supabase = await createClient()
        const { data: { user } } = await supabase.auth.getUser()
        if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

        const body = await request.json()
        const enabled = !!body?.enabled

        const admin = await createAdminClient()
        const { error } = await admin
            .from("profiles")
            .update({ push_notifications_enabled: enabled })
            .eq("id", user.id)
        if (error) throw error

        return NextResponse.json({ ok: true, push_notifications_enabled: enabled })
    } catch (error: any) {
        console.error("PATCH /api/push/preferences error:", error)
        return serverError(error, "Internal server error", 500)
    }
}
