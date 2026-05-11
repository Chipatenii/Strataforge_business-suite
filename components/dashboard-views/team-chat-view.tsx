"use client"

import { ChatRoom } from "@/components/chat/chat-room"
import { hasPermission } from "@/lib/permissions"
import type { UserProfile } from "@/lib/types"

interface TeamChatViewProps {
    userId: string
    userRole: string
}

export function TeamChatView({ userId, userRole }: TeamChatViewProps) {
    const role = userRole as UserProfile["role"]
    const isAdmin = hasPermission(role, "system:admin")
    const canCreateGroup = hasPermission(role, "chat:create_channel")

    return (
        <div className="-m-4 md:-m-6 lg:-m-8 h-[calc(100vh-4rem)] md:h-[calc(100vh-4rem)] flex flex-col">
            <div className="flex-1 min-h-0 hidden md:flex">
                <ChatRoom
                    userId={userId}
                    isAdmin={isAdmin}
                    canCreateGroup={canCreateGroup}
                    compact={false}
                />
            </div>
            <div className="flex-1 min-h-0 md:hidden flex">
                <ChatRoom
                    userId={userId}
                    isAdmin={isAdmin}
                    canCreateGroup={canCreateGroup}
                    compact={true}
                />
            </div>
        </div>
    )
}
