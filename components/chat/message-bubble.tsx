"use client"

import { useState } from "react"
import { CornerUpLeft, Pencil, Trash2, Smile, Check, X } from "lucide-react"
import type { ChatMessage } from "./types"
import { AttachmentPreview } from "./attachment-preview"
import { EmojiPicker } from "./emoji-picker"

interface MessageBubbleProps {
    message: ChatMessage
    isOwn: boolean
    isAdmin: boolean
    showSender: boolean
    repliedTo: ChatMessage | null
    currentUserId: string
    onReply: (message: ChatMessage) => void
    onEdit: (id: string, content: string) => Promise<boolean>
    onDelete: (id: string) => Promise<boolean>
    onReact: (id: string, emoji: string) => void
    onScrollToReply?: (id: string) => void
}

const EDIT_WINDOW_MS = 15 * 60 * 1000

function formatTime(iso: string) {
    const d = new Date(iso)
    const now = new Date()
    if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    return d.toLocaleDateString([], { month: "short", day: "numeric" }) + " " + d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
}

function renderContentWithMentions(content: string) {
    const parts = content.split(/(@[\w.-]+)/g)
    return parts.map((p, i) => p.startsWith("@")
        ? <span key={i} className="font-semibold text-emerald-700 dark:text-emerald-400 bg-emerald-100/40 dark:bg-emerald-900/30 rounded px-1">{p}</span>
        : <span key={i}>{p}</span>
    )
}

function aggregateReactions(message: ChatMessage, currentUserId: string) {
    const groups = new Map<string, { emoji: string; count: number; mine: boolean; userIds: string[] }>()
    for (const r of message.reactions || []) {
        const g = groups.get(r.emoji) || { emoji: r.emoji, count: 0, mine: false, userIds: [] }
        g.count += 1
        g.userIds.push(r.user_id)
        if (r.user_id === currentUserId) g.mine = true
        groups.set(r.emoji, g)
    }
    return Array.from(groups.values())
}

export function MessageBubble({
    message, isOwn, isAdmin, showSender, repliedTo, currentUserId,
    onReply, onEdit, onDelete, onReact, onScrollToReply,
}: MessageBubbleProps) {
    const [editing, setEditing] = useState(false)
    const [draft, setDraft] = useState(message.content)
    const [showPicker, setShowPicker] = useState(false)

    const isDeleted = !!message.deleted_at
    const canEdit = isOwn && !isDeleted && (Date.now() - new Date(message.created_at).getTime() < EDIT_WINDOW_MS)
    const canDelete = !isDeleted && (isOwn || isAdmin)

    const reactions = aggregateReactions(message, currentUserId)

    const submitEdit = async () => {
        const trimmed = draft.trim()
        if (!trimmed || trimmed === message.content) { setEditing(false); return }
        const ok = await onEdit(message.id, trimmed)
        if (ok) setEditing(false)
    }

    return (
        <div className={`group flex gap-2.5 ${isOwn ? "flex-row-reverse" : ""}`}>
            {showSender ? (
                <div className={`w-8 h-8 rounded-full flex items-center justify-center text-white text-xs font-bold shrink-0 ${isOwn ? "bg-emerald-700" : "bg-slate-600"}`}>
                    {(message.sender?.full_name || "?")[0]?.toUpperCase()}
                </div>
            ) : <div className="w-8 shrink-0" />}

            <div className={`max-w-[75%] flex flex-col ${isOwn ? "items-end" : "items-start"}`}>
                {showSender && (
                    <p className={`text-[11px] font-semibold mb-0.5 text-slate-500 dark:text-slate-400 ${isOwn ? "text-right" : ""}`}>
                        {message.sender?.full_name || "Unknown"}
                    </p>
                )}

                <div className="relative">
                    {repliedTo && (
                        <button
                            onClick={() => onScrollToReply?.(repliedTo.id)}
                            className={`block text-left max-w-full mb-1 px-2 py-1 border-l-2 border-emerald-500 rounded text-[11px] bg-slate-100/70 dark:bg-slate-800/70 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors ${isOwn ? "ml-auto" : ""}`}
                        >
                            <span className="font-semibold text-slate-700 dark:text-slate-300">{repliedTo.sender?.full_name || "Unknown"}</span>
                            <span className="block text-slate-500 dark:text-slate-400 truncate max-w-[260px]">{repliedTo.deleted_at ? "Message deleted" : repliedTo.content}</span>
                        </button>
                    )}

                    <div className={`px-3 py-2 rounded-xl text-sm leading-relaxed break-words whitespace-pre-wrap ${isOwn
                        ? "bg-emerald-700 text-white rounded-tr-sm"
                        : "bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-white rounded-tl-sm"}`}>

                        {isDeleted ? (
                            <span className="italic opacity-70">Message deleted</span>
                        ) : editing ? (
                            <div className="flex flex-col gap-1.5">
                                <textarea
                                    value={draft}
                                    onChange={e => setDraft(e.target.value)}
                                    rows={Math.min(6, Math.max(1, draft.split("\n").length))}
                                    className="w-full bg-white/10 dark:bg-black/20 rounded p-1 text-sm resize-none border border-white/30 focus:outline-none focus:ring-1 focus:ring-white/50"
                                    autoFocus
                                />
                                <div className="flex items-center justify-end gap-1">
                                    <button onClick={() => { setEditing(false); setDraft(message.content) }} className="p-1 rounded hover:bg-white/10" title="Cancel">
                                        <X className="w-3.5 h-3.5" />
                                    </button>
                                    <button onClick={submitEdit} className="p-1 rounded hover:bg-white/10" title="Save">
                                        <Check className="w-3.5 h-3.5" />
                                    </button>
                                </div>
                            </div>
                        ) : (
                            <>
                                {message.content && <div>{renderContentWithMentions(message.content)}</div>}
                                {message.attachments && message.attachments.length > 0 && (
                                    <div className="flex flex-col gap-1.5">
                                        {message.attachments.map(a => <AttachmentPreview key={a.id} attachment={a} />)}
                                    </div>
                                )}
                            </>
                        )}
                    </div>

                    {!isDeleted && !editing && (
                        <div className={`absolute top-0 ${isOwn ? "right-full mr-1" : "left-full ml-1"} hidden group-hover:flex items-center gap-0.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md shadow-sm p-0.5`}>
                            <button onClick={() => setShowPicker(true)} className="p-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 rounded text-slate-600 dark:text-slate-300" title="React">
                                <Smile className="w-3.5 h-3.5" />
                            </button>
                            <button onClick={() => onReply(message)} className="p-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 rounded text-slate-600 dark:text-slate-300" title="Reply">
                                <CornerUpLeft className="w-3.5 h-3.5" />
                            </button>
                            {canEdit && (
                                <button onClick={() => setEditing(true)} className="p-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 rounded text-slate-600 dark:text-slate-300" title="Edit">
                                    <Pencil className="w-3.5 h-3.5" />
                                </button>
                            )}
                            {canDelete && (
                                <button onClick={() => onDelete(message.id)} className="p-1.5 hover:bg-rose-50 dark:hover:bg-rose-900/30 rounded text-rose-600 dark:text-rose-400" title="Delete">
                                    <Trash2 className="w-3.5 h-3.5" />
                                </button>
                            )}
                            {showPicker && (
                                <EmojiPicker
                                    align={isOwn ? "left" : "right"}
                                    onClose={() => setShowPicker(false)}
                                    onPick={(emoji) => onReact(message.id, emoji)}
                                />
                            )}
                        </div>
                    )}
                </div>

                {reactions.length > 0 && (
                    <div className={`flex flex-wrap gap-1 mt-1 ${isOwn ? "justify-end" : ""}`}>
                        {reactions.map(g => (
                            <button
                                key={g.emoji}
                                onClick={() => onReact(message.id, g.emoji)}
                                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-xs border transition-colors ${g.mine
                                    ? "bg-emerald-50 border-emerald-300 text-emerald-800 dark:bg-emerald-900/30 dark:border-emerald-700 dark:text-emerald-200"
                                    : "bg-slate-50 border-slate-200 text-slate-700 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200"}`}
                            >
                                <span>{g.emoji}</span>
                                <span className="font-semibold tabular-nums">{g.count}</span>
                            </button>
                        ))}
                    </div>
                )}

                <p className={`text-[10px] text-slate-500 dark:text-slate-400 mt-0.5 ${isOwn ? "text-right" : ""}`}>
                    {formatTime(message.created_at)}
                    {message.edited_at && !isDeleted && <span className="ml-1 italic">(edited)</span>}
                </p>
            </div>
        </div>
    )
}
