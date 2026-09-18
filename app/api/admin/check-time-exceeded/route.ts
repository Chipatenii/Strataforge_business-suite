import { serverError } from "@/lib/api-errors"
import { createAdminClient } from "@/lib/supabase/admin"
import { createClient } from "@/lib/supabase/server"
import { hasPermission } from "@/lib/permissions"
import type { UserProfile } from "@/lib/types"
import { NextResponse } from "next/server"

/**
 * API endpoint to check for tasks exceeding time estimates
 */
export async function POST() {
    try {
        const supabase = await createClient()
        const { data: { user } } = await supabase.auth.getUser()

        if (!user) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
        }

        const admin = await createAdminClient()
        const { data: profile } = await admin.from("profiles").select("role").eq("id", user.id).single()

        if (!hasPermission(profile?.role as UserProfile["role"] | undefined, "system:admin")) {
            return NextResponse.json({ error: "Forbidden (Admin only)" }, { status: 403 })
        }

        // Call the database function to check time exceeded
        const { error } = await admin.rpc("check_time_exceeded")

        if (error) {
            console.error("Error checking time exceeded:", error)
            return serverError(error, "Internal server error", 500)
        }

        return NextResponse.json({ success: true, message: "Time check completed" })
    } catch (error) {
        console.error("Error in check-time-exceeded POST:", error)
        return NextResponse.json({ error: "Internal server error" }, { status: 500 })
    }
}
