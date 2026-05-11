"use client"

import { useState } from "react"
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

// Supabase Storage honours `?download=<filename>` on signed URLs by setting
// Content-Disposition: attachment, which forces the browser to download
// instead of opening the file inline.
function asDownloadUrl(url: string, filename: string): string {
    try {
        const u = new URL(url)
        u.searchParams.set("download", filename || "")
        return u.toString()
    } catch {
        return url
    }
}

// Fetches the signed URL as a blob and triggers a browser download. This is
// the most reliable cross-origin / iOS-friendly approach.
async function downloadBlob(url: string, filename: string) {
    const res = await fetch(url, { credentials: "omit" })
    if (!res.ok) throw new Error("fetch failed")
    const blob = await res.blob()
    const objectUrl = URL.createObjectURL(blob)
    const a = document.createElement("a")
    a.href = objectUrl
    a.download = filename || "download"
    a.rel = "noopener"
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    // Revoke after the click handler has fired; small delay for Safari.
    setTimeout(() => URL.revokeObjectURL(objectUrl), 1000)
}

export function AttachmentPreview({ attachment }: AttachmentPreviewProps) {
    const [downloading, setDownloading] = useState(false)

    const handleDownload = async (e: React.MouseEvent) => {
        e.preventDefault()
        e.stopPropagation()
        if (downloading) return
        setDownloading(true)
        try {
            const downloadUrl = asDownloadUrl(attachment.file_url, attachment.file_name)
            await downloadBlob(downloadUrl, attachment.file_name)
        } catch {
            // Last-resort fallback: open the download URL — the browser will
            // honour Content-Disposition: attachment from Supabase Storage.
            const fallbackUrl = asDownloadUrl(attachment.file_url, attachment.file_name)
            window.open(fallbackUrl, "_blank", "noopener")
        } finally {
            setDownloading(false)
        }
    }

    if (isImage(attachment.mime_type)) {
        return (
            <div className="relative mt-1.5 inline-block max-w-xs group/att">
                <a
                    href={attachment.file_url}
                    target="_blank"
                    rel="noreferrer"
                    className="block overflow-hidden rounded-lg border border-slate-200 dark:border-slate-700"
                >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                        src={attachment.file_url}
                        alt={attachment.file_name}
                        className="block w-full max-h-72 object-cover"
                    />
                </a>
                <button
                    type="button"
                    onClick={handleDownload}
                    disabled={downloading}
                    title={`Download ${attachment.file_name}`}
                    aria-label={`Download ${attachment.file_name}`}
                    className="absolute top-1.5 right-1.5 inline-flex items-center justify-center w-8 h-8 rounded-full bg-black/55 hover:bg-black/75 text-white opacity-90 md:opacity-0 md:group-hover/att:opacity-100 transition-opacity disabled:opacity-50"
                >
                    {downloading
                        ? <div className="animate-spin rounded-full h-3.5 w-3.5 border-2 border-white border-t-transparent" />
                        : <Download className="w-4 h-4" />}
                </button>
            </div>
        )
    }

    const Icon = attachment.mime_type?.includes("pdf") || attachment.mime_type?.includes("text") ? FileText : File

    return (
        <button
            type="button"
            onClick={handleDownload}
            disabled={downloading}
            className="mt-1.5 inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm hover:bg-slate-100 dark:hover:bg-slate-700/70 max-w-full disabled:opacity-60"
            title={`Download ${attachment.file_name}`}
        >
            <Icon className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" />
            <span className="font-medium text-slate-900 dark:text-white truncate">{attachment.file_name}</span>
            {attachment.size_bytes && (
                <span className="text-xs text-slate-500 dark:text-slate-400 shrink-0">{formatSize(attachment.size_bytes)}</span>
            )}
            {downloading
                ? <div className="animate-spin rounded-full h-3.5 w-3.5 border-2 border-emerald-600 border-t-transparent shrink-0" />
                : <Download className="w-3.5 h-3.5 text-slate-400 shrink-0" />}
        </button>
    )
}
