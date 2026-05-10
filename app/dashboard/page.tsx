import { createClient } from "@/lib/supabase/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { redirect } from "next/navigation"
import { TeamMemberDashboard } from "@/components/team-member-dashboard"
import { AdminDashboard } from "@/components/admin-dashboard"
import { hasPermission, isAdminRole } from "@/lib/permissions"
import type { UserProfile } from "@/lib/types"

import { VADashboard } from "@/components/va-dashboard"

const SELF_SIGNUP_ROLES = new Set(["developer", "graphic_designer", "social_media_manager"])

export default async function DashboardPage() {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    redirect("/auth/login")
  }

  // Use admin client to bypass RLS and safely determine user role
  const admin = await createAdminClient()
  const { data: profile } = await admin.from("profiles").select("role, full_name, client_id").eq("id", user.id).single()
  const profileRole = profile?.role
  const normalizedEmail = user.email?.toLowerCase()

  if (profileRole !== "client" && normalizedEmail && profileRole && SELF_SIGNUP_ROLES.has(profileRole)) {
    const { data: clientMatch } = await admin
      .from("clients")
      .select("id")
      .ilike("email", normalizedEmail)
      .maybeSingle()

    if (clientMatch?.id) {
      const { error: updateError } = await admin
        .from("profiles")
        .update({ role: "client", client_id: clientMatch.id })
        .eq("id", user.id)
      if (updateError) {
        console.error("Failed to update client profile role:", updateError)
      } else {
        redirect("/client-portal")
      }
    }
  }

  if (profileRole === "client") {
    redirect("/client-portal")
  }

  if (profileRole === "virtual_assistant") {
    return (
      <VADashboard
        userId={user.id}
        userName={profile?.full_name || "Virtual Assistant"}
        userEmail={user.email || ""}
        userRole={profileRole || "virtual_assistant"}
      />
    )
  }

  const role = profileRole as UserProfile["role"] | undefined
  const showAdminDashboard = isAdminRole(role) || hasPermission(role, "reports:finance")

  return showAdminDashboard ? (
    <AdminDashboard
      userId={user.id}
      userName={profile?.full_name || "Admin"}
      userRole={profileRole || "admin"}
    />
  ) : (
    <TeamMemberDashboard userId={user.id} userName={profile?.full_name || "Team Member"} />
  )
}
