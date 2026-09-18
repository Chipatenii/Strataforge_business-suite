import { serverError } from "@/lib/api-errors"
import { createAdminClient } from "@/lib/supabase/admin"
import { NextRequest, NextResponse } from "next/server"
import { sendPushToUser } from "@/lib/push"

export const runtime = "nodejs"
// Vercel cron runs at most once per minute. We're configured for daily.
export const maxDuration = 60

// GET /api/cron/task-due-reminders
// Sends a push to each assignee for tasks due within the next 24 hours that
// haven't been completed yet. Deduped by `tasks.last_due_reminder_sent_at`.
//
// Auth: Vercel Cron sets `Authorization: Bearer <CRON_SECRET>` automatically
// when CRON_SECRET is configured in env. Other callers are rejected.
export async function GET(request: NextRequest) {
    const cronSecret = process.env.CRON_SECRET
    if (cronSecret) {
        const auth = request.headers.get("authorization") || ""
        if (auth !== `Bearer ${cronSecret}`) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
        }
    }

    try {
        const admin = await createAdminClient()
        const now = new Date()
        const horizon = new Date(now.getTime() + 24 * 60 * 60 * 1000)

        // Pull tasks due in the next 24h that are still open. We treat
        // 'completed' and 'verified' as done; everything else is open.
        const { data: tasks, error } = await admin
            .from("tasks")
            .select("id, title, due_date, status, assigned_to, last_due_reminder_sent_at")
            .not("due_date", "is", null)
            .gte("due_date", now.toISOString())
            .lte("due_date", horizon.toISOString())
            .not("status", "in", "(completed,verified)")

        if (error) throw error
        if (!tasks || tasks.length === 0) {
            return NextResponse.json({ ok: true, sent: 0 })
        }

        // Skip tasks reminded in the last 20 hours (cron jitter safety).
        const dedupCutoff = new Date(now.getTime() - 20 * 60 * 60 * 1000)
        const fresh = tasks.filter((t) => {
            if (!t.last_due_reminder_sent_at) return true
            return new Date(t.last_due_reminder_sent_at) < dedupCutoff
        })
        if (fresh.length === 0) {
            return NextResponse.json({ ok: true, sent: 0, skipped: tasks.length })
        }

        // Pull assignees (junction + legacy primary) per task.
        const ids = fresh.map((t) => t.id)
        const { data: links } = await admin
            .from("task_assignees")
            .select("task_id, user_id")
            .in("task_id", ids)

        const assigneesByTask = new Map<string, Set<string>>()
        for (const t of fresh) {
            const set = new Set<string>()
            if (t.assigned_to) set.add(t.assigned_to)
            assigneesByTask.set(t.id, set)
        }
        for (const l of links || []) {
            assigneesByTask.get(l.task_id)?.add(l.user_id)
        }

        let sent = 0
        const successfulIds: string[] = []
        for (const t of fresh) {
            const assignees = Array.from(assigneesByTask.get(t.id) || [])
            if (assignees.length === 0) continue

            const due = new Date(t.due_date)
            const hoursLeft = Math.max(0, Math.round((due.getTime() - now.getTime()) / 3_600_000))
            const body = hoursLeft <= 1
                ? `Due within the hour`
                : `Due in ${hoursLeft} hour${hoursLeft === 1 ? "" : "s"}`

            await Promise.all(assignees.map((uid) =>
                sendPushToUser(uid, {
                    title: `Reminder: ${t.title || "Task"}`,
                    body,
                    tag: `task-due-${t.id}`,
                    url: `/dashboard?task=${t.id}`,
                    type: "task",
                })
            ))
            sent += assignees.length
            successfulIds.push(t.id)
        }

        if (successfulIds.length > 0) {
            await admin
                .from("tasks")
                .update({ last_due_reminder_sent_at: now.toISOString() })
                .in("id", successfulIds)
        }

        return NextResponse.json({ ok: true, sent, tasks: successfulIds.length })
    } catch (error: any) {
        console.error("GET /api/cron/task-due-reminders error:", error)
        return serverError(error, "Internal server error", 500)
    }
}
