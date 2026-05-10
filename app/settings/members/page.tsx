import { createClient } from "@/lib/supabase/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { redirect } from "next/navigation"
import { MembersSettings } from "@/components/settings/members-settings"

export const dynamic = "force-dynamic"

export default async function MembersSettingsPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect("/auth/login")

  const admin = await createAdminClient()

  const { data: membership } = await admin
    .from("memberships")
    .select("organization_id, role")
    .eq("user_id", user.id)
    .in("role", ["owner", "admin"])
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle()

  if (!membership) redirect("/dashboard")

  const { data: org } = await admin
    .from("organizations")
    .select("name")
    .eq("id", membership.organization_id)
    .single()

  const { data: members } = await admin
    .from("memberships")
    .select("user_id, role, created_at, profiles(full_name, email)")
    .eq("organization_id", membership.organization_id)
    .order("created_at", { ascending: true })

  const { data: invitations } = await admin
    .from("invitations")
    .select("id, email, role, expires_at, created_at")
    .eq("organization_id", membership.organization_id)
    .is("accepted_at", null)
    .is("revoked_at", null)
    .order("created_at", { ascending: false })

  const { data: invitableRoles } = await admin
    .from("invitable_roles")
    .select("role")
    .order("role", { ascending: true })

  return (
    <MembersSettings
      organizationName={org?.name ?? ""}
      callerRole={membership.role}
      members={(members ?? []).map((m) => {
        const profile = Array.isArray(m.profiles) ? m.profiles[0] : m.profiles
        return {
          user_id: m.user_id as string,
          role: m.role as string,
          created_at: m.created_at as string,
          full_name: (profile?.full_name as string) ?? "",
          email: (profile?.email as string) ?? "",
        }
      })}
      invitations={invitations ?? []}
      invitableRoles={(invitableRoles ?? []).map((r) => r.role as string)}
    />
  )
}
