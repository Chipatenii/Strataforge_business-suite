import { serverError } from "@/lib/api-errors"
import { createClient } from "@/lib/supabase/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { isStaffRole } from "@/lib/permissions"
import type { UserProfile } from "@/lib/types"
import { NextResponse } from "next/server"

// GET /api/chat/members — staff directory used by mention picker, DM dialog,
// member-add multi-select, etc. Uses the admin (service-role) client to
// bypass profiles RLS, then gates by staff role at the API layer. We expose
// only safe fields — no hourly_rate, no auth metadata.
export async function GET() {
    try {
        const supabase = await createClient()
        const { data: { user } } = await supabase.auth.getUser()
        if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

        const admin = await createAdminClient()
        const { data: profile } = await admin.from("profiles").select("role").eq("id", user.id).maybeSingle()
        if (!isStaffRole(profile?.role as UserProfile["role"] | undefined)) {
            return NextResponse.json({ error: "Forbidden" }, { status: 403 })
        }

        const { data, error } = await admin
            .from("profiles")
            .select("id, full_name, avatar_url, role, email")
            .neq("role", "client")
            .order("full_name", { ascending: true })
        if (error) throw error
        return NextResponse.json(data || [])
    } catch (error: any) {
        console.error("GET /api/chat/members error:", error)
        return serverError(error, "Internal server error", 500)
    }
}
