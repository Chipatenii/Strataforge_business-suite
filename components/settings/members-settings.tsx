"use client"

import { useRouter } from "next/navigation"
import { useState } from "react"
import { Mail, Shield, X, RefreshCw, UserPlus, Clock } from "lucide-react"

interface Member {
  user_id: string
  role: string
  created_at: string
  full_name: string
  email: string
}

interface Invitation {
  id: string
  email: string
  role: string
  expires_at: string
  created_at: string
}

interface Props {
  organizationName: string
  callerRole: string
  members: Member[]
  invitations: Invitation[]
  invitableRoles: string[]
}

const ROLE_LABELS: Record<string, string> = {
  owner: "Owner",
  admin: "Admin",
  book_keeper: "Bookkeeper",
  virtual_assistant: "Virtual Assistant",
  developer: "Developer",
  social_media_manager: "Social Media Manager",
  graphic_designer: "Graphic Designer",
  marketing: "Marketing",
  sales: "Sales",
  team_member: "Team Member",
}

function fmtRole(r: string) {
  return ROLE_LABELS[r] ?? r
}

export function MembersSettings({
  organizationName,
  callerRole,
  members,
  invitations,
  invitableRoles,
}: Props) {
  const router = useRouter()
  const [email, setEmail] = useState("")
  const [role, setRole] = useState(invitableRoles[0] ?? "")
  const [submitting, setSubmitting] = useState(false)
  const [feedback, setFeedback] = useState<{ kind: "ok" | "err"; msg: string } | null>(null)

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault()
    setFeedback(null)
    if (!email.trim() || !role) return
    setSubmitting(true)
    try {
      const res = await fetch("/api/invitations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim(), role }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        setFeedback({ kind: "err", msg: json?.error ?? "Could not send invitation" })
        return
      }
      setFeedback({ kind: "ok", msg: `Invitation sent to ${email.trim()}` })
      setEmail("")
      router.refresh()
    } catch {
      setFeedback({ kind: "err", msg: "Could not contact the server" })
    } finally {
      setSubmitting(false)
    }
  }

  const handleRevoke = async (id: string) => {
    if (!confirm("Revoke this invitation? The link will stop working.")) return
    try {
      const res = await fetch(`/api/invitations/${id}`, { method: "DELETE" })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        alert(json?.error ?? "Could not revoke invitation")
        return
      }
      router.refresh()
    } catch {
      alert("Could not contact the server")
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950">
      <div className="max-w-4xl mx-auto p-4 sm:p-10 space-y-8">
        <header>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white tracking-tight">Members</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Invite team members to <span className="font-medium text-slate-700 dark:text-slate-200">{organizationName}</span>.
            You're signed in as <span className="font-medium text-slate-700 dark:text-slate-200">{fmtRole(callerRole)}</span>.
          </p>
        </header>

        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
          <div className="flex items-center gap-2 mb-4">
            <UserPlus className="w-5 h-5 text-emerald-700 dark:text-emerald-400" />
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">Invite a team member</h2>
          </div>

          <form onSubmit={handleSend} className="grid sm:grid-cols-[1fr_220px_auto] gap-3">
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              placeholder="teammate@company.com"
              className="px-4 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-600/20"
            />
            <select
              value={role}
              onChange={(e) => setRole(e.target.value)}
              className="px-4 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-600/20"
            >
              {invitableRoles.map((r) => (
                <option key={r} value={r}>{fmtRole(r)}</option>
              ))}
            </select>
            <button
              type="submit"
              disabled={submitting || !role}
              className="px-5 py-2.5 rounded-lg bg-emerald-700 text-white font-semibold hover:bg-emerald-800 active:bg-emerald-900 disabled:opacity-50 inline-flex items-center justify-center gap-2"
            >
              {submitting ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Mail className="w-4 h-4" />}
              Send invite
            </button>
          </form>

          {feedback && (
            <p
              className={`text-sm mt-3 ${
                feedback.kind === "ok" ? "text-emerald-700 dark:text-emerald-400" : "text-rose-700 dark:text-rose-400"
              }`}
            >
              {feedback.msg}
            </p>
          )}
        </section>

        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <div className="p-6 pb-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Clock className="w-5 h-5 text-slate-500 dark:text-slate-400" />
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">Pending invitations</h2>
            </div>
            <span className="text-xs text-slate-500 dark:text-slate-400">{invitations.length}</span>
          </div>
          {invitations.length === 0 ? (
            <p className="px-6 pb-6 text-sm text-slate-500 dark:text-slate-400">No pending invitations.</p>
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-slate-800">
              {invitations.map((inv) => (
                <li key={inv.id} className="px-6 py-3 flex items-center justify-between">
                  <div>
                    <p className="text-sm font-medium text-slate-900 dark:text-white">{inv.email}</p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {fmtRole(inv.role)} · expires {new Date(inv.expires_at).toLocaleDateString()}
                    </p>
                  </div>
                  <button
                    onClick={() => handleRevoke(inv.id)}
                    className="inline-flex items-center gap-1 text-sm text-slate-500 dark:text-slate-400 hover:text-rose-700 dark:hover:text-rose-400"
                    title="Revoke invitation"
                  >
                    <X className="w-4 h-4" />
                    Revoke
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <div className="p-6 pb-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Shield className="w-5 h-5 text-slate-500 dark:text-slate-400" />
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">Members</h2>
            </div>
            <span className="text-xs text-slate-500 dark:text-slate-400">{members.length}</span>
          </div>
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {members.map((m) => (
              <li key={m.user_id} className="px-6 py-3 flex items-center justify-between">
                <div>
                  <p className="text-sm font-medium text-slate-900 dark:text-white">{m.full_name || m.email}</p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">{m.email}</p>
                </div>
                <span className="text-xs px-2 py-1 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-medium">
                  {fmtRole(m.role)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  )
}
