export interface ChatProfileLite {
    id: string
    full_name: string | null
    avatar_url: string | null
    role: string | null
    email?: string | null
}

export interface ChatChannelMember {
    user_id: string
    user: ChatProfileLite | null
}

export interface ChatChannel {
    id: string
    name: string
    description: string | null
    is_dm: boolean
    is_announcement: boolean
    is_open: boolean
    created_by: string | null
    created_at: string
    members?: ChatChannelMember[]
    last_message?: {
        content: string
        created_at: string
        sender: { full_name: string | null } | null
    } | null
    unread_count: number
}

export interface ChatReaction {
    id: string
    message_id: string
    user_id: string
    emoji: string
    created_at: string
}

export interface ChatAttachment {
    id: string
    message_id: string
    file_url: string
    file_name: string
    mime_type: string | null
    size_bytes: number | null
    created_at: string
}

export interface ChatMessage {
    id: string
    channel_id: string
    sender_id: string
    content: string
    reply_to: string | null
    created_at: string
    edited_at: string | null
    deleted_at: string | null
    sender?: ChatProfileLite | null
    reactions?: ChatReaction[]
    attachments?: ChatAttachment[]
}
