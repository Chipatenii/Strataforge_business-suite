import { createAdminClient } from "@/lib/supabase/admin"
import { createClient } from "@/lib/supabase/server"
import { NextResponse } from "next/server"

export async function GET() {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const admin = await createAdminClient()

    const { data: membership } = await admin
      .from("memberships")
      .select("role")
      .eq("user_id", user.id)
      .in("role", ["owner", "admin"])
      .limit(1)
      .maybeSingle()

    if (!membership) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 })
    }

    const { data, error } = await admin
      .from("invitable_roles")
      .select("role")
      .order("role", { ascending: true })

    if (error) throw error

    return NextResponse.json((data ?? []).map((r) => r.role as string))
  } catch (error) {
    console.error("[invitations/roles] GET unexpected:", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
