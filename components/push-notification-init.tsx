"use client"

import { useEffect, useState } from "react"
import { Bell, X, Smartphone } from "lucide-react"
import {
    pushSupported,
    isIOSSafari,
    isStandalonePWA,
    getCurrentSubscription,
    subscribeToPush,
} from "@/lib/push-client"

const DISMISS_KEY = "sf_push_prompt_dismissed_at"
const DISMISS_DAYS = 7

function recentlyDismissed(): boolean {
    try {
        const v = localStorage.getItem(DISMISS_KEY)
        if (!v) return false
        const ts = parseInt(v, 10)
        if (!Number.isFinite(ts)) return false
        return Date.now() - ts < DISMISS_DAYS * 24 * 60 * 60 * 1000
    } catch {
        return false
    }
}

function markDismissed() {
    try { localStorage.setItem(DISMISS_KEY, String(Date.now())) } catch {}
}

export function PushNotificationInit() {
    const [show, setShow] = useState<null | "prompt" | "ios">(null)

    useEffect(() => {
        let cancelled = false
        const supported = pushSupported()

        // 1. Register the service worker (whether or not push is supported).
        if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
            navigator.serviceWorker.register("/sw.js").catch((err) => {
                console.warn("[push] SW registration failed:", err)
            })
        }

        if (!supported) return

        ;(async () => {
            // iOS Safari needs the app installed to Home Screen before push works.
            if (isIOSSafari() && !isStandalonePWA()) {
                if (!recentlyDismissed() && !cancelled) setShow("ios")
                return
            }

            // If the user has already granted permission and we have a sub, do nothing.
            const sub = await getCurrentSubscription()
            if (Notification.permission === "granted" && sub) {
                // Re-sync with server in case the row was lost (idempotent).
                try {
                    await fetch("/api/push/subscribe", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify(sub.toJSON()),
                    })
                } catch {}
                return
            }

            // If the user denied previously, don't keep nagging — they can re-enable in settings.
            if (Notification.permission === "denied") return
            if (recentlyDismissed()) return
            if (!cancelled) setShow("prompt")
        })()

        return () => { cancelled = true }
    }, [])

    if (!show) return null

    const onEnable = async () => {
        const res = await subscribeToPush()
        if (!res.ok) {
            console.warn("[push] subscribe failed:", res.reason)
        }
        markDismissed()
        setShow(null)
    }

    const onDismiss = () => {
        markDismissed()
        setShow(null)
    }

    const isIOSHint = show === "ios"

    return (
        <div className="fixed bottom-4 left-4 right-4 sm:left-auto sm:right-4 sm:max-w-sm z-[80]">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-lg p-4">
                <div className="flex items-start gap-3">
                    <div className="flex-shrink-0 w-9 h-9 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 flex items-center justify-center">
                        {isIOSHint
                            ? <Smartphone className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                            : <Bell className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />}
                    </div>
                    <div className="flex-1 min-w-0">
                        <p className="text-sm font-semibold text-slate-900 dark:text-white">
                            {isIOSHint ? "Install the app for notifications" : "Turn on notifications"}
                        </p>
                        <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                            {isIOSHint
                                ? "On iPhone/iPad, tap the Share button in Safari and choose \"Add to Home Screen\". Notifications work after that."
                                : "Get pop-up alerts for new messages, task assignments, and due-date reminders."}
                        </p>
                        <div className="flex items-center gap-2 mt-3">
                            {!isIOSHint && (
                                <button
                                    onClick={onEnable}
                                    className="px-3 py-1.5 text-xs font-semibold rounded-md bg-emerald-700 hover:bg-emerald-800 text-white"
                                >
                                    Enable
                                </button>
                            )}
                            <button
                                onClick={onDismiss}
                                className="px-3 py-1.5 text-xs font-medium rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                            >
                                {isIOSHint ? "Got it" : "Not now"}
                            </button>
                        </div>
                    </div>
                    <button onClick={onDismiss} className="p-1 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md">
                        <X className="w-3.5 h-3.5 text-slate-500" />
                    </button>
                </div>
            </div>
        </div>
    )
}
