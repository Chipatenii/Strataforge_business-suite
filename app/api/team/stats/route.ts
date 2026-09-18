import { createAdminClient } from "@/lib/supabase/admin"
import { createClient } from "@/lib/supabase/server"
import { hasPermission } from "@/lib/permissions"
import type { UserProfile } from "@/lib/types"
import { NextResponse } from "next/server"

export const dynamic = "force-dynamic" // Prevent caching

// GET /api/team/stats — company-wide leaderboard: hours worked and earnings
// (hourly_rate x hours) per member.
//
// This route had NO authentication. Middleware excludes /api/ from its
// redirect (see middleware.ts), so every employee's name, hours and pay was
// readable by anyone on the internet with a single unauthenticated GET.
//
// Gated on `time_logs:read_all` because that is exactly what this returns:
// every member's time. That permission is held by owner, admin and
// book_keeper, which matches who renders the admin dashboard that calls it
// (components/admin-dashboard.tsx:97).
export async function GET() {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

    const admin = await createAdminClient()
    const { data: profile } = await admin.from("profiles").select("role").eq("id", user.id).single()

    if (!hasPermission(profile?.role as UserProfile["role"] | undefined, "time_logs:read_all")) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 })
    }

    // Fetch all profiles
    const { data: members, error: membersError } = await admin.from("profiles").select("id, full_name, hourly_rate")

    if (membersError) throw membersError

    // Fetch all "done" tasks (completed + verified — both count as finished work)
    const { data: tasks, error: tasksError } = await admin
      .from("tasks")
      .select("assigned_to, status")
      .in("status", ["completed", "verified"])

    if (tasksError) throw tasksError

    // Fetch all time logs for calculation
    const { data: logs, error: logsError } = await admin.from("time_logs").select("user_id, duration_minutes")

    if (logsError) throw logsError

    // Calculate stats
    const leaderboard = members.map((member) => {
      const completedTasks = tasks.filter((t) => t.assigned_to === member.id).length

      const memberLogs = logs.filter((l) => l.user_id === member.id)
      const totalMinutes = memberLogs.reduce((acc, log) => acc + (log.duration_minutes || 0), 0)
      const totalHours = totalMinutes / 60
      const totalEarnings = totalHours * (member.hourly_rate || 0)

      return {
        id: member.id,
        name: member.full_name,
        completedTasks,
        totalHours: Number.parseFloat(totalHours.toFixed(1)),
        totalEarnings: Number.parseFloat(totalEarnings.toFixed(2)),
      }
    })

    // Sort by earnings (descending)
    leaderboard.sort((a, b) => b.totalEarnings - a.totalEarnings)

    const bestPerformer =
      leaderboard.filter((member) => member.totalEarnings > 0).length > 0
        ? leaderboard.filter((member) => member.totalEarnings > 0)[0]
        : leaderboard[0]

    return NextResponse.json(
      {
        leaderboard,
        bestPerformer,
      },
      {
        headers: {
          "Cache-Control": "no-store, no-cache, must-revalidate",
        },
      }
    )
  } catch (error) {
    console.error("Error fetching team stats:", error)
    return NextResponse.json({ error: "Failed to fetch team stats" }, { status: 500 })
  }
}
