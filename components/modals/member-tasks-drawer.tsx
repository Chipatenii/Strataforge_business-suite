"use client"

import { useMemo, useState } from "react"
import { ClipboardList, Plus, Edit, Trash2, ClipboardCheck, Calendar, AlertCircle } from "lucide-react"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Task, UserProfile } from "@/lib/types"
import { normalizeTaskStatus, STATUS_LABELS, STATUS_COLORS } from "@/lib/task-status"
import { AdminCreateTaskModal } from "@/components/modals/admin-create-task-modal"
import { AdminEditTaskModal } from "@/components/modals/admin-edit-task-modal"
import { AdminReviewTaskModal } from "@/components/modals/admin-review-task-modal"
import { ConfirmModal } from "@/components/modals/confirm-modal"
import { approveTask, rejectTask, verifyTask, rejectCompletedTask } from "@/app/actions/tasks"
import { toast } from "sonner"

interface Props {
    open: boolean
    member: UserProfile | null
    tasks: Task[]
    members: UserProfile[]
    userId: string
    userRole: string
    onOpenChange: (open: boolean) => void
    onChanged: () => void
}

type FilterKey = "all" | "active" | "completed" | "review"

const PRIORITY_COLORS: Record<string, string> = {
    low: "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300",
    medium: "bg-sky-50 text-sky-700 dark:bg-sky-900/40 dark:text-sky-300",
    high: "bg-rose-50 text-rose-700 dark:bg-rose-900/40 dark:text-rose-300",
}

function isDone(s?: string) {
    const n = normalizeTaskStatus(s)
    return n === "completed" || n === "verified"
}

function needsReview(task: Task) {
    const s = normalizeTaskStatus(task.status)
    const approval = (task.approval_status || "").toLowerCase().trim()
    return s !== "verified" && (s === "pending_approval" || s === "completed" || approval === "pending")
}

function formatDate(d?: string | null) {
    if (!d) return null
    try {
        return new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })
    } catch {
        return null
    }
}

export function MemberTasksDrawer({ open, member, tasks, members, userId, userRole, onOpenChange, onChanged }: Props) {
    const [filter, setFilter] = useState<FilterKey>("all")
    const [createOpen, setCreateOpen] = useState(false)
    const [editingTask, setEditingTask] = useState<Task | null>(null)
    const [reviewingTask, setReviewingTask] = useState<Task | null>(null)
    const [isProcessing, setIsProcessing] = useState(false)
    const [confirmConfig, setConfirmConfig] = useState<{
        isOpen: boolean
        title: string
        description: string
        action: () => Promise<void> | void
        variant?: "default" | "destructive"
        confirmText?: string
    }>({ isOpen: false, title: "", description: "", action: () => { } })

    const memberTasks = useMemo(() => {
        if (!member) return []
        return tasks.filter((t) => {
            if (t.assigned_to === member.id) return true
            const ids = (t as Task & { assignee_ids?: string[] }).assignee_ids
            return Array.isArray(ids) && ids.includes(member.id)
        })
    }, [tasks, member])

    const filteredTasks = useMemo(() => {
        return memberTasks.filter((t) => {
            const status = normalizeTaskStatus(t.status)
            if (filter === "all") return true
            if (filter === "active") return !isDone(t.status) && status !== "pending_approval"
            if (filter === "completed") return isDone(t.status)
            if (filter === "review") return needsReview(t)
            return true
        })
    }, [memberTasks, filter])

    const counts = useMemo(() => ({
        all: memberTasks.length,
        active: memberTasks.filter(t => !isDone(t.status) && normalizeTaskStatus(t.status) !== "pending_approval").length,
        completed: memberTasks.filter(t => isDone(t.status)).length,
        review: memberTasks.filter(t => needsReview(t)).length,
    }), [memberTasks])

    const handleDelete = (task: Task) => {
        setConfirmConfig({
            isOpen: true,
            title: "Delete task",
            description: `Delete "${task.title}"? This cannot be undone.`,
            variant: "destructive",
            confirmText: "Delete",
            action: async () => {
                try {
                    const res = await fetch(`/api/admin/tasks?id=${task.id}`, { method: "DELETE" })
                    if (res.ok) {
                        toast.success("Task deleted")
                        onChanged()
                    } else {
                        toast.error("Failed to delete task")
                    }
                } catch (err) {
                    console.error(err)
                    toast.error("An error occurred")
                }
                setConfirmConfig(prev => ({ ...prev, isOpen: false }))
            },
        })
    }

    const handleApprove = async (task: Task) => {
        setIsProcessing(true)
        try {
            const result = await approveTask(task.id)
            if (result.success) {
                toast.success("Task approved")
                setReviewingTask(null)
                onChanged()
            } else {
                toast.error("Failed to approve task")
            }
        } catch (err) {
            console.error(err)
            toast.error("An error occurred")
        } finally {
            setIsProcessing(false)
        }
    }

    const handleReject = (task: Task) => {
        setConfirmConfig({
            isOpen: true,
            title: "Reject task",
            description: "Reject this task request? This cannot be undone.",
            variant: "destructive",
            confirmText: "Reject",
            action: async () => {
                setIsProcessing(true)
                try {
                    const result = await rejectTask(task.id)
                    if (result.success) {
                        toast.success("Task rejected")
                        setReviewingTask(null)
                        onChanged()
                    } else {
                        toast.error("Failed to reject task")
                    }
                } catch (err) {
                    console.error(err)
                    toast.error("An error occurred")
                } finally {
                    setIsProcessing(false)
                    setConfirmConfig(prev => ({ ...prev, isOpen: false }))
                }
            },
        })
    }

    const handleVerify = async (task: Task) => {
        setIsProcessing(true)
        try {
            const result = await verifyTask(task.id)
            if (result.success) {
                toast.success("Task verified")
                setReviewingTask(null)
                onChanged()
            } else {
                toast.error("Failed to verify task")
            }
        } catch (err) {
            console.error(err)
            toast.error("An error occurred")
        } finally {
            setIsProcessing(false)
        }
    }

    const handleRejectCompletion = (task: Task) => {
        setConfirmConfig({
            isOpen: true,
            title: "Return for rework",
            description: "Return this task for rework? Time logs will be invalidated until resubmitted.",
            variant: "destructive",
            confirmText: "Return for rework",
            action: async () => {
                setIsProcessing(true)
                try {
                    const result = await rejectCompletedTask(task.id)
                    if (result.success) {
                        toast.success("Task returned for rework")
                        setReviewingTask(null)
                        onChanged()
                    } else {
                        toast.error("Failed to return task")
                    }
                } catch (err) {
                    console.error(err)
                    toast.error("An error occurred")
                } finally {
                    setIsProcessing(false)
                    setConfirmConfig(prev => ({ ...prev, isOpen: false }))
                }
            },
        })
    }

    if (!member) return null

    const filterTabs: { id: FilterKey; label: string; count: number }[] = [
        { id: "all", label: "All", count: counts.all },
        { id: "active", label: "Active", count: counts.active },
        { id: "review", label: "Needs review", count: counts.review },
        { id: "completed", label: "Completed", count: counts.completed },
    ]

    return (
        <>
            <Dialog open={open} onOpenChange={onOpenChange}>
                <DialogContent className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 sm:max-w-3xl max-h-[90vh] overflow-hidden flex flex-col">
                    <DialogHeader>
                        <DialogTitle className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                            <ClipboardList className="w-4 h-4 text-emerald-700" />
                            {member.full_name || "Member"}'s tasks
                        </DialogTitle>
                        <DialogDescription className="text-slate-500 dark:text-slate-400">
                            {member.email || "No email"} · Manage tasks assigned to this member.
                        </DialogDescription>
                    </DialogHeader>

                    <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex gap-1.5 flex-wrap">
                            {filterTabs.map((tab) => (
                                <button
                                    key={tab.id}
                                    onClick={() => setFilter(tab.id)}
                                    className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors ${filter === tab.id
                                        ? "bg-emerald-700 text-white"
                                        : "bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white border border-slate-200 dark:border-slate-800"
                                        }`}
                                >
                                    {tab.label}
                                    <span className="ml-1.5 opacity-70">{tab.count}</span>
                                </button>
                            ))}
                        </div>
                        <button
                            onClick={() => setCreateOpen(true)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold rounded-md shadow-sm transition-colors"
                        >
                            <Plus className="w-3.5 h-3.5" />
                            Create task
                        </button>
                    </div>

                    <div className="overflow-y-auto flex-1 -mx-6 px-6">
                        {filteredTasks.length === 0 ? (
                            <div className="text-center py-12">
                                <AlertCircle className="w-10 h-10 text-slate-300 dark:text-slate-600 mx-auto mb-2" />
                                <p className="text-sm font-medium text-slate-900 dark:text-white">No tasks</p>
                                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                                    {filter === "all" ? "This member has no tasks yet." : `No ${filter} tasks.`}
                                </p>
                            </div>
                        ) : (
                            <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                                {filteredTasks.map((task) => {
                                    const status = normalizeTaskStatus(task.status)
                                    const statusLabel = STATUS_LABELS[status] || status
                                    const statusColor = STATUS_COLORS[status] || "bg-slate-100 text-slate-700"
                                    const priority = (task.priority || "medium").toLowerCase()
                                    const priorityColor = PRIORITY_COLORS[priority] || PRIORITY_COLORS.medium
                                    const due = formatDate(task.due_date)
                                    const review = needsReview(task)

                                    return (
                                        <li key={task.id} className="py-3 flex items-start justify-between gap-3">
                                            <div className="min-w-0 flex-1">
                                                <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                                                    {task.title || "Untitled"}
                                                </p>
                                                {task.description && (
                                                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-2">
                                                        {task.description}
                                                    </p>
                                                )}
                                                <div className="flex items-center gap-1.5 mt-2 flex-wrap">
                                                    <span className={`inline-block px-2 py-0.5 rounded-md text-[10px] font-semibold ${statusColor}`}>
                                                        {statusLabel}
                                                    </span>
                                                    <span className={`inline-block px-2 py-0.5 rounded-md text-[10px] font-semibold uppercase tracking-wider ${priorityColor}`}>
                                                        {priority}
                                                    </span>
                                                    {due && (
                                                        <span className="inline-flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400">
                                                            <Calendar className="w-3 h-3" />
                                                            {due}
                                                        </span>
                                                    )}
                                                </div>
                                            </div>

                                            <div className="flex gap-0.5 shrink-0">
                                                {review && (
                                                    <button
                                                        onClick={() => setReviewingTask(task)}
                                                        className="p-1.5 rounded-md text-amber-600 hover:text-amber-700 hover:bg-amber-50 dark:hover:bg-amber-950/40 transition-colors"
                                                        title="Review task"
                                                    >
                                                        <ClipboardCheck className="w-4 h-4" />
                                                    </button>
                                                )}
                                                <button
                                                    onClick={() => setEditingTask(task)}
                                                    className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                                                    title="Edit task"
                                                >
                                                    <Edit className="w-4 h-4" />
                                                </button>
                                                <button
                                                    onClick={() => handleDelete(task)}
                                                    className="p-1.5 rounded-md text-slate-500 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors"
                                                    title="Delete task"
                                                >
                                                    <Trash2 className="w-4 h-4" />
                                                </button>
                                            </div>
                                        </li>
                                    )
                                })}
                            </ul>
                        )}
                    </div>
                </DialogContent>
            </Dialog>

            {createOpen && member && (
                <AdminCreateTaskModal
                    open={createOpen}
                    members={members}
                    userId={userId}
                    userRole={userRole}
                    initialAssigneeIds={[member.id]}
                    onOpenChange={setCreateOpen}
                    onSuccess={() => {
                        setCreateOpen(false)
                        onChanged()
                    }}
                />
            )}

            {editingTask && (
                <AdminEditTaskModal
                    open={!!editingTask}
                    task={editingTask}
                    members={members}
                    onOpenChange={(o) => !o && setEditingTask(null)}
                    onSuccess={() => {
                        setEditingTask(null)
                        onChanged()
                    }}
                />
            )}

            {reviewingTask && (
                <AdminReviewTaskModal
                    open={!!reviewingTask}
                    task={reviewingTask}
                    onOpenChange={(o) => !o && setReviewingTask(null)}
                    onApprove={handleApprove}
                    onReject={handleReject}
                    onVerify={handleVerify}
                    onRejectCompletion={handleRejectCompletion}
                    isProcessing={isProcessing}
                />
            )}

            <ConfirmModal
                open={confirmConfig.isOpen}
                onOpenChange={(open) => setConfirmConfig(prev => ({ ...prev, isOpen: open }))}
                title={confirmConfig.title}
                description={confirmConfig.description}
                onConfirm={confirmConfig.action}
                confirmText={confirmConfig.confirmText}
                variant={confirmConfig.variant}
            />
        </>
    )
}
