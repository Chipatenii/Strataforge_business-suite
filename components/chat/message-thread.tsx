"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { MessageSquare } from "lucide-react"
import { MessageBubble } from "./message-bubble"
import type { ChatMessage, ChatProfileLite } from "./types"

interface MessageThreadProps {
    messages: ChatMessage[]
    currentUserId: string
    isAdmin: boolean
    loading: boolean
    onReply: (m: ChatMessage) => void
    onEdit: (id: string, content: string) => Promise<boolean>
    onDelete: (id: string) => Promise<boolean>
    onReact: (id: string, emoji: string) => void
}

function dayLabel(iso: string) {
    const d = new Date(iso)
    const now = new Date()
    const today = now.toDateString()
    const yesterday = new Date(now.getTime() - 86_400_000).toDateString()
    if (d.toDateString() === today) return "Today"
    if (d.toDateString() === yesterday) return "Yesterday"
    return d.toLocaleDateString([], { weekday: "long", month: "short", day: "numeric" })
}

export function MessageThread({
    messages, currentUserId, isAdmin, loading, onReply, onEdit, onDelete, onReact,
}: MessageThreadProps) {
    const containerRef = useRef<HTMLDivElement>(null)
    const endRef = useRef<HTMLDivElement>(null)
    const [autoScroll, setAutoScroll] = useState(true)

    const messageMap = useMemo(() => {
        const m = new Map<string, ChatMessage>()
        for (const msg of messages) m.set(msg.id, msg)
        return m
    }, [messages])

    useEffect(() => {
        if (autoScroll) endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" })
    }, [messages, autoScroll])

    const handleScroll = () => {
        const el = containerRef.current
        if (!el) return
        const distance = el.scrollHeight - el.scrollTop - el.clientHeight
        setAutoScroll(distance < 100)
    }

    const scrollToMessage = (id: string) => {
        const node = containerRef.current?.querySelector(`[data-msg-id="${id}"]`)
        node?.scrollIntoView({ behavior: "smooth", block: "center" })
    }

    if (loading) {
        return (
            <div className="flex-1 flex items-center justify-center">
                <div className="animate-spin rounded-full h-6 w-6 border-2 border-emerald-600 border-t-transparent" />
            </div>
        )
    }

    if (messages.length === 0) {
        return (
            <div className="flex-1 flex items-center justify-center text-center px-4">
                <div>
                    <MessageSquare className="w-10 h-10 text-slate-300 dark:text-slate-700 mx-auto mb-2" />
                    <p className="text-sm text-slate-500 dark:text-slate-400">No messages yet. Say hello.</p>
                </div>
            </div>
        )
    }

    let lastDay = ""

    return (
        <div
            ref={containerRef}
            onScroll={handleScroll}
            className="flex-1 overflow-y-auto px-4 py-4 space-y-3"
        >
            {messages.map((msg, idx) => {
                const day = new Date(msg.created_at).toDateString()
                const showDay = day !== lastDay
                lastDay = day

                const isOwn = msg.sender_id === currentUserId
                const prev = messages[idx - 1]
                const showSender = !prev
                    || prev.sender_id !== msg.sender_id
                    || (new Date(msg.created_at).getTime() - new Date(prev.created_at).getTime()) > 5 * 60 * 1000
                const repliedTo = msg.reply_to ? messageMap.get(msg.reply_to) || null : null

                return (
                    <div key={msg.id} data-msg-id={msg.id}>
                        {showDay && (
                            <div className="flex items-center gap-3 my-3">
                                <div className="flex-1 h-px bg-slate-200 dark:bg-slate-800" />
                                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                                    {dayLabel(msg.created_at)}
                                </span>
                                <div className="flex-1 h-px bg-slate-200 dark:bg-slate-800" />
                            </div>
                        )}
                        <MessageBubble
                            message={msg}
                            isOwn={isOwn}
                            isAdmin={isAdmin}
                            showSender={showSender}
                            repliedTo={repliedTo}
                            currentUserId={currentUserId}
                            onReply={onReply}
                            onEdit={onEdit}
                            onDelete={onDelete}
                            onReact={onReact}
                            onScrollToReply={scrollToMessage}
                        />
                    </div>
                )
            })}
            <div ref={endRef} />
        </div>
    )
}
