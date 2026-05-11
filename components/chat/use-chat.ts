"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { createClient } from "@/lib/supabase/client"
import type { ChatChannel, ChatMessage, ChatProfileLite, ChatReaction, ChatAttachment } from "./types"

interface UseChatOptions {
    userId: string
}

export interface SendAttachment {
    path: string
    file_url: string
    file_name: string
    mime_type?: string | null
    size_bytes?: number | null
}

export interface ChatState {
    userId: string
    channels: ChatChannel[]
    activeChannelId: string | null
    activeChannel: ChatChannel | null
    messages: ChatMessage[]
    members: ChatProfileLite[]
    loadingChannels: boolean
    loadingMessages: boolean
    sending: boolean
    setActiveChannelId: (id: string | null) => void
    refreshChannels: () => Promise<void>
    sendMessage: (input: { content: string; replyTo?: string | null; attachments?: SendAttachment[] }) => Promise<boolean>
    editMessage: (id: string, content: string) => Promise<boolean>
    deleteMessage: (id: string) => Promise<boolean>
    toggleReaction: (messageId: string, emoji: string) => Promise<void>
    refreshMembers: () => Promise<void>
}

export function useChat({ userId }: UseChatOptions): ChatState {
    const supabase = createClient()
    const [channels, setChannels] = useState<ChatChannel[]>([])
    const [activeChannelId, setActiveChannelId] = useState<string | null>(null)
    const [messages, setMessages] = useState<ChatMessage[]>([])
    const [members, setMembers] = useState<ChatProfileLite[]>([])
    const [loadingChannels, setLoadingChannels] = useState(true)
    const [loadingMessages, setLoadingMessages] = useState(false)
    const [sending, setSending] = useState(false)

    const activeChannel = channels.find(c => c.id === activeChannelId) || null

    const refreshChannels = useCallback(async () => {
        try {
            const res = await fetch("/api/chat/channels")
            if (res.ok) {
                const data: ChatChannel[] = await res.json()
                setChannels(data)
            }
        } catch (e) {
            console.error("refreshChannels", e)
        } finally {
            setLoadingChannels(false)
        }
    }, [])

    const refreshMembers = useCallback(async () => {
        try {
            const res = await fetch("/api/chat/members")
            if (res.ok) {
                const data: ChatProfileLite[] = await res.json()
                setMembers(data)
            }
        } catch (e) {
            console.error("refreshMembers", e)
        }
    }, [])

    useEffect(() => { refreshChannels() }, [refreshChannels])
    useEffect(() => { refreshMembers() }, [refreshMembers])

    // Load messages for the active channel
    useEffect(() => {
        if (!activeChannelId) {
            setMessages([])
            return
        }
        let cancelled = false
        setLoadingMessages(true)
        fetch(`/api/chat/messages?channel_id=${activeChannelId}&limit=100`)
            .then(r => r.ok ? r.json() : [])
            .then((data: ChatMessage[]) => {
                if (cancelled) return
                setMessages(Array.isArray(data) ? data : [])
            })
            .catch(e => console.error("loadMessages", e))
            .finally(() => { if (!cancelled) setLoadingMessages(false) })
        return () => { cancelled = true }
    }, [activeChannelId])

    // Realtime: messages, reactions, attachments for the active channel.
    // Sender is enriched from the locally cached members directory rather than
    // a direct profiles query — most staff roles can't read other profiles via
    // RLS, so the join would silently return null.
    const membersRef = useRef<ChatProfileLite[]>([])
    useEffect(() => { membersRef.current = members }, [members])

    useEffect(() => {
        if (!activeChannelId) return

        const channel = supabase
            .channel(`chat:${activeChannelId}`)
            .on(
                "postgres_changes",
                { event: "INSERT", schema: "public", table: "chat_messages", filter: `channel_id=eq.${activeChannelId}` },
                (payload) => {
                    const raw = payload.new as ChatMessage
                    const sender = membersRef.current.find(m => m.id === raw.sender_id) || null
                    const enriched: ChatMessage = { ...raw, sender, reactions: [], attachments: [] }
                    setMessages(prev => {
                        if (prev.some(m => m.id === enriched.id)) return prev
                        return [...prev, enriched].sort((a, b) =>
                            a.created_at === b.created_at ? a.id.localeCompare(b.id) : a.created_at.localeCompare(b.created_at)
                        )
                    })
                }
            )
            .on(
                "postgres_changes",
                { event: "UPDATE", schema: "public", table: "chat_messages", filter: `channel_id=eq.${activeChannelId}` },
                (payload) => {
                    const updated = payload.new as ChatMessage
                    setMessages(prev => prev.map(m => m.id === updated.id
                        ? { ...m, content: updated.content, edited_at: updated.edited_at, deleted_at: updated.deleted_at }
                        : m
                    ))
                }
            )
            .on(
                "postgres_changes",
                { event: "INSERT", schema: "public", table: "chat_message_reactions" },
                (payload) => {
                    const r = payload.new as ChatReaction
                    setMessages(prev => prev.map(m => m.id === r.message_id
                        ? { ...m, reactions: [...(m.reactions || []), r] }
                        : m
                    ))
                }
            )
            .on(
                "postgres_changes",
                { event: "DELETE", schema: "public", table: "chat_message_reactions" },
                (payload) => {
                    const old = payload.old as ChatReaction
                    setMessages(prev => prev.map(m => m.id === old.message_id
                        ? { ...m, reactions: (m.reactions || []).filter(r => r.id !== old.id) }
                        : m
                    ))
                }
            )
            .on(
                "postgres_changes",
                { event: "INSERT", schema: "public", table: "chat_attachments" },
                (payload) => {
                    const a = payload.new as ChatAttachment
                    setMessages(prev => prev.map(m => m.id === a.message_id
                        ? { ...m, attachments: [...(m.attachments || []), a] }
                        : m
                    ))
                }
            )
            .subscribe()

        return () => { supabase.removeChannel(channel) }
    }, [activeChannelId, supabase])

    // Realtime: any new message anywhere refreshes channel list (for unread + last msg)
    const refreshDebounce = useRef<NodeJS.Timeout | null>(null)
    useEffect(() => {
        const channel = supabase
            .channel("chat:channels-fanout")
            .on("postgres_changes", { event: "INSERT", schema: "public", table: "chat_messages" }, () => {
                if (refreshDebounce.current) clearTimeout(refreshDebounce.current)
                refreshDebounce.current = setTimeout(() => { refreshChannels() }, 400)
            })
            .on("postgres_changes", { event: "INSERT", schema: "public", table: "chat_channel_members" }, () => {
                if (refreshDebounce.current) clearTimeout(refreshDebounce.current)
                refreshDebounce.current = setTimeout(() => { refreshChannels() }, 400)
            })
            .subscribe()
        return () => { supabase.removeChannel(channel) }
    }, [supabase, refreshChannels])

    const sendMessage = useCallback(async (input: { content: string; replyTo?: string | null; attachments?: SendAttachment[] }) => {
        if (!activeChannelId) return false
        const atts = input.attachments || []
        if (!input.content.trim() && atts.length === 0) return false
        setSending(true)
        try {
            const res = await fetch("/api/chat/messages", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    channel_id: activeChannelId,
                    content: input.content,
                    reply_to: input.replyTo || null,
                    attachments: atts,
                }),
            })
            return res.ok
        } catch (e) {
            console.error("sendMessage", e)
            return false
        } finally {
            setSending(false)
        }
    }, [activeChannelId])

    const editMessage = useCallback(async (id: string, content: string) => {
        try {
            const res = await fetch(`/api/chat/messages/${id}`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ content }),
            })
            return res.ok
        } catch (e) { console.error("editMessage", e); return false }
    }, [])

    const deleteMessage = useCallback(async (id: string) => {
        try {
            const res = await fetch(`/api/chat/messages/${id}`, { method: "DELETE" })
            return res.ok
        } catch (e) { console.error("deleteMessage", e); return false }
    }, [])

    const toggleReaction = useCallback(async (messageId: string, emoji: string) => {
        try {
            await fetch(`/api/chat/messages/${messageId}/reactions`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ emoji }),
            })
        } catch (e) { console.error("toggleReaction", e) }
    }, [])

    return {
        userId,
        channels,
        activeChannelId,
        activeChannel,
        messages,
        members,
        loadingChannels,
        loadingMessages,
        sending,
        setActiveChannelId,
        refreshChannels,
        sendMessage,
        editMessage,
        deleteMessage,
        toggleReaction,
        refreshMembers,
    }
}
