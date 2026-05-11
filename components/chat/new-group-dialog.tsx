"use client"

import { useState } from "react"
import { X, Hash, Megaphone } from "lucide-react"
import { toast } from "sonner"
import { MultiUserSelect } from "@/components/ui/multi-user-select"
import type { ChatProfileLite } from "./types"

interface NewGroupDialogProps {
    open: boolean
    members: ChatProfileLite[]
    currentUserId: string
    onClose: () => void
    onCreated: (channelId: string) => void
}

export function NewGroupDialog({ open, members, currentUserId, onClose, onCreated }: NewGroupDialogProps) {
    const [name, setName] = useState("")
    const [description, setDescription] = useState("")
    const [isAnnouncement, setIsAnnouncement] = useState(false)
    const [isOpen, setIsOpen] = useState(false)
    const [memberIds, setMemberIds] = useState<string[]>([])
    const [submitting, setSubmitting] = useState(false)

    if (!open) return null

    const reset = () => {
        setName(""); setDescription(""); setIsAnnouncement(false); setIsOpen(false); setMemberIds([])
    }

    const handleClose = () => { reset(); onClose() }

    const handleCreate = async () => {
        const trimmedName = name.trim().toLowerCase().replace(/\s+/g, "-").replace(/[^\w-]/g, "")
        if (!trimmedName) { toast.error("Channel name is required"); return }
        setSubmitting(true)
        try {
            const res = await fetch("/api/chat/channels", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    name: trimmedName,
                    description: description.trim() || null,
                    is_dm: false,
                    is_announcement: isAnnouncement,
                    is_open: isOpen,
                    member_ids: memberIds,
                }),
            })
            if (res.ok) {
                const data = await res.json()
                toast.success("Channel created")
                reset()
                onCreated(data.id)
            } else {
                const err = await res.json().catch(() => ({}))
                toast.error(err.error || "Failed to create channel")
            }
        } finally {
            setSubmitting(false)
        }
    }

    const candidates = members.filter(m => m.id !== currentUserId)

    return (
        <div className="fixed inset-0 z-[70] flex items-center justify-center p-4">
            <div className="fixed inset-0 bg-black/40 backdrop-blur-sm" onClick={handleClose} />
            <div className="relative w-full max-w-md bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-700 shadow-xl">
                <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 dark:border-slate-800">
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white">New channel</h3>
                    <button onClick={handleClose} className="p-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500">
                        <X className="w-4 h-4" />
                    </button>
                </div>

                <div className="p-4 space-y-3">
                    <div>
                        <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">Name</label>
                        <div className="mt-1 flex items-center gap-2 px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 focus-within:ring-2 focus-within:ring-emerald-500/20">
                            {isAnnouncement ? <Megaphone className="w-4 h-4 text-slate-400" /> : <Hash className="w-4 h-4 text-slate-400" />}
                            <input
                                value={name}
                                onChange={e => setName(e.target.value)}
                                placeholder="e.g. ops-team"
                                className="flex-1 bg-transparent text-sm focus:outline-none text-slate-900 dark:text-white placeholder:text-slate-400"
                                autoFocus
                            />
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">Lowercased, dash-separated.</p>
                    </div>

                    <div>
                        <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">Description (optional)</label>
                        <textarea
                            value={description}
                            onChange={e => setDescription(e.target.value)}
                            rows={2}
                            placeholder="What's this channel for?"
                            className="mt-1 w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/20 text-slate-900 dark:text-white resize-none"
                        />
                    </div>

                    <div className="space-y-2">
                        <label className="flex items-start gap-2 cursor-pointer">
                            <input type="checkbox" checked={isOpen} onChange={e => setIsOpen(e.target.checked)} className="mt-0.5" />
                            <div>
                                <p className="text-sm font-medium text-slate-900 dark:text-white">Add everyone</p>
                                <p className="text-[11px] text-slate-500 dark:text-slate-400">Auto-include all current team members.</p>
                            </div>
                        </label>
                        <label className="flex items-start gap-2 cursor-pointer">
                            <input type="checkbox" checked={isAnnouncement} onChange={e => setIsAnnouncement(e.target.checked)} className="mt-0.5" />
                            <div>
                                <p className="text-sm font-medium text-slate-900 dark:text-white">Announcement only</p>
                                <p className="text-[11px] text-slate-500 dark:text-slate-400">Only owners/admins can post here.</p>
                            </div>
                        </label>
                    </div>

                    {!isOpen && (
                        <div>
                            <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">Members</label>
                            <MultiUserSelect
                                users={candidates.map(m => ({ id: m.id, full_name: m.full_name, email: m.email, role: m.role }))}
                                selectedIds={memberIds}
                                onChange={setMemberIds}
                                showPrimary={false}
                                placeholder="Select members…"
                            />
                        </div>
                    )}
                </div>

                <div className="flex items-center justify-end gap-2 px-4 py-3 border-t border-slate-200 dark:border-slate-800">
                    <button onClick={handleClose} className="px-3 py-1.5 text-sm font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md">Cancel</button>
                    <button
                        onClick={handleCreate}
                        disabled={submitting || !name.trim()}
                        className="px-3 py-1.5 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-md disabled:opacity-50"
                    >
                        {submitting ? "Creating…" : "Create"}
                    </button>
                </div>
            </div>
        </div>
    )
}
