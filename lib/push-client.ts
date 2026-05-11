"use client"

const VAPID_PUBLIC = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY

function urlBase64ToUint8Array(base64String: string): Uint8Array {
    const padding = "=".repeat((4 - (base64String.length % 4)) % 4)
    const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/")
    const raw = atob(base64)
    const out = new Uint8Array(raw.length)
    for (let i = 0; i < raw.length; ++i) out[i] = raw.charCodeAt(i)
    return out
}

export function pushSupported(): boolean {
    if (typeof window === "undefined") return false
    return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window
}

/** True for iOS Safari / iPad Safari (where push only works as installed PWA). */
export function isIOSSafari(): boolean {
    if (typeof navigator === "undefined") return false
    const ua = navigator.userAgent
    const isIOS = /iPad|iPhone|iPod/.test(ua) ||
        (navigator.platform === "MacIntel" && (navigator as any).maxTouchPoints > 1)
    const isSafari = /^((?!chrome|android).)*safari/i.test(ua)
    return isIOS && isSafari
}

/** True when the page is running as an installed PWA (Home Screen / standalone). */
export function isStandalonePWA(): boolean {
    if (typeof window === "undefined") return false
    if (window.matchMedia?.("(display-mode: standalone)").matches) return true
    return (navigator as any).standalone === true
}

export async function getRegistration(): Promise<ServiceWorkerRegistration | null> {
    if (!pushSupported()) return null
    try {
        return await navigator.serviceWorker.ready
    } catch {
        return null
    }
}

export async function getCurrentSubscription(): Promise<PushSubscription | null> {
    const reg = await getRegistration()
    if (!reg) return null
    return await reg.pushManager.getSubscription()
}

export async function subscribeToPush(): Promise<{ ok: boolean; reason?: string }> {
    if (!pushSupported()) return { ok: false, reason: "Push not supported in this browser" }
    if (!VAPID_PUBLIC) return { ok: false, reason: "VAPID public key not configured" }

    const reg = await getRegistration()
    if (!reg) return { ok: false, reason: "Service worker not ready" }

    let permission = Notification.permission
    if (permission === "default") {
        permission = await Notification.requestPermission()
    }
    if (permission !== "granted") {
        return { ok: false, reason: "Notification permission denied" }
    }

    let sub = await reg.pushManager.getSubscription()
    if (!sub) {
        const key = urlBase64ToUint8Array(VAPID_PUBLIC)
        sub = await reg.pushManager.subscribe({
            userVisibleOnly: true,
            // BufferSource: pass the underlying ArrayBuffer slice to satisfy
            // the PushManager type (which expects ArrayBuffer, not the wider
            // SharedArrayBuffer | ArrayBuffer that Uint8Array reports).
            applicationServerKey: key.buffer.slice(
                key.byteOffset,
                key.byteOffset + key.byteLength,
            ) as ArrayBuffer,
        })
    }

    const res = await fetch("/api/push/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(sub.toJSON()),
    })
    if (!res.ok) return { ok: false, reason: "Failed to register subscription with server" }
    return { ok: true }
}

export async function unsubscribeFromPush(): Promise<{ ok: boolean }> {
    const sub = await getCurrentSubscription()
    if (!sub) return { ok: true }
    try {
        await fetch("/api/push/subscribe", {
            method: "DELETE",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ endpoint: sub.endpoint }),
        })
    } catch {
        // continue — still try to unsubscribe locally
    }
    await sub.unsubscribe()
    return { ok: true }
}
