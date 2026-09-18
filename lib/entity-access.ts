import type { SupabaseClient } from "@supabase/supabase-js"
import { hasPermission, isAdminRole } from "@/lib/permissions"
import type { UserProfile } from "@/lib/types"

/**
 * Can this user see this specific record?
 *
 * Routes that take an `entity_type` + `entity_id` from the query string and
 * hand them straight to the service-role client are an IDOR by construction:
 * the service role bypasses RLS, so "is the caller logged in" is the only
 * check that runs. `/api/attachments` did exactly that, letting any
 * authenticated user, including the `client` role, read or write attachments
 * on any task, deal or meeting by guessing a UUID.
 *
 * Compliance.md 1 requires authorization in the application layer on every
 * data access once a privileged connection is in play, and Compliance.md 6
 * requires authn/authz on every endpoint. This is that check, in one place, so
 * the polymorphic routes cannot drift apart.
 *
 * Fails closed: an unknown entity type, a missing row, or a query error all
 * deny.
 */

export type EntityType = "meeting" | "deal" | "task" | "project" | "invoice" | "client"

export interface AccessContext {
    userId: string
    role: UserProfile["role"] | undefined
}

/**
 * Mirrors the visibility rules the owning routes already enforce, rather than
 * inventing new ones:
 *
 *   task    - GET /api/admin/tasks: own tasks (primary or junction assignee,
 *             or creator); admin and VA see all.
 *   meeting - the `meetings` RLS policy: requester, assignee, or admin.
 *   deal    - `deals:read`, which only staff roles hold.
 *   project - project_members, or admin/VA.
 *   invoice - `invoices:read`.
 *   client  - `clients:read`.
 */
export async function canAccessEntity(
    admin: SupabaseClient,
    ctx: AccessContext,
    entityType: string,
    entityId: string
): Promise<boolean> {
    if (!ctx.userId || !entityId) return false

    // Admins and owners see everything in the workspace.
    if (isAdminRole(ctx.role)) return true

    try {
        switch (entityType) {
            case "task":
                return await canAccessTask(admin, ctx, entityId)
            case "meeting":
                return await canAccessMeeting(admin, ctx, entityId)
            case "project":
                return await canAccessProject(admin, ctx, entityId)
            case "deal":
                return hasPermission(ctx.role, "deals:read")
            case "invoice":
                return hasPermission(ctx.role, "invoices:read")
            case "client":
                return hasPermission(ctx.role, "clients:read")
            default:
                // Unknown type: deny rather than guess.
                return false
        }
    } catch {
        return false
    }
}

async function canAccessTask(admin: SupabaseClient, ctx: AccessContext, taskId: string): Promise<boolean> {
    // A VA coordinates work, so treat them as able to see any task, matching
    // the "Staff manage tasks" RLS policy and the VA branch of
    // GET /api/admin/tasks.
    if (ctx.role === "virtual_assistant") return true
    if (!hasPermission(ctx.role, "tasks:read")) return false

    const { data: task } = await admin
        .from("tasks")
        .select("assigned_to, created_by")
        .eq("id", taskId)
        .maybeSingle()

    if (!task) return false
    if (task.assigned_to === ctx.userId || task.created_by === ctx.userId) return true

    // Secondary assignees live in the junction table.
    const { data: link } = await admin
        .from("task_assignees")
        .select("user_id")
        .eq("task_id", taskId)
        .eq("user_id", ctx.userId)
        .maybeSingle()

    return !!link
}

async function canAccessMeeting(admin: SupabaseClient, ctx: AccessContext, meetingId: string): Promise<boolean> {
    if (!hasPermission(ctx.role, "meetings:read")) return false

    const { data: meeting } = await admin
        .from("meetings")
        .select("requested_by_user_id, assigned_to_user_id")
        .eq("id", meetingId)
        .maybeSingle()

    if (!meeting) return false
    return meeting.requested_by_user_id === ctx.userId || meeting.assigned_to_user_id === ctx.userId
}

async function canAccessProject(admin: SupabaseClient, ctx: AccessContext, projectId: string): Promise<boolean> {
    if (ctx.role === "virtual_assistant") return true
    if (!hasPermission(ctx.role, "projects:read")) return false

    const { data: member } = await admin
        .from("project_members")
        .select("user_id")
        .eq("project_id", projectId)
        .eq("user_id", ctx.userId)
        .maybeSingle()

    return !!member
}

/** Resolve the caller's role once, for routes that need it alongside the check. */
export async function loadAccessContext(
    admin: SupabaseClient,
    userId: string
): Promise<AccessContext> {
    const { data: profile } = await admin
        .from("profiles")
        .select("role")
        .eq("id", userId)
        .maybeSingle()

    return { userId, role: profile?.role as UserProfile["role"] | undefined }
}
