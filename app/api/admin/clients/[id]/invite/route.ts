import { createAdminClient } from "@/lib/supabase/admin"
import { createClient } from "@/lib/supabase/server"
import { hasPermission } from "@/lib/permissions"
import type { UserProfile } from "@/lib/types"
import { type NextRequest, NextResponse } from "next/server"

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: clientId } = await params
    
    // 1. Verify caller is an admin
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const admin = await createAdminClient()
    const { data: callerProfile } = await admin
      .from("profiles")
      .select("role")
      .eq("id", user.id)
      .single()

    if (!hasPermission(callerProfile?.role as UserProfile["role"] | undefined, "members:invite")) {
      return NextResponse.json({ error: "Forbidden. Admins only." }, { status: 403 })
    }

    // 2. Fetch the client details to get their email
    const { data: clientData, error: clientError } = await admin
      .from("clients")
      .select("email, name")
      .eq("id", clientId)
      .single()

    if (clientError || !clientData) {
      return NextResponse.json({ error: "Client not found or database error" }, { status: 404 })
    }

    if (!clientData.email) {
      return NextResponse.json({ error: "Client does not have an email address on file. Please update their profile first." }, { status: 400 })
    }

    // 3. Generate an invite link using the token_hash flow so the recipient
    //    can use it from any browser (PKCE links fail for admin-initiated flows
    //    because no verifier cookie exists in the recipient's browser).
    const origin =
      request.headers.get("origin") ||
      request.nextUrl.origin ||
      ""
    const redirectTo = `${origin}/auth/callback?next=/auth/reset-password`

    let linkData: Awaited<ReturnType<typeof admin.auth.admin.generateLink>>["data"] | null = null
    let linkType: "invite" | "recovery" = "invite"

    const inviteResult = await admin.auth.admin.generateLink({
      type: "invite",
      email: clientData.email,
      options: {
        data: { full_name: clientData.name },
        redirectTo,
      },
    })

    if (inviteResult.error) {
      const msg = inviteResult.error.message.toLowerCase()
      const userAlreadyExists =
        msg.includes("already") || msg.includes("registered") || msg.includes("exists")

      if (!userAlreadyExists) {
        console.error("Error generating invite link:", inviteResult.error)
        return NextResponse.json(
          { error: `Failed to invite user: ${inviteResult.error.message}` },
          { status: 500 },
        )
      }

      // Client already has an account — fall back to a recovery (password reset) link.
      const recoveryResult = await admin.auth.admin.generateLink({
        type: "recovery",
        email: clientData.email,
        options: { redirectTo },
      })

      if (recoveryResult.error) {
        console.error("Error generating recovery link:", recoveryResult.error)
        return NextResponse.json(
          { error: `Failed to generate link: ${recoveryResult.error.message}` },
          { status: 500 },
        )
      }

      linkData = recoveryResult.data
      linkType = "recovery"
    } else {
      linkData = inviteResult.data
    }

    const userId = linkData?.user?.id

    // 4. Upsert the profile as a 'client' role so the recipient lands on the
    //    client portal after sign-in. A DB trigger may already create the profile;
    //    upsert ensures our role + client_id mapping wins.
    if (userId) {
      const { error: profileError } = await admin
        .from("profiles")
        .upsert(
          {
            id: userId,
            full_name: clientData.name,
            email: clientData.email,
            role: "client",
            client_id: clientId,
          },
          { onConflict: "id" },
        )

      if (profileError) {
        console.error("Error creating/updating client profile:", profileError)
        return NextResponse.json(
          { error: "Generated link but failed to configure their client profile permissions." },
          { status: 500 },
        )
      }
    }

    // 5. Build the token_hash callback URL — our /auth/callback handler runs
    //    verifyOtp on it, which works regardless of where the recipient opens it.
    const hashedToken = linkData?.properties?.hashed_token
    const safeLink = hashedToken
      ? `${origin}/auth/callback?token_hash=${hashedToken}&type=${linkType}&next=/auth/reset-password`
      : (linkData?.properties?.action_link ?? null)

    return NextResponse.json({
      success: true,
      message:
        linkType === "invite"
          ? "Invitation link generated. Copy and send it to the client."
          : "Client already has an account. Generated a password reset link instead.",
      link_type: linkType,
      action_link: safeLink,
      user: linkData?.user,
    })

  } catch (error) {
    console.error("Unexpected error in client invite POST:", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
