import { createAdminClient } from "@/lib/supabase/admin"
import { createClient } from "@/lib/supabase/server"
import { hasPermission } from "@/lib/permissions"
import type { UserProfile } from "@/lib/types"
import { type NextRequest, NextResponse } from "next/server"

import { updateMemberSchema } from "@/lib/schemas"

export async function GET(request: NextRequest, { params }: { params: Promise<{ memberId: string }> }) {
  try {
    const { memberId } = await params
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

    // Check if admin
    const admin = await createAdminClient()
    const { data: profile } = await admin.from("profiles").select("role").eq("id", user.id).single()

    if (!hasPermission(profile?.role as UserProfile["role"] | undefined, "users:write")) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 })
    }

    const { data, error } = await admin
      .from("profiles")
      .select("*")
      .eq("id", memberId)
      .single()

    if (error) throw error

    return NextResponse.json(data)
  } catch (error) {
    console.error("Error fetching member:", error)
    return NextResponse.json({ error: "Failed to fetch member" }, { status: 500 })
  }
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ memberId: string }> }) {
  try {
    const { memberId } = await params
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

    const admin = await createAdminClient()
    const { data: profile } = await admin.from("profiles").select("role").eq("id", user.id).single()
    if (!hasPermission(profile?.role as UserProfile["role"] | undefined, "users:write")) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 })
    }

    // Only the owner may modify the owner's account — otherwise an admin
    // could demote the owner and take over the workspace.
    const { data: target } = await admin.from("profiles").select("role").eq("id", memberId).single()
    if (target?.role === "owner" && profile?.role !== "owner") {
      return NextResponse.json({ error: "Forbidden: only the owner can modify the owner account" }, { status: 403 })
    }

    const body = await request.json()

    // Validate request body
    const validation = updateMemberSchema.safeParse(body)
    if (!validation.success) {
      return NextResponse.json({ error: "Validation failed", details: validation.error.format() }, { status: 400 })
    }

    const { role, hourly_rate } = validation.data

    interface MemberUpdates {
      role?: typeof validation.data.role
      hourly_rate?: number
    }
    const updateData: MemberUpdates = {}
    if (role) updateData.role = role
    if (hourly_rate !== undefined) updateData.hourly_rate = hourly_rate

    const { data, error } = await admin.from("profiles").update(updateData).eq("id", memberId).select()

    if (error) {
      throw error
    }

    return NextResponse.json(data)
  } catch (error) {
    console.error("Error updating member:", error)
    return NextResponse.json(
      {
        error: "Failed to update member",
        details: error instanceof Error ? error.message : String(error),
      },
      { status: 500 },
    )
  }
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ memberId: string }> }) {
  try {
    const { memberId } = await params
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

    const admin = await createAdminClient()
    const { data: profile } = await admin.from("profiles").select("role").eq("id", user.id).single()
    if (!hasPermission(profile?.role as UserProfile["role"] | undefined, "users:write")) return NextResponse.json({ error: "Forbidden" }, { status: 403 })

    // The owner account can never be deleted through this endpoint.
    const { data: target } = await admin.from("profiles").select("role").eq("id", memberId).single()
    if (target?.role === "owner") {
      return NextResponse.json({ error: "Forbidden: the owner account cannot be deleted" }, { status: 403 })
    }

    // Delete auth user first. If this fails, no partial state is left.
    const { error: authError } = await admin.auth.admin.deleteUser(memberId)

    if (authError) {
      console.error("Auth delete error:", authError)
      throw authError
    }

    // Auth delete cascades to profiles via FK (on delete cascade), but we
    // explicitly delete to be safe and get a clear error if it fails.
    const { error: profileError } = await admin.from("profiles").delete().eq("id", memberId)

    if (profileError) {
      // Profile may already be gone via cascade — log but don't fail the request.
      console.error("Profile delete error (may be cascaded already):", profileError)
    }

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error("Error deleting member:", error)
    return NextResponse.json(
      {
        error: "Failed to delete member",
        details: error instanceof Error ? error.message : String(error),
      },
      { status: 500 },
    )
  }
}
