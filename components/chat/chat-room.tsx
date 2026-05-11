"use client"

import { useEffect, useState } from "react"
import { Hash, Users, Megaphone, Info, ChevronLeft, MessageSquare } from "lucide-react"
import { useChat } from "./use-chat"
import { ChannelList } from "./channel-list"
import { MessageThread } from "./message-thread"
import { MessageComposer } from "./message-composer"
import { ChannelInfoPanel } from "./channel-info-panel"
import { NewGroupDialog } from "./new-group-dialog"
import { NewDMDialog } from "./new-dm-dialog"
import type { ChatChannel, ChatMessage, ChatProfileLite } from "./types"

interface ChatRoomProps {
    userId: string
    isAdmin: boolean
    canCreateGroup: boolean
    /** When true, renders a single-pane stack (mobile / slide-over). */
    compact?: boolean
    /** Optional initial channel to open (e.g. from a deep link). */
    initialChannelId?: string | null
    onBack?: () => void
}

function dmCounterpartName(channel: ChatChannel, currentUserId: string, members: ChatProfileLite[]) {
    const otherId = channel.members?.find(m => m.user_id !== currentUserId)?.user_id
    if (!otherId) return "Direct Message"
    const profile = channel.members?.find(m => m.user_id === otherId)?.user
        || members.find(m => m.id === otherId)
    return profile?.full_name || "Direct Message"
}

export function ChatRoom({ userId, isAdmin, canCreateGroup, compact = false, initialChannelId, onBack }: ChatRoomProps) {
    const chat = useChat({ userId })
    const [showInfo, setShowInfo] = useState(false)
    const [replyingTo, setReplyingTo] = useState<ChatMessage | null>(null)
    const [showNewGroup, setShowNewGroup] = useState(false)
    const [showNewDM, setShowNewDM] = useState(false)

    const { channels, activeChannelId, setActiveChannelId } = chat

    // Apply initial channel once channels are loaded
    useEffect(() => {
        if (initialChannelId && channels.some(c => c.id === initialChannelId)) {
            setActiveChannelId(initialChannelId)
        }
        // Intentionally only run when the channel list or initial id changes.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [initialChannelId, channels.length])

    // Reset reply when switching channels
    useEffect(() => { setReplyingTo(null); setShowInfo(false) }, [activeChannelId])

    const active = chat.activeChannel
    const headerTitle = !active
        ? "Team Chat"
        : active.is_dm
            ? dmCounterpartName(active, userId, chat.members)
            : active.name

    const HeaderIcon = !active ? MessageSquare : active.is_dm ? Users : active.is_announcement ? Megaphone : Hash

    const canPost = !active ? false : (!active.is_announcement || isAdmin)
    const canPostReason = active?.is_announcement && !isAdmin
        ? "Announcement channel — only admins can post."
        : undefined

    const showList = !compact || !active
    const showThread = !compact || !!active

    return (
        <div className="flex h-full w-full overflow-hidden bg-white dark:bg-slate-950">
            {showList && (
                <div className={`${compact ? "w-full" : "w-72 lg:w-80 border-r border-slate-200 dark:border-slate-800"} flex flex-col`}>
                    <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2">
                        {compact && onBack && (
                            <button onClick={onBack} className="p-1.5 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 md:hidden">
                                <ChevronLeft className="w-4 h-4" />
                            </button>
                        )}
                        <h2 className="text-sm font-semibold text-slate-900 dark:text-white inline-flex items-center gap-1.5">
                            <MessageSquare className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                            Team Chat
                        </h2>
                    </div>
                    <ChannelList
                        channels={chat.channels}
                        activeChannelId={chat.activeChannelId}
                        currentUserId={userId}
                        members={chat.members}
                        loading={chat.loadingChannels}
                        canCreateGroup={canCreateGroup}
                        onSelect={chat.setActiveChannelId}
                        onNewGroup={() => setShowNewGroup(true)}
                        onNewDM={() => setShowNewDM(true)}
                    />
                </div>
            )}

            {showThread && (
                <div className="flex-1 flex flex-col min-w-0">
                    {!active ? (
                        <div className="flex-1 flex items-center justify-center text-center px-4">
                            <div>
                                <MessageSquare className="w-12 h-12 text-slate-300 dark:text-slate-700 mx-auto mb-3" />
                                <p className="text-sm text-slate-500 dark:text-slate-400">Select a channel to start chatting.</p>
                            </div>
                        </div>
                    ) : (
                        <>
                            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2">
                                {compact && (
                                    <button onClick={() => chat.setActiveChannelId(null)} className="p-1.5 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500">
                                        <ChevronLeft className="w-4 h-4" />
                                    </button>
                                )}
                                <HeaderIcon className="w-4 h-4 text-slate-500 dark:text-slate-400" />
                                <div className="flex-1 min-w-0">
                                    <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">{headerTitle}</p>
                                    {!active.is_dm && active.description && (
                                        <p className="text-xs text-slate-500 dark:text-slate-400 truncate">{active.description}</p>
                                    )}
                                </div>
                                <button
                                    onClick={() => setShowInfo(v => !v)}
                                    className={`p-1.5 rounded-md text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 ${showInfo ? "bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-white" : ""}`}
                                    title="Channel info"
                                >
                                    <Info className="w-4 h-4" />
                                </button>
                            </div>

                            <div className="flex-1 flex min-h-0">
                                <div className="flex-1 flex flex-col min-w-0">
                                    <MessageThread
                                        messages={chat.messages}
                                        currentUserId={userId}
                                        isAdmin={isAdmin}
                                        loading={chat.loadingMessages}
                                        onReply={setReplyingTo}
                                        onEdit={chat.editMessage}
                                        onDelete={chat.deleteMessage}
                                        onReact={chat.toggleReaction}
                                    />
                                    <MessageComposer
                                        channelId={active.id}
                                        channelLabel={active.is_dm ? headerTitle : `#${active.name}`}
                                        members={chat.members}
                                        sending={chat.sending}
                                        replyingTo={replyingTo}
                                        onCancelReply={() => setReplyingTo(null)}
                                        onSend={chat.sendMessage}
                                        canPost={canPost}
                                        canPostReason={canPostReason}
                                    />
                                </div>

                                {showInfo && !compact && (
                                    <ChannelInfoPanel
                                        channel={active}
                                        currentUserId={userId}
                                        isAdmin={isAdmin}
                                        members={chat.members}
                                        onClose={() => setShowInfo(false)}
                                        onChanged={chat.refreshChannels}
                                        onLeft={() => { chat.setActiveChannelId(null); chat.refreshChannels(); setShowInfo(false) }}
                                    />
                                )}
                            </div>
                        </>
                    )}
                </div>
            )}

            <NewGroupDialog
                open={showNewGroup}
                members={chat.members}
                currentUserId={userId}
                onClose={() => setShowNewGroup(false)}
                onCreated={(id) => { setShowNewGroup(false); chat.refreshChannels().then(() => chat.setActiveChannelId(id)) }}
            />
            <NewDMDialog
                open={showNewDM}
                members={chat.members}
                currentUserId={userId}
                onClose={() => setShowNewDM(false)}
                onOpened={(id) => { setShowNewDM(false); chat.refreshChannels().then(() => chat.setActiveChannelId(id)) }}
            />

            {showInfo && compact && active && (
                <div className="fixed inset-0 z-[65] flex items-stretch">
                    <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={() => setShowInfo(false)} />
                    <div className="relative ml-auto w-full max-w-sm h-full">
                        <ChannelInfoPanel
                            channel={active}
                            currentUserId={userId}
                            isAdmin={isAdmin}
                            members={chat.members}
                            onClose={() => setShowInfo(false)}
                            onChanged={chat.refreshChannels}
                            onLeft={() => { chat.setActiveChannelId(null); chat.refreshChannels(); setShowInfo(false) }}
                        />
                    </div>
                </div>
            )}
        </div>
    )
}
