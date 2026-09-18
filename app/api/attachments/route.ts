import { serverError } from "@/lib/api-errors"
import { createAdminClient } from "@/lib/supabase/admin"
import { createClient } from "@/lib/supabase/server"
import { canAccessEntity, loadAccessContext } from "@/lib/entity-access"
import { type NextRequest, NextResponse } from "next/server"
import { z } from "zod"

// Attachments hang off a task, deal or meeting. Both handlers previously
// checked only that the caller was signed in, then queried with the
// service-role client, which bypasses RLS. Any authenticated user, including
// the `client` role, could read every attachment on any record by guessing a
// UUID, or bolt a file onto a record they cannot see.
//
// Both now resolve the caller's role once and ask lib/entity-access.ts whether
// they can see the parent record (Compliance.md 1 and 6).

const ENTITY_TYPES = ["meeting", "deal", "task"] as const

const createAttachmentSchema = z.object({
    entity_type: z.enum(ENTITY_TYPES),
    entity_id: z.string().uuid(),
    file_name: z.string().min(1).max(255),
    file_url: z.string().url(),
    file_type: z.string().max(255).optional(),
    file_size: z.number().int().nonnegative().optional()
})

const querySchema = z.object({
    entity_type: z.enum(ENTITY_TYPES),
    entity_id: z.string().uuid(),
})

export async function GET(request: NextRequest) {
    try {
        const supabase = await createClient()
        const { data: { user } } = await supabase.auth.getUser()
        if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

        const { searchParams } = new URL(request.url)
        const parsed = querySchema.safeParse({
            entity_type: searchParams.get("entity_type"),
            entity_id: searchParams.get("entity_id"),
        })

        if (!parsed.success) {
            // Validating the UUID here also stops the id being used as a probe
            // for which rows exist.
            return NextResponse.json({ error: "entity_type and a valid entity_id are required" }, { status: 400 })
        }

        const admin = await createAdminClient()
        const ctx = await loadAccessContext(admin, user.id)

        const allowed = await canAccessEntity(admin, ctx, parsed.data.entity_type, parsed.data.entity_id)
        if (!allowed) {
            // 403 rather than 404: the caller already supplied the id, so
            // distinguishing "absent" from "forbidden" tells them nothing new.
            return NextResponse.json({ error: "Forbidden" }, { status: 403 })
        }

        const { data: attachments, error } = await admin
            .from("attachments")
            .select(`
                *,
                uploaded_by:profiles(full_name, avatar_url)
            `)
            .eq("entity_type", parsed.data.entity_type)
            .eq("entity_id", parsed.data.entity_id)
            .order("created_at", { ascending: false })

        if (error) throw error

        return NextResponse.json(attachments)
    } catch (error) {
        return serverError(error, "Failed to fetch attachments", 500)
    }
}

export async function POST(request: NextRequest) {
    try {
        const supabase = await createClient()
        const { data: { user } } = await supabase.auth.getUser()
        if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

        const body = await request.json()
        const validation = createAttachmentSchema.safeParse(body)

        if (!validation.success) {
            return NextResponse.json({ error: "Validation failed", details: validation.error.format() }, { status: 400 })
        }

        const admin = await createAdminClient()
        const ctx = await loadAccessContext(admin, user.id)

        const allowed = await canAccessEntity(admin, ctx, validation.data.entity_type, validation.data.entity_id)
        if (!allowed) {
            return NextResponse.json({ error: "Forbidden" }, { status: 403 })
        }

        const { data: attachment, error } = await admin
            .from("attachments")
            .insert({
                ...validation.data,
                uploaded_by_user_id: user.id
            })
            .select()
            .single()

        if (error) throw error

        return NextResponse.json(attachment)
    } catch (error) {
        return serverError(error, "Failed to create attachment", 500)
    }
}
