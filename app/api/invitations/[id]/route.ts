import { createAdminClient } from "@/lib/supabase/admin"
import { createClient } from "@/lib/supabase/server"
import { type NextRequest, NextResponse } from "next/server"

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params

    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const admin = await createAdminClient()

    // Caller must be owner/admin of the same org as the invitation.
    const { data: invitation } = await admin
      .from("invitations")
      .select("id, organization_id, accepted_at")
      .eq("id", id)
      .maybeSingle()

    if (!invitation) {
      return NextResponse.json({ error: "Invitation not found" }, { status: 404 })
    }
    if (invitation.accepted_at) {
      return NextResponse.json({ error: "Invitation already accepted" }, { status: 409 })
    }

    const { data: membership } = await admin
      .from("memberships")
      .select("role")
      .eq("user_id", user.id)
      .eq("organization_id", invitation.organization_id)
      .in("role", ["owner", "admin"])
      .maybeSingle()

    if (!membership) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 })
    }

    const { error: updateError } = await admin
      .from("invitations")
      .update({ revoked_at: new Date().toISOString() })
      .eq("id", id)
      .is("accepted_at", null)
      .is("revoked_at", null)

    if (updateError) {
      console.error("[invitations] revoke failed:", updateError)
      return NextResponse.json({ error: "Could not revoke invitation" }, { status: 500 })
    }

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error("[invitations] DELETE unexpected:", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
