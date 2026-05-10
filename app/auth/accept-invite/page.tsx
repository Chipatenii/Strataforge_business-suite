"use client"

import type React from "react"
import { APP_NAME } from "@/lib/config"
import { useRouter, useSearchParams } from "next/navigation"
import { useEffect, useState, Suspense } from "react"
import { CheckCircle2, AlertTriangle } from "lucide-react"

interface InvitationPreview {
  email: string
  role: string
  organization_name: string
  expires_at: string
}

const ROLE_LABELS: Record<string, string> = {
  admin: "Admin",
  book_keeper: "Bookkeeper",
  virtual_assistant: "Virtual Assistant",
  developer: "Developer",
  social_media_manager: "Social Media Manager",
  graphic_designer: "Graphic Designer",
  marketing: "Marketing",
  sales: "Sales",
}

function AcceptInviteContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const token = searchParams.get("token") ?? ""

  const [preview, setPreview] = useState<InvitationPreview | null>(null)
  const [previewError, setPreviewError] = useState<string | null>(null)
  const [previewLoading, setPreviewLoading] = useState(true)

  const [fullName, setFullName] = useState("")
  const [password, setPassword] = useState("")
  const [confirmPassword, setConfirmPassword] = useState("")
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    let cancelled = false
    async function load() {
      if (!token) {
        setPreviewError("Missing invitation token")
        setPreviewLoading(false)
        return
      }
      try {
        const res = await fetch(`/api/invitations/accept?token=${encodeURIComponent(token)}`)
        const json = await res.json().catch(() => ({}))
        if (cancelled) return
        if (!res.ok) {
          setPreviewError(json?.error ?? "Invitation could not be loaded")
        } else {
          setPreview(json as InvitationPreview)
        }
      } catch {
        if (!cancelled) setPreviewError("Could not contact the server")
      } finally {
        if (!cancelled) setPreviewLoading(false)
      }
    }
    load()
    return () => { cancelled = true }
  }, [token])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setSubmitError(null)
    if (password !== confirmPassword) {
      setSubmitError("Passwords do not match")
      return
    }
    if (password.length < 8) {
      setSubmitError("Password must be at least 8 characters")
      return
    }
    if (!fullName.trim()) {
      setSubmitError("Full name is required")
      return
    }
    setSubmitting(true)
    try {
      const res = await fetch("/api/invitations/accept", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, full_name: fullName.trim(), password }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        setSubmitError(json?.error ?? "Could not accept invitation")
        return
      }
      router.push("/auth/login?invited=1")
    } catch {
      setSubmitError("Could not contact the server")
    } finally {
      setSubmitting(false)
    }
  }

  const inputClass =
    "w-full px-4 py-3 rounded-lg border border-slate-300 bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-600/20 transition-colors min-h-[48px]"

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
      <div className="w-full max-w-md">
        <div className="rounded-xl border border-slate-200 bg-white p-8">
          <div className="flex items-center gap-3 mb-6">
            <div className="w-10 h-10 rounded-lg bg-emerald-700 text-white flex items-center justify-center font-bold text-xl">S</div>
            <span className="text-lg font-semibold text-slate-900">{APP_NAME}</span>
          </div>

          {previewLoading && (
            <p className="text-sm text-slate-500">Verifying your invitation…</p>
          )}

          {!previewLoading && previewError && (
            <div className="space-y-4">
              <div className="p-4 rounded-lg bg-rose-50 border border-rose-200 flex items-start gap-3">
                <AlertTriangle className="w-5 h-5 shrink-0 text-rose-700 mt-0.5" />
                <div>
                  <p className="font-semibold text-rose-900">Invitation problem</p>
                  <p className="text-sm text-rose-700 mt-0.5">{previewError}</p>
                </div>
              </div>
              <a
                href="/auth/login"
                className="inline-flex items-center justify-center px-4 py-2.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-semibold"
              >
                Back to sign in
              </a>
            </div>
          )}

          {!previewLoading && preview && (
            <>
              <h1 className="text-2xl font-bold text-slate-900 tracking-tight">Accept your invitation</h1>
              <p className="text-slate-500 mt-1">
                Join <span className="font-semibold text-slate-900">{preview.organization_name}</span> on {APP_NAME}.
              </p>

              <div className="mt-5 p-4 rounded-lg bg-slate-50 border border-slate-200 space-y-2">
                <div className="flex items-center justify-between text-sm">
                  <span className="text-slate-500">Email</span>
                  <span className="font-medium text-slate-900">{preview.email}</span>
                </div>
                <div className="flex items-center justify-between text-sm">
                  <span className="text-slate-500">Role</span>
                  <span className="font-medium text-slate-900">{ROLE_LABELS[preview.role] ?? preview.role}</span>
                </div>
                <p className="text-xs text-slate-400 pt-1">
                  Expires {new Date(preview.expires_at).toLocaleString()}
                </p>
              </div>

              <form onSubmit={handleSubmit} className="space-y-4 mt-6">
                <div>
                  <label htmlFor="fullName" className="block text-sm font-medium text-slate-700 mb-1.5">
                    Full name
                  </label>
                  <input
                    id="fullName"
                    type="text"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    required
                    className={inputClass}
                    autoComplete="name"
                  />
                </div>

                <div>
                  <label htmlFor="password" className="block text-sm font-medium text-slate-700 mb-1.5">
                    Set password
                  </label>
                  <input
                    id="password"
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    minLength={8}
                    className={inputClass}
                    autoComplete="new-password"
                  />
                </div>

                <div>
                  <label htmlFor="confirmPassword" className="block text-sm font-medium text-slate-700 mb-1.5">
                    Confirm password
                  </label>
                  <input
                    id="confirmPassword"
                    type="password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    required
                    minLength={8}
                    className={inputClass}
                    autoComplete="new-password"
                  />
                </div>

                {submitError && (
                  <div className="p-3 rounded-lg bg-rose-50 border border-rose-200">
                    <p className="text-sm text-rose-700">{submitError}</p>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full py-3 rounded-lg bg-emerald-700 text-white font-semibold hover:bg-emerald-800 active:bg-emerald-900 transition-colors min-h-[48px] flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  {submitting ? (
                    <>
                      <div className="animate-spin rounded-full h-4 w-4 border-2 border-white border-t-transparent" />
                      Creating account…
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="w-4 h-4" />
                      Accept and continue
                    </>
                  )}
                </button>
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

export default function AcceptInvitePage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
          <div className="w-full max-w-md">
            <div className="rounded-xl border border-slate-200 bg-white p-8">
              <div className="flex items-center gap-3 mb-6">
                <div className="w-10 h-10 rounded-lg bg-emerald-700 text-white flex items-center justify-center font-bold text-xl">S</div>
                <span className="text-lg font-semibold text-slate-900">{APP_NAME}</span>
              </div>
              <p className="text-sm text-slate-500">Verifying your invitation…</p>
            </div>
          </div>
        </div>
      }
    >
      <AcceptInviteContent />
    </Suspense>
  )
}
