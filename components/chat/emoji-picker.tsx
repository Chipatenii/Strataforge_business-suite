"use client"

import { useEffect, useRef, useState } from "react"

const QUICK_EMOJIS = ["👍", "❤️", "😂", "🎉", "👀", "🙏", "🔥", "✅"]
const MORE_EMOJIS = [
    "😀", "😃", "😄", "😁", "😆", "😅", "🤣", "😂", "🙂", "🙃",
    "😉", "😊", "😇", "🥰", "😍", "🤩", "😘", "😗", "😚", "😋",
    "😜", "🤪", "🤨", "🧐", "🤓", "😎", "🥸", "🤔", "🤗", "🤭",
    "🤫", "😶", "😐", "😑", "😏", "😒", "🙄", "😬", "🤥", "😴",
    "👍", "👎", "👌", "✌️", "🤞", "🤟", "🤘", "👋", "🤝", "🙌",
    "👏", "🙏", "💪", "🫶", "❤️", "🧡", "💛", "💚", "💙", "💜",
    "🔥", "✨", "🎉", "🎊", "💯", "💢", "💥", "💫", "🌟", "⭐",
    "✅", "❌", "⚠️", "❓", "❗", "💡", "📌", "📍", "💬", "🗯️",
]

interface EmojiPickerProps {
    onPick: (emoji: string) => void
    onClose: () => void
    align?: "left" | "right"
}

export function EmojiPicker({ onPick, onClose, align = "right" }: EmojiPickerProps) {
    const [showAll, setShowAll] = useState(false)
    const ref = useRef<HTMLDivElement>(null)

    useEffect(() => {
        const handler = (e: MouseEvent) => {
            if (ref.current && !ref.current.contains(e.target as Node)) onClose()
        }
        document.addEventListener("mousedown", handler)
        return () => document.removeEventListener("mousedown", handler)
    }, [onClose])

    return (
        <div
            ref={ref}
            className={`absolute z-50 bottom-full mb-1 ${align === "right" ? "right-0" : "left-0"} bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg shadow-lg p-1.5`}
        >
            <div className="flex items-center gap-0.5">
                {QUICK_EMOJIS.map(e => (
                    <button
                        key={e}
                        type="button"
                        onClick={() => { onPick(e); onClose() }}
                        className="w-8 h-8 flex items-center justify-center text-lg hover:bg-slate-100 dark:hover:bg-slate-800 rounded transition-colors"
                    >
                        {e}
                    </button>
                ))}
                <button
                    type="button"
                    onClick={() => setShowAll(v => !v)}
                    className="w-8 h-8 flex items-center justify-center text-xs font-semibold text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 rounded transition-colors"
                    title="More"
                >
                    +
                </button>
            </div>
            {showAll && (
                <div className="grid grid-cols-10 gap-0.5 mt-1.5 max-h-48 overflow-y-auto pt-1.5 border-t border-slate-100 dark:border-slate-800">
                    {MORE_EMOJIS.map((e, i) => (
                        <button
                            key={`${e}-${i}`}
                            type="button"
                            onClick={() => { onPick(e); onClose() }}
                            className="w-8 h-8 flex items-center justify-center text-lg hover:bg-slate-100 dark:hover:bg-slate-800 rounded transition-colors"
                        >
                            {e}
                        </button>
                    ))}
                </div>
            )}
        </div>
    )
}
