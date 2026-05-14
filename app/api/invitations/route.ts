import { createAdminClient } from "@/lib/supabase/admin"
import { createClient } from "@/lib/supabase/server"
import { sendInvitationEmail } from "@/lib/email"
import { type NextRequest, NextResponse } from "next/server"
import crypto from "node:crypto"

const INVITATION_EXPIRY_DAYS = Number(process.env.INVITATION_EXPIRY_DAYS) || 7

// Resolve the caller's owner/admin membership. Returns the org_id and the
// caller's full_name (for the email), or null if the caller can't invite.
async function resolveInviter(userId: string) {
  const admin = await createAdminClient()

  const { data: membership } = await admin
    .from("memberships")
    .select("organization_id, role")
    .eq("user_id", userId)
    .in("role", ["owner", "admin"])
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle()

  if (!membership) return null

  const { data: org } = await admin
    .from("organizations")
    .select("name")
    .eq("id", membership.organization_id)
    .single()

  const { data: profile } = await admin
    .from("profiles")
    .select("full_name")
    .eq("id", userId)
    .single()

  return {
    organizationId: membership.organization_id as string,
    organizationName: org?.name ?? "your organization",
    inviterName: profile?.full_name ?? null,
    role: membership.role as string,
  }
}

export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const inviter = await resolveInviter(user.id)
    if (!inviter) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 })
    }

    const body = await request.json().catch(() => null) as { email?: unknown; role?: unknown } | null
    const emailRaw = typeof body?.email === "string" ? body.email.trim().toLowerCase() : ""
    const roleRaw = typeof body?.role === "string" ? body.role.trim() : ""

    if (!emailRaw || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailRaw)) {
      return NextResponse.json({ error: "Valid email is required" }, { status: 400 })
    }
    if (!roleRaw) {
      return NextResponse.json({ error: "Role is required" }, { status: 400 })
    }

    const admin = await createAdminClient()

    // Validate role against the server-side allowlist (the DB is the source
    // of truth — never trust the body alone).
    const { data: allowedRole } = await admin
      .from("invitable_roles")
      .select("role")
      .eq("role", roleRaw)
      .maybeSingle()

    if (!allowedRole) {
      return NextResponse.json({ error: "Role is not invitable" }, { status: 400 })
    }

    // Don't invite an email that already has a membership in this org.
    const { data: existingProfile } = await admin
      .from("profiles")
      .select("id")
      .eq("email", emailRaw)
      .maybeSingle()

    if (existingProfile) {
      const { data: existingMembership } = await admin
        .from("memberships")
        .select("id")
        .eq("user_id", existingProfile.id)
        .eq("organization_id", inviter.organizationId)
        .maybeSingle()
      if (existingMembership) {
        return NextResponse.json({ error: "This email is already a member" }, { status: 409 })
      }
    }

    // Generate token. Plaintext only ever appears in the email + this response.
    const tokenBytes = crypto.randomBytes(32)
    const token = tokenBytes.toString("base64url")
    const tokenHash = crypto.createHash("sha256").update(token).digest()

    const expiresAt = new Date(Date.now() + INVITATION_EXPIRY_DAYS * 24 * 60 * 60 * 1000)

    const { data: invitation, error: insertError } = await admin
      .from("invitations")
      .insert({
        email: emailRaw,
        organization_id: inviter.organizationId,
        role: roleRaw,
        token_hash: `\\x${tokenHash.toString("hex")}`, // bytea hex literal
        expires_at: expiresAt.toISOString(),
        created_by: user.id,
      })
      .select("id")
      .single()

    if (insertError || !invitation) {
      console.error("[invitations] insert failed:", insertError)
      return NextResponse.json({ error: "Could not create invitation" }, { status: 500 })
    }

    const origin = request.nextUrl.origin
    const acceptUrl = `${origin}/auth/accept-invite?token=${encodeURIComponent(token)}`

    const emailResult = await sendInvitationEmail({
      to: emailRaw,
      inviterName: inviter.inviterName,
      organizationName: inviter.organizationName,
      role: roleRaw,
      acceptUrl,
      expiresAt,
    })

    if (!emailResult.success) {
      console.warn("[invitations] email send failed:", emailResult.error)
    }

    return NextResponse.json({
      id: invitation.id,
      email: emailRaw,
      role: roleRaw,
      expires_at: expiresAt.toISOString(),
      email_sent: emailResult.success,
      email_error: emailResult.success ? null : (emailResult.error ?? "Email could not be sent"),
      accept_url: acceptUrl,
    })
  } catch (error) {
    console.error("[invitations] POST unexpected:", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}

export async function GET() {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const inviter = await resolveInviter(user.id)
    if (!inviter) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 })
    }

    const admin = await createAdminClient()
    const { data, error } = await admin
      .from("invitations")
      .select("id, email, role, expires_at, accepted_at, revoked_at, created_at")
      .eq("organization_id", inviter.organizationId)
      .is("accepted_at", null)
      .is("revoked_at", null)
      .order("created_at", { ascending: false })

    if (error) throw error
    return NextResponse.json(data ?? [])
  } catch (error) {
    console.error("[invitations] GET unexpected:", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
