"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import type { ChatProfileLite } from "./types"

interface MentionTextareaProps {
    value: string
    onChange: (v: string) => void
    onSubmit?: () => void
    members: ChatProfileLite[]
    placeholder?: string
    autoFocus?: boolean
    rows?: number
    disabled?: boolean
}

function mentionToken(name: string | null) {
    if (!name) return ""
    return name.trim().toLowerCase().replace(/\s+/g, ".").replace(/[^\w.-]/g, "")
}

export function MentionTextarea({
    value, onChange, onSubmit, members, placeholder, autoFocus, rows = 1, disabled,
}: MentionTextareaProps) {
    const ref = useRef<HTMLTextAreaElement>(null)
    const [open, setOpen] = useState(false)
    const [query, setQuery] = useState("")
    const [start, setStart] = useState<number | null>(null)
    const [highlight, setHighlight] = useState(0)

    const filtered = useMemo(() => {
        if (!open) return []
        const q = query.toLowerCase()
        const list = members.filter(m => {
            const n = (m.full_name || "").toLowerCase()
            const t = mentionToken(m.full_name)
            return n.includes(q) || t.startsWith(q)
        })
        return list.slice(0, 6)
    }, [members, query, open])

    useEffect(() => { setHighlight(0) }, [query, open])

    const detectMention = (text: string, caret: number) => {
        const before = text.slice(0, caret)
        const m = before.match(/(?:^|\s)@([\w.-]*)$/)
        if (!m) {
            setOpen(false)
            setStart(null)
            return
        }
        setOpen(true)
        setQuery(m[1])
        setStart(caret - m[1].length - 1) // index of '@'
    }

    const insertMention = (member: ChatProfileLite) => {
        if (!ref.current || start === null) return
        const caret = ref.current.selectionStart || 0
        const before = value.slice(0, start)
        const after = value.slice(caret)
        const token = "@" + (mentionToken(member.full_name) || "user") + " "
        const next = before + token + after
        onChange(next)
        setOpen(false)
        setStart(null)
        requestAnimationFrame(() => {
            const pos = before.length + token.length
            ref.current?.setSelectionRange(pos, pos)
            ref.current?.focus()
        })
    }

    const onKey = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
        if (open && filtered.length > 0) {
            if (e.key === "ArrowDown") { e.preventDefault(); setHighlight(h => (h + 1) % filtered.length); return }
            if (e.key === "ArrowUp") { e.preventDefault(); setHighlight(h => (h - 1 + filtered.length) % filtered.length); return }
            if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); insertMention(filtered[highlight]); return }
            if (e.key === "Escape") { e.preventDefault(); setOpen(false); return }
        }
        if (e.key === "Enter" && !e.shiftKey && onSubmit) {
            e.preventDefault()
            onSubmit()
        }
    }

    const computedRows = Math.min(6, Math.max(rows, value.split("\n").length))

    return (
        <div className="relative w-full">
            <textarea
                ref={ref}
                value={value}
                onChange={e => {
                    onChange(e.target.value)
                    detectMention(e.target.value, e.target.selectionStart || 0)
                }}
                onKeyDown={onKey}
                onClick={() => detectMention(value, ref.current?.selectionStart || 0)}
                placeholder={placeholder}
                autoFocus={autoFocus}
                disabled={disabled}
                rows={computedRows}
                className="w-full px-3 py-2 rounded-lg bg-slate-100 dark:bg-slate-800 border border-transparent text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 text-slate-900 dark:text-white resize-none"
            />
            {open && filtered.length > 0 && (
                <div className="absolute z-50 bottom-full mb-1 left-0 w-64 max-h-64 overflow-y-auto bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg shadow-lg py-1">
                    {filtered.map((m, i) => (
                        <button
                            key={m.id}
                            type="button"
                            onMouseDown={(e) => { e.preventDefault(); insertMention(m) }}
                            className={`w-full text-left px-3 py-1.5 text-sm flex items-center gap-2 ${i === highlight ? "bg-emerald-50 dark:bg-emerald-900/30" : "hover:bg-slate-50 dark:hover:bg-slate-800"}`}
                        >
                            <div className="w-6 h-6 rounded-full bg-slate-300 dark:bg-slate-700 text-white text-xs font-bold flex items-center justify-center shrink-0">
                                {(m.full_name || "?")[0]?.toUpperCase()}
                            </div>
                            <div className="flex-1 min-w-0">
                                <p className="font-medium text-slate-900 dark:text-white truncate">{m.full_name || "Unnamed"}</p>
                                <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">@{mentionToken(m.full_name)}</p>
                            </div>
                        </button>
                    ))}
                </div>
            )}
        </div>
    )
}
