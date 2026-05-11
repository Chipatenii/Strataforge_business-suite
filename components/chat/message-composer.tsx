"use client"

import { useRef, useState } from "react"
import { Send, Paperclip, X, CornerUpLeft, FileImage, File } from "lucide-react"
import { toast } from "sonner"
import { MentionTextarea } from "./mention-textarea"
import type { ChatMessage, ChatProfileLite } from "./types"
import type { SendAttachment } from "./use-chat"

interface PendingAttachment {
    id: string
    path: string
    file_name: string
    mime_type: string | null
    size_bytes: number
    file_url: string
}

interface MessageComposerProps {
    channelId: string
    channelLabel: string
    members: ChatProfileLite[]
    sending: boolean
    replyingTo: ChatMessage | null
    onCancelReply: () => void
    onSend: (input: { content: string; replyTo?: string | null; attachments?: SendAttachment[] }) => Promise<boolean>
    canPost: boolean
    canPostReason?: string
}

export function MessageComposer({
    channelId, channelLabel, members, sending, replyingTo, onCancelReply, onSend, canPost, canPostReason,
}: MessageComposerProps) {
    const [text, setText] = useState("")
    const [pending, setPending] = useState<PendingAttachment[]>([])
    const [uploading, setUploading] = useState(false)
    const fileRef = useRef<HTMLInputElement>(null)

    const handleSend = async () => {
        if (!canPost) return
        if (!text.trim() && pending.length === 0) return
        const ok = await onSend({
            content: text,
            replyTo: replyingTo?.id || null,
            attachments: pending.map(p => ({
                path: p.path,
                file_url: p.file_url,
                file_name: p.file_name,
                mime_type: p.mime_type,
                size_bytes: p.size_bytes,
            })),
        })
        if (ok) {
            setText("")
            setPending([])
            onCancelReply()
        } else {
            toast.error("Failed to send")
        }
    }

    const handleFiles = async (files: FileList | null) => {
        if (!files || files.length === 0) return
        setUploading(true)
        try {
            for (const file of Array.from(files)) {
                if (file.size > 25 * 1024 * 1024) {
                    toast.error(`${file.name} is too large (max 25 MB)`)
                    continue
                }
                const initRes = await fetch("/api/chat/attachments", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        channel_id: channelId,
                        file_name: file.name,
                        mime_type: file.type || null,
                        size_bytes: file.size,
                    }),
                })
                if (!initRes.ok) {
                    toast.error(`Could not prepare ${file.name}`)
                    continue
                }
                const init = await initRes.json() as { upload_url: string; token?: string; path: string; attachment_id: string; file_url: string }
                const upRes = await fetch(init.upload_url, {
                    method: "PUT",
                    headers: {
                        "Content-Type": file.type || "application/octet-stream",
                    },
                    body: file,
                })
                if (!upRes.ok) {
                    toast.error(`Upload failed for ${file.name}`)
                    continue
                }
                setPending(prev => [...prev, {
                    id: init.attachment_id,
                    path: init.path,
                    file_name: file.name,
                    mime_type: file.type || null,
                    size_bytes: file.size,
                    file_url: init.file_url,
                }])
            }
        } finally {
            setUploading(false)
            if (fileRef.current) fileRef.current.value = ""
        }
    }

    return (
        <div className="border-t border-slate-200 dark:border-slate-800 px-3 py-2.5 bg-white dark:bg-slate-950">
            {!canPost && (
                <div className="mb-1.5 text-[11px] text-slate-500 dark:text-slate-400 italic">
                    {canPostReason || "You cannot post in this channel."}
                </div>
            )}

            {replyingTo && (
                <div className="flex items-start gap-2 mb-2 p-2 rounded-md bg-slate-50 dark:bg-slate-800/40 border-l-2 border-emerald-500">
                    <CornerUpLeft className="w-3.5 h-3.5 mt-0.5 text-emerald-700 dark:text-emerald-400 shrink-0" />
                    <div className="flex-1 min-w-0">
                        <p className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                            Replying to {replyingTo.sender?.full_name || "Unknown"}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                            {replyingTo.deleted_at ? "Message deleted" : replyingTo.content}
                        </p>
                    </div>
                    <button onClick={onCancelReply} className="p-1 hover:bg-slate-200 dark:hover:bg-slate-700 rounded">
                        <X className="w-3.5 h-3.5 text-slate-500" />
                    </button>
                </div>
            )}

            {pending.length > 0 && (
                <div className="flex flex-wrap gap-1.5 mb-2">
                    {pending.map(p => (
                        <span key={p.id} className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md text-xs bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                            {p.mime_type?.startsWith("image/") ? <FileImage className="w-3 h-3" /> : <File className="w-3 h-3" />}
                            <span className="max-w-[160px] truncate">{p.file_name}</span>
                            <button onClick={() => setPending(prev => prev.filter(x => x.id !== p.id))} className="hover:bg-black/10 dark:hover:bg-white/10 rounded p-0.5">
                                <X className="w-3 h-3" />
                            </button>
                        </span>
                    ))}
                </div>
            )}

            <div className="flex items-end gap-2">
                <button
                    type="button"
                    onClick={() => fileRef.current?.click()}
                    disabled={!canPost || uploading}
                    className="p-2 rounded-lg text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40"
                    title="Attach"
                >
                    <Paperclip className="w-4 h-4" />
                </button>
                <input
                    ref={fileRef}
                    type="file"
                    multiple
                    className="hidden"
                    onChange={(e) => handleFiles(e.target.files)}
                />
                <div className="flex-1">
                    <MentionTextarea
                        value={text}
                        onChange={setText}
                        onSubmit={handleSend}
                        members={members}
                        placeholder={canPost ? `Message ${channelLabel}` : "Posting disabled"}
                        disabled={!canPost}
                    />
                </div>
                <button
                    onClick={handleSend}
                    disabled={!canPost || sending || uploading || (!text.trim() && pending.length === 0)}
                    className="p-2 rounded-lg bg-emerald-700 text-white hover:bg-emerald-800 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                    title="Send"
                >
                    {sending || uploading
                        ? <div className="animate-spin rounded-full h-4 w-4 border-2 border-white border-t-transparent" />
                        : <Send className="w-4 h-4" />}
                </button>
            </div>
        </div>
    )
}
