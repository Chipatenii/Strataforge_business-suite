import { createClient } from "@/lib/supabase/server"
import { redirect } from "next/navigation"
import { MonthlyReports } from "@/components/monthly-reports"
import { hasPermission } from "@/lib/permissions"
import type { UserProfile } from "@/lib/types"

export default async function ReportsPage() {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    redirect("/auth/login")
  }

  // Get user profile to check role
  const { data: profile } = await supabase.from("profiles").select("role").eq("id", user.id).single()

  if (!hasPermission(profile?.role as UserProfile["role"] | undefined, "reports:read")) {
    redirect("/dashboard")
  }

  return <MonthlyReports />
}
