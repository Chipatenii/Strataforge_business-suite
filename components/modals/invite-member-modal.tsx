"use client"

import { useState } from "react"
import useSWR from "swr"
import { UserPlus, Mail, RefreshCw } from "lucide-react"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { toast } from "sonner"

const ROLE_LABELS: Record<string, string> = {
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
  return ROLE_LABELS[r] ?? r.replace(/_/g, " ").replace(/\b\w/g, c => c.toUpperCase())
}

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  onInvited?: () => void
}

export function InviteMemberModal({ open, onOpenChange, onInvited }: Props) {
  const [email, setEmail] = useState("")
  const [role, setRole] = useState("")
  const [submitting, setSubmitting] = useState(false)

  const fetcher = (url: string) => fetch(url).then(r => { if (!r.ok) throw new Error(); return r.json() })
  const { data: rolesData = [], isLoading: isLoadingRoles } = useSWR<string[]>(
    open ? "/api/invitations/roles" : null,
    fetcher,
  )
  const invitableRoles = Array.isArray(rolesData) ? rolesData : []

  const handleClose = (next: boolean) => {
    if (!next) {
      setEmail("")
      setRole("")
    }
    onOpenChange(next)
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const trimmed = email.trim()
    if (!trimmed || !role) return

    setSubmitting(true)
    try {
      const res = await fetch("/api/invitations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: trimmed, role }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast.error(json?.error ?? "Could not send invitation")
        return
      }
      toast.success(`Invitation sent to ${trimmed}`)
      onInvited?.()
      handleClose(false)
    } catch {
      toast.error("Could not contact the server")
    } finally {
      setSubmitting(false)
    }
  }

  const effectiveRole = role || invitableRoles[0] || ""

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 max-w-md">
        <DialogHeader>
          <DialogTitle className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <UserPlus className="w-4 h-4 text-emerald-700" />
            Invite a team member
          </DialogTitle>
          <DialogDescription className="text-slate-500 dark:text-slate-400">
            Send an email invitation. The recipient sets their own password on accept.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <Label htmlFor="invite-email">Email</Label>
            <Input
              id="invite-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="teammate@company.com"
              required
              className="mt-1"
              autoComplete="off"
            />
          </div>

          <div>
            <Label htmlFor="invite-role">Role</Label>
            <select
              id="invite-role"
              value={effectiveRole}
              onChange={(e) => setRole(e.target.value)}
              disabled={isLoadingRoles || invitableRoles.length === 0}
              required
              className="mt-1 w-full px-3 py-2 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-white focus:outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-600/20 disabled:opacity-50"
            >
              {isLoadingRoles && <option value="">Loading roles...</option>}
              {!isLoadingRoles && invitableRoles.length === 0 && <option value="">No roles available</option>}
              {invitableRoles.map((r) => (
                <option key={r} value={r}>{fmtRole(r)}</option>
              ))}
            </select>
          </div>

          <DialogFooter>
            <button
              type="button"
              onClick={() => handleClose(false)}
              disabled={submitting}
              className="inline-flex items-center px-4 py-2 text-sm font-medium rounded-lg text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || !effectiveRole || !email.trim()}
              className="inline-flex items-center gap-2 px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-semibold rounded-lg disabled:opacity-50"
            >
              {submitting ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Mail className="w-4 h-4" />}
              {submitting ? "Sending..." : "Send invite"}
            </button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
