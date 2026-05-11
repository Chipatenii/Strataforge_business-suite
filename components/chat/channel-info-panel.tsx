"use client"

import { useEffect, useState } from "react"
import { X, Users, UserPlus, UserMinus, LogOut, Pencil, Bell, BellOff } from "lucide-react"
import { toast } from "sonner"
import { MultiUserSelect } from "@/components/ui/multi-user-select"
import type { ChatChannel, ChatProfileLite } from "./types"

interface ChannelInfoPanelProps {
    channel: ChatChannel
    currentUserId: string
    isAdmin: boolean
    members: ChatProfileLite[]
    onClose: () => void
    onChanged: () => void
    onLeft: () => void
}

export function ChannelInfoPanel({
    channel, currentUserId, isAdmin, members, onClose, onChanged, onLeft,
}: ChannelInfoPanelProps) {
    const isCreator = channel.created_by === currentUserId
    const canManage = isAdmin || isCreator

    const [memberRows, setMemberRows] = useState<{ user_id: string; user: ChatProfileLite | null; is_muted?: boolean; muted_until?: string | null }[]>([])
    const [loading, setLoading] = useState(true)
    const [adding, setAdding] = useState(false)
    const [pickIds, setPickIds] = useState<string[]>([])
    const [editingDesc, setEditingDesc] = useState(false)
    const [draftDesc, setDraftDesc] = useState(channel.description || "")
    const [isMuted, setIsMuted] = useState(false)
    const [muteSaving, setMuteSaving] = useState(false)

    const loadMembers = async () => {
        try {
            const res = await fetch(`/api/chat/channels/${channel.id}/members`)
            if (res.ok) {
                const rows = await res.json()
                setMemberRows(rows)
                const me = (rows as any[]).find(r => r.user_id === currentUserId)
                if (me) {
                    const until = me.muted_until ? new Date(me.muted_until).getTime() : 0
                    setIsMuted(!!me.is_muted && (!me.muted_until || until > Date.now()))
                }
            }
        } finally {
            setLoading(false)
        }
    }

    useEffect(() => { loadMembers() }, [channel.id])

    const toggleMute = async () => {
        const next = !isMuted
        setMuteSaving(true)
        const res = await fetch(`/api/chat/channels/${channel.id}/mute`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ is_muted: next, muted_until: null }),
        })
        setMuteSaving(false)
        if (res.ok) {
            setIsMuted(next)
            toast.success(next ? "Channel muted" : "Channel unmuted")
        } else {
            toast.error("Failed to update mute setting")
        }
    }

    const memberIds = new Set(memberRows.map(m => m.user_id))
    const addable = members.filter(m => !memberIds.has(m.id))

    const addMembers = async () => {
        if (pickIds.length === 0) return
        const res = await fetch(`/api/chat/channels/${channel.id}/members`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ user_ids: pickIds }),
        })
        if (res.ok) {
            toast.success("Members added")
            setPickIds([])
            setAdding(false)
            await loadMembers()
            onChanged()
        } else {
            toast.error("Failed to add members")
        }
    }

    const removeMember = async (userId: string) => {
        const res = await fetch(`/api/chat/channels/${channel.id}/members?user_id=${userId}`, { method: "DELETE" })
        if (res.ok) {
            await loadMembers()
            onChanged()
        } else {
            toast.error("Failed to remove member")
        }
    }

    const leaveChannel = async () => {
        const res = await fetch(`/api/chat/channels/${channel.id}/members?user_id=${currentUserId}`, { method: "DELETE" })
        if (res.ok) {
            toast.success("Left channel")
            onLeft()
        } else {
            toast.error("Could not leave")
        }
    }

    const saveDescription = async () => {
        const res = await fetch(`/api/chat/channels/${channel.id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ description: draftDesc }),
        })
        if (res.ok) {
            toast.success("Description updated")
            setEditingDesc(false)
            onChanged()
        } else {
            toast.error("Failed to update")
        }
    }

    return (
        <div className="w-full md:w-80 border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 flex flex-col">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Channel info</h3>
                <button onClick={onClose} className="p-1.5 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500">
                    <X className="w-4 h-4" />
                </button>
            </div>

            <div className="flex-1 overflow-y-auto">
                <div className="p-4 border-b border-slate-100 dark:border-slate-800">
                    <p className="text-xs text-slate-500 dark:text-slate-400">{channel.is_dm ? "Direct message" : channel.is_announcement ? "Announcement channel" : "Group channel"}</p>
                    <h4 className="text-base font-semibold text-slate-900 dark:text-white mt-1 break-words">{channel.name}</h4>
                    <div className="mt-3">
                        <button
                            onClick={toggleMute}
                            disabled={muteSaving}
                            className="inline-flex items-center gap-2 text-xs font-medium px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 disabled:opacity-50"
                        >
                            {isMuted
                                ? <><BellOff className="w-3.5 h-3.5" /> Notifications muted</>
                                : <><Bell className="w-3.5 h-3.5" /> Notifications on</>}
                        </button>
                    </div>
                    {!channel.is_dm && (
                        <div className="mt-2">
                            {editingDesc ? (
                                <div className="space-y-1.5">
                                    <textarea
                                        value={draftDesc}
                                        onChange={e => setDraftDesc(e.target.value)}
                                        rows={3}
                                        className="w-full px-2 py-1.5 text-sm bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                                    />
                                    <div className="flex gap-2">
                                        <button onClick={saveDescription} className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">Save</button>
                                        <button onClick={() => { setEditingDesc(false); setDraftDesc(channel.description || "") }} className="text-xs text-slate-500">Cancel</button>
                                    </div>
                                </div>
                            ) : (
                                <div className="flex items-start gap-2">
                                    <p className="text-sm text-slate-600 dark:text-slate-300 flex-1">
                                        {channel.description || <span className="italic text-slate-400">No description</span>}
                                    </p>
                                    {canManage && (
                                        <button onClick={() => setEditingDesc(true)} className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500">
                                            <Pencil className="w-3.5 h-3.5" />
                                        </button>
                                    )}
                                </div>
                            )}
                        </div>
                    )}
                </div>

                <div className="p-4">
                    <div className="flex items-center justify-between mb-2">
                        <p className="text-xs font-semibold text-slate-700 dark:text-slate-300 inline-flex items-center gap-1.5">
                            <Users className="w-3.5 h-3.5" /> Members ({memberRows.length})
                        </p>
                        {canManage && !channel.is_dm && (
                            <button
                                onClick={() => setAdding(v => !v)}
                                className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1"
                            >
                                <UserPlus className="w-3.5 h-3.5" /> Add
                            </button>
                        )}
                    </div>

                    {adding && (
                        <div className="mb-3 space-y-2">
                            <MultiUserSelect
                                users={addable.map(m => ({ id: m.id, full_name: m.full_name, email: m.email, role: m.role }))}
                                selectedIds={pickIds}
                                onChange={setPickIds}
                                showPrimary={false}
                                placeholder="Select people to add…"
                            />
                            <div className="flex gap-2 justify-end">
                                <button onClick={() => { setAdding(false); setPickIds([]) }} className="text-xs text-slate-500">Cancel</button>
                                <button onClick={addMembers} className="text-xs font-semibold px-3 py-1 rounded-md bg-emerald-700 text-white">Add</button>
                            </div>
                        </div>
                    )}

                    {loading ? (
                        <div className="py-4 flex items-center justify-center">
                            <div className="animate-spin rounded-full h-4 w-4 border-2 border-emerald-600 border-t-transparent" />
                        </div>
                    ) : (
                        <ul className="space-y-1">
                            {memberRows.map(m => (
                                <li key={m.user_id} className="flex items-center gap-2 px-2 py-1.5 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800/40">
                                    <div className="w-7 h-7 rounded-full bg-slate-300 dark:bg-slate-700 text-white text-xs font-bold flex items-center justify-center">
                                        {(m.user?.full_name || "?")[0]?.toUpperCase()}
                                    </div>
                                    <div className="flex-1 min-w-0">
                                        <p className="text-sm font-medium text-slate-900 dark:text-white truncate">
                                            {m.user?.full_name || "Unknown"}
                                            {m.user_id === channel.created_by && <span className="ml-1.5 text-[10px] font-bold uppercase text-emerald-700 dark:text-emerald-400">Owner</span>}
                                            {m.user_id === currentUserId && <span className="ml-1.5 text-[10px] text-slate-400">(you)</span>}
                                        </p>
                                        {m.user?.role && <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">{m.user.role}</p>}
                                    </div>
                                    {canManage && !channel.is_dm && m.user_id !== currentUserId && m.user_id !== channel.created_by && (
                                        <button
                                            onClick={() => removeMember(m.user_id)}
                                            className="p-1 rounded hover:bg-rose-50 dark:hover:bg-rose-900/30 text-rose-500"
                                            title="Remove"
                                        >
                                            <UserMinus className="w-3.5 h-3.5" />
                                        </button>
                                    )}
                                </li>
                            ))}
                        </ul>
                    )}
                </div>
            </div>

            {!channel.is_dm && channel.created_by !== currentUserId && (
                <div className="p-3 border-t border-slate-200 dark:border-slate-800">
                    <button
                        onClick={leaveChannel}
                        className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-md text-sm font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-900/20"
                    >
                        <LogOut className="w-3.5 h-3.5" /> Leave channel
                    </button>
                </div>
            )}
        </div>
    )
}
