import { UserProfile } from "./types"

export type Permission =
    | "clients:read" | "clients:write"
    | "deals:read" | "deals:write" | "deals:delete"
    | "quotes:read" | "quotes:write" | "quotes:send" | "quotes:accept" | "quotes:delete"
    | "projects:read" | "projects:write" | "projects:delete" | "projects:manage_members"
    | "tasks:read" | "tasks:write" | "tasks:approve" | "tasks:delete"
    | "time_logs:read" | "time_logs:read_all" | "time_logs:write" | "time_logs:approve"
    | "invoices:read" | "invoices:write" | "invoices:send" | "invoices:mark_paid"
    | "payments:read" | "payments:write" | "payments:delete"
    | "expenses:read" | "expenses:write" | "expenses:approve"
    | "meetings:read" | "meetings:write" | "meetings:approve"
    | "sops:read" | "sops:write"
    | "files:read" | "files:write"
    | "hr:read" | "hr:write"
    | "time_off:read" | "time_off:write" | "time_off:approve"
    | "onboarding:read" | "onboarding:write"
    | "reviews:read" | "reviews:write"
    | "reports:read" | "reports:finance"
    | "accounting:read" | "accounting:write"
    | "audit:read"
    | "users:read" | "users:write"
    | "members:invite" | "members:reset_password"
    | "deliverables:read" | "deliverables:write" | "deliverables:delete" | "deliverables:bill"
    | "comments:moderate"
    | "notifications:write"
    | "org:read" | "org:write"
    | "integrations:read" | "integrations:write"
    | "payroll:read" | "payroll:write" | "payroll:delete"
    | "task_templates:write"
    | "dashboard:my_day"
    | "chat:read" | "chat:create_channel"
    | "system:admin"

const ADMIN_PERMISSIONS: Permission[] = [
    "clients:read", "clients:write",
    "deals:read", "deals:write", "deals:delete",
    "quotes:read", "quotes:write", "quotes:send", "quotes:accept", "quotes:delete",
    "projects:read", "projects:write", "projects:delete", "projects:manage_members",
    "tasks:read", "tasks:write", "tasks:approve", "tasks:delete",
    "time_logs:read", "time_logs:read_all", "time_logs:write", "time_logs:approve",
    "invoices:read", "invoices:write", "invoices:send", "invoices:mark_paid",
    "payments:read", "payments:write", "payments:delete",
    "expenses:read", "expenses:write", "expenses:approve",
    "meetings:read", "meetings:write", "meetings:approve",
    "sops:read", "sops:write",
    "files:read", "files:write",
    "hr:read", "hr:write",
    "time_off:read", "time_off:write", "time_off:approve",
    "onboarding:read", "onboarding:write",
    "reviews:read", "reviews:write",
    "reports:read", "reports:finance",
    "accounting:read", "accounting:write",
    "audit:read",
    "users:read", "users:write",
    "members:invite", "members:reset_password",
    "deliverables:read", "deliverables:write", "deliverables:delete", "deliverables:bill",
    "comments:moderate",
    "notifications:write",
    "org:read", "org:write",
    "integrations:read", "integrations:write",
    "payroll:read", "payroll:write", "payroll:delete",
    "task_templates:write",
    "chat:read", "chat:create_channel",
    "system:admin",
]

const ROLE_PERMISSIONS: Record<UserProfile["role"], Permission[]> = {
    owner: ADMIN_PERMISSIONS,
    admin: ADMIN_PERMISSIONS,
    book_keeper: [
        "clients:read", "clients:write",
        "deals:read",
        "quotes:read", "quotes:write", "quotes:send",
        "projects:read",
        "invoices:read", "invoices:write", "invoices:send", "invoices:mark_paid",
        "payments:read", "payments:write",
        "expenses:read", "expenses:write", "expenses:approve",
        "time_logs:read", "time_logs:read_all",
        "reports:read", "reports:finance",
        "accounting:read", "accounting:write",
        "payroll:read", "payroll:write",
        "org:read",
        "chat:read",
    ],
    virtual_assistant: [
        "reports:read",
        "clients:read", "clients:write",
        "deals:read", "deals:write",
        "quotes:read", "quotes:write", "quotes:send",
        "projects:read", "projects:write", "projects:manage_members",
        "tasks:read", "tasks:write",
        "deliverables:read", "deliverables:write", "deliverables:bill",
        "task_templates:write",
        "meetings:read", "meetings:write",
        "invoices:read", "invoices:write", "invoices:send", // Can send reminders, cannot mark paid
        "payments:read",
        "sops:read", "sops:write",
        "files:read", "files:write",
        "hr:read",
        "time_off:read", "time_off:approve",
        "org:read",
        "chat:read",
    ],
    team_member: [
        "tasks:read", "tasks:write", // Own tasks
        "time_logs:read", "time_logs:write", // Own logs
        "meetings:read", // Own meetings
        "files:read", "files:write",
        "hr:read",
        "time_off:read", "time_off:write",
        "dashboard:my_day",
        "chat:read",
    ],
    developer: [
        "projects:read",
        "tasks:read", "tasks:write",
        "time_logs:read", "time_logs:write",
        "meetings:read",
        "sops:read",
        "files:read", "files:write",
        "hr:read",
        "time_off:read", "time_off:write",
        "dashboard:my_day",
        "chat:read",
    ],
    social_media_manager: [
        "projects:read",
        "tasks:read", "tasks:write",
        "time_logs:read", "time_logs:write",
        "meetings:read",
        "sops:read",
        "files:read", "files:write",
        "hr:read",
        "time_off:read", "time_off:write",
        "dashboard:my_day",
        "chat:read",
    ],
    marketing: [
        "clients:read",
        "deals:read",
        "projects:read",
        "tasks:read", "tasks:write",
        "time_logs:read", "time_logs:write",
        "meetings:read",
        "sops:read",
        "files:read", "files:write",
        "hr:read",
        "time_off:read", "time_off:write",
        "dashboard:my_day",
        "chat:read",
    ],
    sales: [
        "clients:read", "clients:write",
        "deals:read", "deals:write",
        "projects:read",
        "tasks:read", "tasks:write",
        "time_logs:read", "time_logs:write",
        "meetings:read", "meetings:write",
        "quotes:read",
        "sops:read",
        "files:read", "files:write",
        "hr:read",
        "time_off:read", "time_off:write",
        "dashboard:my_day",
        "chat:read",
    ],
    graphic_designer: [
        "projects:read",
        "tasks:read", "tasks:write",
        "time_logs:read", "time_logs:write",
        "meetings:read",
        "sops:read",
        "files:read", "files:write",
        "hr:read",
        "time_off:read", "time_off:write",
        "dashboard:my_day",
        "chat:read",
    ],
    client: [
        "projects:read",
        "invoices:read",
        "quotes:read",
    ],
}

export function hasPermission(role: UserProfile["role"] | null | undefined, permission: Permission): boolean {
    if (!role) return false
    return ROLE_PERMISSIONS[role]?.includes(permission) ?? false
}

export function getPermissions(role: UserProfile["role"]): Permission[] {
    return ROLE_PERMISSIONS[role] ?? []
}

export function canAccessModule(role: UserProfile["role"], module: string): boolean {
    const modulePermissionMap: Record<string, Permission> = {
        clients: "clients:read",
        deals: "deals:read",
        quotes: "quotes:read",
        projects: "projects:read",
        tasks: "tasks:read",
        invoices: "invoices:read",
        payments: "payments:read",
        expenses: "expenses:read",
        meetings: "meetings:read",
        sops: "sops:read",
        files: "files:read",
        hr: "hr:read",
        reports: "reports:read",
        finance: "reports:finance",
        accounting: "accounting:read",
        audit: "audit:read",
        users: "users:read",
    }
    const perm = modulePermissionMap[module]
    return perm ? hasPermission(role, perm) : false
}

// True for roles that have admin-equivalent access (admin, owner).
// Use this only when the gate is "admin-only operation" with no finer permission semantics.
export function isAdminRole(role: UserProfile["role"] | null | undefined): boolean {
    return hasPermission(role, "system:admin")
}

// True for any non-client staff member (used to gate staff-only views/endpoints).
export function isStaffRole(role: UserProfile["role"] | null | undefined): boolean {
    return !!role && role !== "client"
}
