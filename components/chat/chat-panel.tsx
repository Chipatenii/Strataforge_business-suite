"use client"

import { useEffect, useState } from "react"
import { X } from "lucide-react"
import { ChatRoom } from "./chat-room"
import { hasPermission } from "@/lib/permissions"
import { createClient } from "@/lib/supabase/client"
import type { UserProfile } from "@/lib/types"

interface ChatPanelProps {
    isOpen: boolean
    onClose: () => void
    userId: string
}

export function ChatPanel({ isOpen, onClose, userId }: ChatPanelProps) {
    const supabase = createClient()
    const [role, setRole] = useState<UserProfile["role"] | null>(null)

    useEffect(() => {
        if (!isOpen) return
        let cancelled = false
        supabase.from("profiles").select("role").eq("id", userId).maybeSingle()
            .then(({ data }) => { if (!cancelled) setRole((data?.role as UserProfile["role"]) || null) })
        return () => { cancelled = true }
    }, [isOpen, supabase, userId])

    if (!isOpen) return null

    const isAdmin = hasPermission(role, "system:admin")
    const canCreateGroup = hasPermission(role, "chat:create_channel")

    return (
        <>
            <div className="fixed inset-0 bg-black/20 backdrop-blur-sm z-40" onClick={onClose} />

            <div className="fixed right-0 top-0 bottom-0 w-full sm:w-[420px] bg-white dark:bg-slate-950 z-50 border-l border-slate-200 dark:border-slate-800 flex flex-col animate-slide-in-right">
                <div className="flex items-center justify-end px-2 py-2 border-b border-slate-200 dark:border-slate-800">
                    <button
                        onClick={onClose}
                        className="p-1.5 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 transition-colors"
                        aria-label="Close chat"
                    >
                        <X className="w-4 h-4" />
                    </button>
                </div>
                <div className="flex-1 min-h-0 overflow-hidden">
                    <ChatRoom
                        userId={userId}
                        isAdmin={isAdmin}
                        canCreateGroup={canCreateGroup}
                        compact={true}
                    />
                </div>
            </div>
        </>
    )
}
