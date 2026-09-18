import { createClient } from "@/lib/supabase/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { redirect } from "next/navigation"
import { TeamMemberDashboard } from "@/components/team-member-dashboard"
import { AdminDashboard } from "@/components/admin-dashboard"
import { hasPermission, isAdminRole } from "@/lib/permissions"
import type { UserProfile } from "@/lib/types"

import { VADashboard } from "@/components/va-dashboard"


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
  // REMOVED: silent staff-to-client demotion.
  //
  // This page used to check whether the signed-in user's email matched a row
  // in `clients` and, for anyone holding `developer`, `graphic_designer` or
  // `social_media_manager`, rewrite profiles.role to 'client' and redirect
  // them to the portal. Loading a page changed the user's authorization.
  //
  // It fired on ordinary situations: a designer who is also a client contact,
  // a contractor whose address was entered as the client's billing email, any
  // staff member sharing a mailbox with a customer. The effect was permanent
  // and self-reinforcing: once demoted they landed on the client portal, and
  // no screen they could still reach let them change it back. They lost every
  // task, time log and project they had.
  //
  // Role assignment belongs to the members admin screen and the invitation
  // flow, both of which are audited and require users:write. A client who
  // needs portal access is invited with the `client` role. Nothing infers a
  // role from an email address.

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
