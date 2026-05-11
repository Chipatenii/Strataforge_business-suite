"use client"

import { File, FileText, Download } from "lucide-react"
import type { ChatAttachment } from "./types"

interface AttachmentPreviewProps {
    attachment: ChatAttachment
}

function isImage(mime: string | null) {
    return !!mime && mime.startsWith("image/")
}

function formatSize(bytes: number | null) {
    if (!bytes) return ""
    if (bytes < 1024) return `${bytes} B`
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function AttachmentPreview({ attachment }: AttachmentPreviewProps) {
    if (isImage(attachment.mime_type)) {
        return (
            <a
                href={attachment.file_url}
                target="_blank"
                rel="noreferrer"
                className="block mt-1.5 max-w-xs overflow-hidden rounded-lg border border-slate-200 dark:border-slate-700"
            >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                    src={attachment.file_url}
                    alt={attachment.file_name}
                    className="block w-full max-h-72 object-cover"
                />
            </a>
        )
    }
    const Icon = attachment.mime_type?.includes("pdf") || attachment.mime_type?.includes("text") ? FileText : File
    return (
        <a
            href={attachment.file_url}
            target="_blank"
            rel="noreferrer"
            className="mt-1.5 inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm hover:bg-slate-100 dark:hover:bg-slate-700/70 max-w-full"
        >
            <Icon className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" />
            <span className="font-medium text-slate-900 dark:text-white truncate">{attachment.file_name}</span>
            {attachment.size_bytes && (
                <span className="text-xs text-slate-500 dark:text-slate-400 shrink-0">{formatSize(attachment.size_bytes)}</span>
            )}
            <Download className="w-3.5 h-3.5 text-slate-400 shrink-0" />
        </a>
    )
}

