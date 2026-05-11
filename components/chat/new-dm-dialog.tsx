"use client"

import { useState } from "react"
import { X, Search } from "lucide-react"
import { toast } from "sonner"
import type { ChatProfileLite } from "./types"

interface NewDMDialogProps {
    open: boolean
    members: ChatProfileLite[]
    currentUserId: string
    onClose: () => void
    onOpened: (channelId: string) => void
}

export function NewDMDialog({ open, members, currentUserId, onClose, onOpened }: NewDMDialogProps) {
    const [query, setQuery] = useState("")
    const [submitting, setSubmitting] = useState<string | null>(null)

    if (!open) return null

    const candidates = members.filter(m => m.id !== currentUserId)
    const filtered = candidates.filter(m => {
        const q = query.toLowerCase().trim()
        if (!q) return true
        return (m.full_name || "").toLowerCase().includes(q) || (m.email || "").toLowerCase().includes(q)
    })

    const startDM = async (peerId: string) => {
        setSubmitting(peerId)
        try {
            const res = await fetch("/api/chat/channels", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ is_dm: true, member_ids: [peerId] }),
            })
            if (res.ok) {
                const data = await res.json()
                onOpened(data.id)
            } else {
                toast.error("Failed to start DM")
            }
        } finally {
            setSubmitting(null)
        }
    }

    return (
        <div className="fixed inset-0 z-[70] flex items-center justify-center p-4">
            <div className="fixed inset-0 bg-black/40 backdrop-blur-sm" onClick={onClose} />
            <div className="relative w-full max-w-md bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-700 shadow-xl flex flex-col max-h-[80vh]">
                <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 dark:border-slate-800">
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white">New direct message</h3>
                    <button onClick={onClose} className="p-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500">
                        <X className="w-4 h-4" />
                    </button>
                </div>
                <div className="p-3 border-b border-slate-200 dark:border-slate-800">
                    <div className="relative">
                        <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400" />
                        <input
                            autoFocus
                            value={query}
                            onChange={e => setQuery(e.target.value)}
                            placeholder="Search team…"
                            className="w-full pl-8 pr-2 py-2 rounded-md text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                        />
                    </div>
                </div>
                <div className="flex-1 overflow-y-auto py-1">
                    {filtered.length === 0 ? (
                        <p className="text-center text-sm text-slate-500 dark:text-slate-400 py-8">No matches.</p>
                    ) : filtered.map(m => (
                        <button
                            key={m.id}
                            onClick={() => startDM(m.id)}
                            disabled={submitting === m.id}
                            className="w-full text-left px-4 py-2.5 flex items-center gap-3 hover:bg-slate-50 dark:hover:bg-slate-800/40 disabled:opacity-50"
                        >
                            <div className="w-8 h-8 rounded-full bg-slate-300 dark:bg-slate-700 text-white text-xs font-bold flex items-center justify-center">
                                {(m.full_name || "?")[0]?.toUpperCase()}
                            </div>
                            <div className="flex-1 min-w-0">
                                <p className="text-sm font-medium text-slate-900 dark:text-white truncate">{m.full_name || "Unnamed"}</p>
                                {m.role && <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">{m.role}</p>}
                            </div>
                        </button>
                    ))}
                </div>
            </div>
        </div>
    )
}
