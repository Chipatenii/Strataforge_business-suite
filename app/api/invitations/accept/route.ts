import { createAdminClient } from "@/lib/supabase/admin"
import { type NextRequest, NextResponse } from "next/server"
import crypto from "node:crypto"

// POST /api/invitations/accept
// Body: { token: string, full_name: string, password: string }
//
// Resolves the invitation by sha256(token), creates the auth user via the
// service role with `app_metadata.invitation_id` set. The DB trigger
// validates+consumes the invitation atomically and writes the membership.
// Role is read from the DB invitation row; any role in the body is ignored.
export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => null) as {
      token?: unknown
      full_name?: unknown
      password?: unknown
    } | null

    const token = typeof body?.token === "string" ? body.token : ""
    const fullName = typeof body?.full_name === "string" ? body.full_name.trim() : ""
    const password = typeof body?.password === "string" ? body.password : ""

    if (!token || !fullName || !password) {
      return NextResponse.json({ error: "token, full_name and password are required" }, { status: 400 })
    }
    if (password.length < 8) {
      return NextResponse.json({ error: "Password must be at least 8 characters" }, { status: 400 })
    }

    const tokenHash = crypto.createHash("sha256").update(token).digest()
    const tokenHashHex = `\\x${tokenHash.toString("hex")}`

    const admin = await createAdminClient()

    const { data: invitation, error: lookupError } = await admin
      .from("invitations")
      .select("id, email, organization_id, role, expires_at, accepted_at, revoked_at")
      .eq("token_hash", tokenHashHex)
      .maybeSingle()

    if (lookupError) {
      console.error("[invitations/accept] lookup failed:", lookupError)
      return NextResponse.json({ error: "Could not verify invitation" }, { status: 500 })
    }
    if (!invitation) {
      return NextResponse.json({ error: "Invitation not found" }, { status: 404 })
    }
    if (invitation.accepted_at) {
      return NextResponse.json({ error: "Invitation already accepted" }, { status: 410 })
    }
    if (invitation.revoked_at) {
      return NextResponse.json({ error: "Invitation revoked" }, { status: 410 })
    }
    if (new Date(invitation.expires_at) <= new Date()) {
      return NextResponse.json({ error: "Invitation expired" }, { status: 410 })
    }

    // Reject if a user already exists with this email — Scope A keeps the
    // accept flow strictly for new accounts.
    const { data: existing } = await admin
      .from("profiles")
      .select("id")
      .eq("email", invitation.email)
      .maybeSingle()

    if (existing) {
      return NextResponse.json(
        { error: "An account with this email already exists. Sign in and ask the owner to add you." },
        { status: 409 },
      )
    }

    const { error: createError } = await admin.auth.admin.createUser({
      email: invitation.email,
      password,
      email_confirm: true,
      user_metadata: { full_name: fullName },
      app_metadata: { invitation_id: invitation.id },
    })

    if (createError) {
      console.error("[invitations/accept] createUser failed:", createError)
      // The trigger raises check_violation for tampered/expired/etc — surface
      // a friendly message to the client.
      return NextResponse.json(
        { error: createError.message || "Could not create account" },
        { status: 400 },
      )
    }

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error("[invitations/accept] unexpected:", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}

// GET /api/invitations/accept?token=...
// Public preview: returns email + role so the accept page can show them
// read-only. Does not consume the invitation.
export async function GET(request: NextRequest) {
  try {
    const token = request.nextUrl.searchParams.get("token") ?? ""
    if (!token) {
      return NextResponse.json({ error: "token required" }, { status: 400 })
    }

    const tokenHash = crypto.createHash("sha256").update(token).digest()
    const tokenHashHex = `\\x${tokenHash.toString("hex")}`

    const admin = await createAdminClient()
    const { data: invitation } = await admin
      .from("invitations")
      .select("email, role, organization_id, expires_at, accepted_at, revoked_at")
      .eq("token_hash", tokenHashHex)
      .maybeSingle()

    if (!invitation) {
      return NextResponse.json({ error: "Invitation not found" }, { status: 404 })
    }
    if (invitation.accepted_at) {
      return NextResponse.json({ error: "Invitation already accepted" }, { status: 410 })
    }
    if (invitation.revoked_at) {
      return NextResponse.json({ error: "Invitation revoked" }, { status: 410 })
    }
    if (new Date(invitation.expires_at) <= new Date()) {
      return NextResponse.json({ error: "Invitation expired" }, { status: 410 })
    }

    const { data: org } = await admin
      .from("organizations")
      .select("name")
      .eq("id", invitation.organization_id)
      .single()

    return NextResponse.json({
      email: invitation.email,
      role: invitation.role,
      organization_name: org?.name ?? "",
      expires_at: invitation.expires_at,
    })
  } catch (error) {
    console.error("[invitations/accept] GET unexpected:", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
