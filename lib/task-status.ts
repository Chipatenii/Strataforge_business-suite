export const CANONICAL_TASK_STATUSES = {
    todo: "todo",
    in_progress: "in_progress",
    blocked: "blocked",
    in_review: "in_review",
    completed: "completed",
    pending_approval: "pending_approval",
    verified: "verified",
} as const

export type CanonicalTaskStatus = keyof typeof CANONICAL_TASK_STATUSES

// Legacy mapping for backward compatibility
const LEGACY_STATUS_MAP: Record<string, CanonicalTaskStatus> = {
    // Common variations
    "pending": "todo",
    "not_started": "todo",
    "active": "in_progress",
    "working": "in_progress",
    "on_hold": "blocked",
    "waiting": "blocked",
    "review": "in_review",
    "under_review": "in_review",
    "complete": "completed",
    "completed": "completed",
    "finished": "completed",
    "done": "completed",
    // Canonical (identity)
    "todo": "todo",
    "in_progress": "in_progress",
    "blocked": "blocked",
    "in_review": "in_review",
    "pending_approval": "pending_approval",
    "verified": "verified",
    "completed": "completed",
}

export function normalizeTaskStatus(status: string | null | undefined): CanonicalTaskStatus {
    if (!status) return "todo"
    const lower = status.toLowerCase().trim()
    return LEGACY_STATUS_MAP[lower] || "todo"
}

export const STATUS_LABELS: Record<CanonicalTaskStatus, string> = {
    todo: "To Do",
    in_progress: "In Progress",
    blocked: "Blocked",
    in_review: "In Review",
    completed: "Completed",
    pending_approval: "Pending Approval",
    verified: "Verified",
}

export const STATUS_COLORS: Record<CanonicalTaskStatus, string> = {
    todo: "bg-gray-100 text-gray-800",
    in_progress: "bg-blue-100 text-blue-800",
    blocked: "bg-red-100 text-red-800",
    in_review: "bg-yellow-100 text-yellow-800",
    completed: "bg-green-100 text-green-800",
    pending_approval: "bg-orange-100 text-orange-800",
    verified: "bg-purple-100 text-purple-800",
}

export function getTaskStatusFilters(status: string | null | undefined): string[] {
    const normalized = normalizeTaskStatus(status)
    if (normalized === "todo") {
        return ["todo", "pending"]
    }
    if (normalized === "completed") {
        return ["completed", "done", "complete", "finished"]
    }
    return [normalized]
}
