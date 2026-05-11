"use client"

import { ChatRoom } from "@/components/chat/chat-room"
import { hasPermission } from "@/lib/permissions"
import type { UserProfile } from "@/lib/types"

interface TeamChatViewProps {
    userId: string
    userRole: string
}

// The dashboard <main> wraps every view in p-4 md:p-6 lg:p-8 plus a tall
// pb-[calc(5rem+env(safe-area-inset-bottom))] on mobile to reserve room for
// the bottom nav. For chat we negate the side / top padding so the room
// reaches the edges, but we leave the bottom padding intact so the message
// composer sits *above* the mobile nav (not behind it). The container then
// owns its full height with dvh so iOS browser chrome doesn't push the
// composer off-screen.
export function TeamChatView({ userId, userRole }: TeamChatViewProps) {
    const role = userRole as UserProfile["role"]
    const isAdmin = hasPermission(role, "system:admin")
    const canCreateGroup = hasPermission(role, "chat:create_channel")

    return (
        <div
            className="
                -mx-4 -mt-4 md:-mx-6 md:-mt-6 md:-mb-8 lg:-mx-8 lg:-mt-8
                h-[calc(100dvh-4rem-5rem-env(safe-area-inset-bottom))]
                md:h-[calc(100dvh-4rem)]
                flex overflow-hidden
            "
        >
            <div className="hidden md:flex flex-1 min-w-0">
                <ChatRoom
                    userId={userId}
                    isAdmin={isAdmin}
                    canCreateGroup={canCreateGroup}
                    compact={false}
                />
            </div>
            <div className="md:hidden flex flex-1 min-w-0">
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
