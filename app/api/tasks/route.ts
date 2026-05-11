import { createAdminClient } from "@/lib/supabase/admin"
import { createClient } from "@/lib/supabase/server"
import { hasPermission, isAdminRole } from "@/lib/permissions"
import type { UserProfile } from "@/lib/types"
import { type NextRequest, NextResponse } from "next/server"
import { getTaskStatusFilters } from "@/lib/task-status"
import { sendPushToUsers } from "@/lib/push"

export const runtime = "nodejs"

export async function GET(request: NextRequest) {
    try {
        const supabase = await createClient()
        const { data: { user } } = await supabase.auth.getUser()

        if (!user) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
        }

        const { searchParams } = new URL(request.url)
        const assigneeId = searchParams.get("assignee_id")
        const status = searchParams.get("status")

        const admin = await createAdminClient()
        const { data: profile } = await admin.from("profiles").select("role").eq("id", user.id).single()
        const userRole = profile?.role

        let query = admin
            .from("tasks")
            .select("*")
            .order("created_at", { ascending: false })

        // For "give me tasks for user X", include both primary and secondary assignments.
        const taskIdsForUser = async (uid: string): Promise<string[]> => {
            const { data } = await admin
                .from("task_assignees")
                .select("task_id")
                .eq("user_id", uid)
            return (data || []).map((r) => r.task_id)
        }

        const role = userRole as UserProfile["role"] | undefined
        const canSeeAllTasks = isAdminRole(role) || role === 'virtual_assistant'

        // Security Check: Only Admin and VA can query other users' tasks
        if (assigneeId && assigneeId !== user.id) {
            if (!canSeeAllTasks) {
                return NextResponse.json({ error: "Forbidden: You can only view your own tasks" }, { status: 403 })
            }
            const extra = await taskIdsForUser(assigneeId)
            const orFilter = [
                `assigned_to.eq.${assigneeId}`,
                ...(extra.length > 0 ? [`id.in.(${extra.join(",")})`] : []),
            ].join(",")
            query = query.or(orFilter)
        } else if (!assigneeId && !canSeeAllTasks) {
            const extra = await taskIdsForUser(user.id)
            const orFilter = [
                `assigned_to.eq.${user.id}`,
                ...(extra.length > 0 ? [`id.in.(${extra.join(",")})`] : []),
            ].join(",")
            query = query.or(orFilter)
        } else if (assigneeId === user.id) {
            const extra = await taskIdsForUser(user.id)
            const orFilter = [
                `assigned_to.eq.${user.id}`,
                ...(extra.length > 0 ? [`id.in.(${extra.join(",")})`] : []),
            ].join(",")
            query = query.or(orFilter)
        }
        // If Admin/VA and no assigneeId, they get all tasks (or we could enforce filtering, but "all" is useful for admin view)

        if (status) {
            query = query.in("status", getTaskStatusFilters(status))
        }

        const { data: tasks, error } = await query

        if (error) throw error

        // Attach assignee_ids[] from the junction table.
        if (!tasks || tasks.length === 0) {
            return NextResponse.json([])
        }
        const ids = tasks.map((t) => t.id)
        const { data: links } = await admin
            .from("task_assignees")
            .select("task_id, user_id")
            .in("task_id", ids)
        const grouped = new Map<string, string[]>()
        ;(links || []).forEach((l) => {
            const arr = grouped.get(l.task_id) || []
            arr.push(l.user_id)
            grouped.set(l.task_id, arr)
        })
        return NextResponse.json(
            tasks.map((t) => ({ ...t, assignee_ids: grouped.get(t.id) || [] }))
        )
    } catch (error) {
        console.error("Error fetching tasks:", error)
        return NextResponse.json({ error: "Failed to fetch tasks" }, { status: 500 })
    }
}

export async function PATCH(request: NextRequest) {
    try {
        const supabase = await createClient()
        const { data: { user } } = await supabase.auth.getUser()

        if (!user) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
        }

        const body = await request.json()
        const { id, ...updates } = body

        if (!id) {
            return NextResponse.json({ error: "Task ID is required" }, { status: 400 })
        }

        const admin = await createAdminClient()

        // Verify the caller owns this task or is an admin/VA
        const { data: profile } = await admin.from("profiles").select("role").eq("id", user.id).single()
        const userRole = profile?.role

        const role = userRole as UserProfile["role"] | undefined
        const canEditAnyTask = isAdminRole(role) || role === 'virtual_assistant'
        if (!canEditAnyTask) {
            const { data: task } = await admin.from("tasks").select("assigned_to, created_by").eq("id", id).single()
            if (!task || (task.assigned_to !== user.id && task.created_by !== user.id)) {
                return NextResponse.json({ error: "Forbidden: You can only update your own tasks" }, { status: 403 })
            }
        }

        const approvalFields = new Set(["approval_status", "approved_by", "approved_at"])
        const assigneeFields = new Set(["assigned_to", "assignee_ids", "assigned_by", "created_by"])
        const allowedForNonAdmin = new Set(["status", "completion_notes", "completed_at", "time_allocated"])

        const attemptedFields = Object.keys(updates)
        if (!hasPermission(role, "tasks:approve")) {
            if (attemptedFields.some((field) => approvalFields.has(field))) {
                return NextResponse.json({ error: "Forbidden: Only admins can update approval fields" }, { status: 403 })
            }
            if (attemptedFields.some((field) => assigneeFields.has(field))) {
                return NextResponse.json({ error: "Forbidden: Task reassignment is restricted to admins" }, { status: 403 })
            }
            const disallowedFields = attemptedFields.filter((field) => !allowedForNonAdmin.has(field))
            if (disallowedFields.length > 0) {
                return NextResponse.json(
                    { error: `Forbidden: You can only update: ${Array.from(allowedForNonAdmin).join(", ")}` },
                    { status: 403 }
                )
            }
        }

        // Capture pre-update state so we can detect a status change for push.
        const { data: prevTask } = await admin
            .from("tasks")
            .select("status, title, created_by, assigned_to")
            .eq("id", id)
            .maybeSingle()

        const { data, error } = await admin
            .from("tasks")
            .update(updates)
            .eq("id", id)
            .select()
            .single()

        if (error) throw error

        // Push notification on status change.
        if (prevTask && typeof updates.status === "string" && updates.status !== prevTask.status) {
            ;(async () => {
                try {
                    const recipients = new Set<string>()
                    if (prevTask.created_by && prevTask.created_by !== user.id) {
                        recipients.add(prevTask.created_by)
                    }
                    if (prevTask.assigned_to && prevTask.assigned_to !== user.id) {
                        recipients.add(prevTask.assigned_to)
                    }
                    const { data: links } = await admin
                        .from("task_assignees")
                        .select("user_id")
                        .eq("task_id", id)
                    for (const l of links || []) {
                        if (l.user_id !== user.id) recipients.add(l.user_id)
                    }
                    if (recipients.size === 0) return
                    const { data: actor } = await admin
                        .from("profiles").select("full_name").eq("id", user.id).maybeSingle()
                    const actorName = actor?.full_name || "Someone"
                    await sendPushToUsers(Array.from(recipients), {
                        title: `Task ${updates.status}: ${prevTask.title || "Untitled"}`,
                        body: `${actorName} marked this ${updates.status}`,
                        tag: `task-${id}`,
                        url: `/dashboard?task=${id}`,
                        type: "task",
                    })
                } catch (pushErr) {
                    console.error("[task PATCH push] failed:", pushErr)
                }
            })()
        }

        return NextResponse.json(data || {})
    } catch (error) {
        console.error("Error updating task:", error)
        return NextResponse.json({ error: "Failed to update task" }, { status: 500 })
    }
}
