import { serverError } from "@/lib/api-errors"
import { createClient } from "@/lib/supabase/server"
import { NextRequest, NextResponse } from "next/server"

const SIGNED_DOWNLOAD_TTL = 60 * 60 * 24 * 30 // 30 days

function sanitize(name: string) {
    return name.replace(/[^\w.\- ()]/g, "_").slice(0, 200)
}

// POST /api/chat/attachments
// body: { channel_id, file_name, mime_type, size_bytes }
// Returns { path, upload_url, token, file_url (signed), attachment_id, file_name, mime_type, size_bytes }
export async function POST(request: NextRequest) {
    try {
        const supabase = await createClient()
        const { data: { user } } = await supabase.auth.getUser()
        if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

        const body = await request.json()
        const { channel_id, file_name, mime_type, size_bytes } = body
        if (!channel_id || !file_name) {
            return NextResponse.json({ error: "channel_id and file_name are required" }, { status: 400 })
        }
        if (typeof size_bytes === "number" && size_bytes > 25 * 1024 * 1024) {
            return NextResponse.json({ error: "File too large (max 25 MB)" }, { status: 400 })
        }

        const { data: membership } = await supabase
            .from("chat_channel_members")
            .select("id")
            .eq("channel_id", channel_id)
            .eq("user_id", user.id)
            .maybeSingle()
        if (!membership) return NextResponse.json({ error: "Not a member" }, { status: 403 })

        const tempId = crypto.randomUUID()
        const path = `${channel_id}/${tempId}/${sanitize(file_name)}`

        const { data: signedUpload, error: signErr } = await supabase
            .storage
            .from("chat-attachments")
            .createSignedUploadUrl(path)
        if (signErr || !signedUpload) throw signErr || new Error("Could not sign upload URL")

        // Generate a long-lived signed download URL up front so messages can render
        // even when the bucket is private. (We'll refresh on read if needed.)
        const { data: signedDownload } = await supabase
            .storage
            .from("chat-attachments")
            .createSignedUrl(path, SIGNED_DOWNLOAD_TTL)

        return NextResponse.json({
            attachment_id: tempId,
            path,
            upload_url: signedUpload.signedUrl,
            token: signedUpload.token,
            file_url: signedDownload?.signedUrl || "",
            file_name,
            mime_type: mime_type || null,
            size_bytes: size_bytes || null,
        })
    } catch (error: any) {
        console.error("POST /api/chat/attachments error:", error)
        return serverError(error, "Internal server error", 500)
    }
}
