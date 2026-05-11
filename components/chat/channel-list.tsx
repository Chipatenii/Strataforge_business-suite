"use client"

import { Hash, Users, Plus, Megaphone, MessageSquarePlus } from "lucide-react"
import type { ChatChannel, ChatProfileLite } from "./types"

interface ChannelListProps {
    channels: ChatChannel[]
    activeChannelId: string | null
    currentUserId: string
    members: ChatProfileLite[]
    loading: boolean
    canCreateGroup: boolean
    onSelect: (id: string) => void
    onNewGroup: () => void
    onNewDM: () => void
}

function formatTime(iso: string) {
    const d = new Date(iso)
    const now = new Date()
    if (d.toDateString() === now.toDateString()) {
        return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    }
    const days = Math.floor((now.getTime() - d.getTime()) / 86_400_000)
    if (days < 7) return d.toLocaleDateString([], { weekday: "short" })
    return d.toLocaleDateString([], { month: "short", day: "numeric" })
}

function dmCounterpart(channel: ChatChannel, currentUserId: string, members: ChatProfileLite[]) {
    const otherId = channel.members?.find(m => m.user_id !== currentUserId)?.user_id
    if (!otherId) return null
    return channel.members?.find(m => m.user_id === otherId)?.user
        || members.find(m => m.id === otherId)
        || null
}

export function ChannelList({
    channels, activeChannelId, currentUserId, members, loading, canCreateGroup,
    onSelect, onNewGroup, onNewDM,
}: ChannelListProps) {
    const groupChannels = channels.filter(c => !c.is_dm)
    const dmChannels = channels.filter(c => c.is_dm)

    return (
        <div className="flex flex-col h-full">
            <div className="px-3 py-3 border-b border-slate-100 dark:border-slate-800 flex items-center gap-2">
                {canCreateGroup && (
                    <button
                        onClick={onNewGroup}
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:text-emerald-800 dark:hover:text-emerald-300 px-2 py-1.5 rounded-md hover:bg-emerald-50 dark:hover:bg-emerald-900/20"
                    >
                        <Plus className="w-3.5 h-3.5" /> New Group
                    </button>
                )}
                <button
                    onClick={onNewDM}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white px-2 py-1.5 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                    <MessageSquarePlus className="w-3.5 h-3.5" /> New DM
                </button>
            </div>

            {loading ? (
                <div className="flex items-center justify-center py-16">
                    <div className="animate-spin rounded-full h-6 w-6 border-2 border-emerald-600 border-t-transparent" />
                </div>
            ) : channels.length === 0 ? (
                <div className="text-center py-12 px-4">
                    <Hash className="w-10 h-10 text-slate-300 dark:text-slate-700 mx-auto mb-3" />
                    <p className="text-sm text-slate-500 dark:text-slate-400">No channels yet.</p>
                </div>
            ) : (
                <div className="flex-1 overflow-y-auto">
                    {groupChannels.length > 0 && (
                        <div>
                            <p className="px-4 pt-3 pb-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">Channels</p>
                            <div className="divide-y divide-slate-100 dark:divide-slate-800/50">
                                {groupChannels.map(ch => (
                                    <ChannelRow
                                        key={ch.id}
                                        channel={ch}
                                        active={ch.id === activeChannelId}
                                        title={ch.name}
                                        Icon={ch.is_announcement ? Megaphone : Hash}
                                        onSelect={() => onSelect(ch.id)}
                                    />
                                ))}
                            </div>
                        </div>
                    )}

                    {dmChannels.length > 0 && (
                        <div>
                            <p className="px-4 pt-3 pb-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">Direct Messages</p>
                            <div className="divide-y divide-slate-100 dark:divide-slate-800/50">
                                {dmChannels.map(ch => {
                                    const other = dmCounterpart(ch, currentUserId, members)
                                    const title = other?.full_name || "Direct Message"
                                    return (
                                        <ChannelRow
                                            key={ch.id}
                                            channel={ch}
                                            active={ch.id === activeChannelId}
                                            title={title}
                                            Icon={Users}
                                            onSelect={() => onSelect(ch.id)}
                                        />
                                    )
                                })}
                            </div>
                        </div>
                    )}
                </div>
            )}
        </div>
    )
}

function ChannelRow({ channel, active, title, Icon, onSelect }: {
    channel: ChatChannel
    active: boolean
    title: string
    Icon: typeof Hash
    onSelect: () => void
}) {
    return (
        <button
            onClick={onSelect}
            className={`w-full text-left px-4 py-2.5 flex items-start gap-3 transition-colors ${active
                ? "bg-emerald-50 dark:bg-emerald-900/20"
                : "hover:bg-slate-50 dark:hover:bg-slate-800/40"}`}
        >
            <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${active
                ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300"
                : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300"}`}>
                <Icon className="w-4 h-4" />
            </div>
            <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between gap-2">
                    <span className={`text-sm truncate ${active
                        ? "font-semibold text-emerald-900 dark:text-emerald-100"
                        : "font-medium text-slate-900 dark:text-white"}`}>
                        {title}
                    </span>
                    {channel.last_message && (
                        <span className="text-[10px] text-slate-400 dark:text-slate-500 shrink-0">
                            {formatTime(channel.last_message.created_at)}
                        </span>
                    )}
                </div>
                <div className="flex items-center justify-between gap-2 mt-0.5">
                    {channel.last_message ? (
                        <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                            <span className="font-medium">{channel.last_message.sender?.full_name || "?"}:</span> {channel.last_message.content}
                        </p>
                    ) : (
                        <p className="text-xs text-slate-400 dark:text-slate-500 italic">No messages yet</p>
                    )}
                    {channel.unread_count > 0 && (
                        <span className="bg-emerald-700 text-white text-[10px] font-bold rounded-full px-1.5 py-0.5 min-w-[18px] text-center shrink-0">
                            {channel.unread_count > 99 ? "99+" : channel.unread_count}
                        </span>
                    )}
                </div>
            </div>
        </button>
    )
}
