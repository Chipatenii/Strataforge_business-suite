import { APP_NAME } from "@/lib/config"
import { createClient } from "@/lib/supabase/server"
import Link from "next/link"
import { redirect } from "next/navigation"
import { ProjectDetailView } from "@/components/projects/project-detail-view"
import { hasPermission } from "@/lib/permissions"
import type { UserProfile } from "@/lib/types"

export default async function ProjectPage({ params }: { params: Promise<{ id: string }> }) {
    const supabase = await createClient()
    const { id } = await params

    const {
        data: { user },
    } = await supabase.auth.getUser()

    if (!user) {
        redirect("/auth/login")
    }

    const { data: profile } = await supabase.from("profiles").select("role").eq("id", user.id).single()

    const isPrivilegedRole = hasPermission(profile?.role as UserProfile["role"] | undefined, "projects:read")

    if (!isPrivilegedRole) {
        const { data: projectMember } = await supabase
            .from("project_members")
            .select("id")
            .eq("project_id", id)
            .eq("user_id", user.id)
            .single()

        if (!projectMember) {
            redirect("/dashboard")
        }
    }

    return (
        <div className="min-h-screen bg-slate-50 dark:bg-slate-950">
            <header className="bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800">
                <div className="max-w-7xl mx-auto px-4 md:px-6 py-4 flex items-center justify-between">
                    <h1 className="text-sm font-bold text-slate-900 dark:text-white tracking-tight">{APP_NAME}</h1>
                    <div className="flex items-center gap-3 text-sm">
                        <Link href="/dashboard" className="font-medium text-slate-600 dark:text-slate-400 hover:text-emerald-700">Dashboard</Link>
                        <span className="text-slate-300 dark:text-slate-700">/</span>
                        <Link href="/projects" className="font-medium text-slate-600 dark:text-slate-400 hover:text-emerald-700">Projects</Link>
                    </div>
                </div>
            </header>
            <main className="max-w-7xl mx-auto px-4 md:px-6 py-6 md:py-8">
                <ProjectDetailView projectId={id} />
            </main>
        </div>
    )
}
