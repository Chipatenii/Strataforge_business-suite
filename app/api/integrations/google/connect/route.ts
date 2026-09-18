import { serverError } from "@/lib/api-errors"
import { createClient } from "@/lib/supabase/server"
import { buildAuthUrl } from "@/lib/google/drive"
import { hasPermission } from "@/lib/permissions"
import type { UserProfile } from "@/lib/types"
import { NextResponse } from "next/server"
import { createOAuthState } from "@/lib/oauth-state"

// GET /api/integrations/google/connect — start OAuth flow (admin only)
export async function GET() {
    try {
        const supabase = await createClient()
        const { data: { user } } = await supabase.auth.getUser()
        if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

        const { data: profile } = await supabase.from("profiles").select("role").eq("id", user.id).single()
        if (!hasPermission(profile?.role as UserProfile["role"] | undefined, "integrations:write")) {
            return NextResponse.json({ error: "Only admins can connect Google Drive" }, { status: 403 })
        }

        // Signed, nonced, expiring state. The previous scheme was a pure
        // function of the user id, so it never changed and never expired.
        const state = createOAuthState(user.id)

        return NextResponse.redirect(buildAuthUrl(state))
    } catch (error: any) {
        console.error("Google connect error:", error)
        return serverError(error, "Failed to start OAuth", 500)
    }
}
