import { NextRequest, NextResponse } from "next/server"
import { after } from "next/server"
import { createClient, createServiceClient } from "@/lib/supabase/server"
import { verifyContentOutputOwnership } from "@/lib/social/verify-ownership"
import type { SupabaseClient } from "@supabase/supabase-js"

export const maxDuration = 300

function getErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message
  return String(err)
}

async function postToLinkedInPostsApi(
  userId: string,
  contentOutputId: string,
  text: string,
  visibility: "PUBLIC" | "CONNECTIONS" = "PUBLIC"
) {
  const serviceClient = await createServiceClient()

  await serviceClient
    .from("content_output_posts")
    .upsert(
      {
        publisher_id: userId,
        content_output_id: contentOutputId,
        platform: "linkedin",
        method: "api",
        status: "uploading",
        error_message: null,
        post_type: "text",
        payload: { text, visibility },
      },
      { onConflict: "content_output_id,platform" }
    )

  try {
    const { data: tokenData, error: tokenError } = await serviceClient.storage
      .from("videos")
      .download(`${userId}/linkedin/token.json`)

    if (tokenError) throw new Error(`Token download failed: ${tokenError.message}`)
    const token_data = JSON.parse(await tokenData.text())
    const access_token: string | undefined = token_data.access_token
    const member_urn: string | undefined = token_data.member_urn
    const expires_at: number | undefined = token_data.expires_at

    if (!access_token || !member_urn) throw new Error("LinkedIn connection is missing or invalid. Please reconnect.")
    const now = Math.floor(Date.now() / 1000)
    if (expires_at && expires_at <= now + 60) {
      throw new Error("LinkedIn connection expired. Please reconnect in Settings.")
    }

    const body = {
      author: member_urn,
      commentary: text,
      visibility,
      distribution: { feedDistribution: "MAIN_FEED" },
      lifecycleState: "PUBLISHED",
    }

    const res = await fetch("https://api.linkedin.com/rest/posts", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${access_token}`,
        "Content-Type": "application/json",
        "Linkedin-Version": "202602",
        "X-Restli-Protocol-Version": "2.0.0",
      },
      body: JSON.stringify(body),
    })

    const textBody = await res.text()
    let externalId: string | null = null
    try {
      const json = textBody ? JSON.parse(textBody) : null
      externalId = json?.id ?? null
    } catch {
      // Non-JSON body; keep externalId as null.
    }

    if (!res.ok) {
      throw new Error(textBody || "LinkedIn post failed")
    }

    await serviceClient
      .from("content_output_posts")
      .update({
        status: "completed",
        external_id: externalId,
        url: null,
        error_message: null,
        post_type: "text",
      })
      .eq("content_output_id", contentOutputId)
      .eq("platform", "linkedin")

    await serviceClient.from("notifications").insert({
      publisher_id: userId,
      type: "system",
      title: "Posted to LinkedIn",
      message: `Your post has been published to LinkedIn.`,
      preview_data: externalId ? { linkedin_post_id: externalId } : null,
      is_read: false,
    })
  } catch (err) {
    const message = getErrorMessage(err)
    await serviceClient
      .from("content_output_posts")
      .update({ status: "failed", error_message: message })
      .eq("content_output_id", contentOutputId)
      .eq("platform", "linkedin")

    await serviceClient.from("notifications").insert({
      publisher_id: userId,
      type: "system",
      title: "LinkedIn post failed",
      message: `Failed to post to LinkedIn. ${message}`,
      is_read: false,
    })

    if (message.toLowerCase().includes("expired") || message.toLowerCase().includes("reconnect")) {
      await serviceClient
        .from("social_connections")
        .update({ connected: false, connected_at: null })
        .eq("publisher_id", userId)
        .eq("platform", "linkedin")
    }
  }
}

export async function POST(req: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

    const { content_output_id, text, visibility } = await req.json()
    if (!content_output_id || !text) {
      return NextResponse.json({ error: "content_output_id and text are required" }, { status: 400 })
    }

    const serviceClient = (await createServiceClient()) as SupabaseClient
    const owned = await verifyContentOutputOwnership(serviceClient, String(content_output_id), user.id)
    if (!owned) return NextResponse.json({ error: "Content output not found" }, { status: 404 })

    after(
      postToLinkedInPostsApi(
        user.id,
        String(content_output_id),
        String(text),
        visibility === "CONNECTIONS" ? "CONNECTIONS" : "PUBLIC"
      )
    )
    return NextResponse.json({ message: "LinkedIn post started." })
  } catch (err) {
    console.error("[LinkedIn Post] Error:", err)
    return NextResponse.json({ error: "An unexpected error occurred" }, { status: 500 })
  }
}
*** End of File
import { NextRequest, NextResponse } from "next/server"
import { after } from "next/server"
import { createClient, createServiceClient } from "@/lib/supabase/server"

function getErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message
  return String(err)
}

async function postToLinkedIn(
  userId: string,
  contentOutputId: string,
  text: string,
  visibility: "PUBLIC" | "CONNECTIONS" = "PUBLIC"
) {
  const serviceClient = await createServiceClient()

  // Mark uploading
  await serviceClient
    .from("content_output_posts")
    .upsert(
      {
        publisher_id: userId,
        content_output_id: contentOutputId,
        platform: "linkedin",
        method: "api",
        status: "uploading",
        error_message: null,
        payload: { text, visibility },
      },
      { onConflict: "content_output_id,platform" }
    )

  try {
    const { data: tokenData, error: tokenError } = await serviceClient.storage
      .from("videos")
      .download(`${userId}/linkedin/token.json`)

    if (tokenError) throw new Error(`Token download failed: ${tokenError.message}`)
    const token_data = JSON.parse(await tokenData.text())
    const access_token: string | undefined = token_data.access_token
    const member_urn: string | undefined = token_data.member_urn
    const expires_at: number | undefined = token_data.expires_at

    if (!access_token || !member_urn) throw new Error("LinkedIn connection is missing or invalid. Please reconnect.")
    const now = Math.floor(Date.now() / 1000)
    if (expires_at && expires_at <= now + 60) {
      throw new Error("LinkedIn connection expired. Please reconnect in Settings.")
    }

    const body = {
      author: member_urn,
      lifecycleState: "PUBLISHED",
      specificContent: {
        "com.linkedin.ugc.ShareContent": {
          shareCommentary: { text },
          shareMediaCategory: "NONE",
        },
      },
      visibility: {
        "com.linkedin.ugc.MemberNetworkVisibility": visibility,
      },
    }

    const res = await fetch("https://api.linkedin.com/v2/ugcPosts", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${access_token}`,
        "Content-Type": "application/json",
        "X-Restli-Protocol-Version": "2.0.0",
      },
      body: JSON.stringify(body),
    })

    const textBody = await res.text()
    const externalId = res.headers.get("x-restli-id") || null
    if (!res.ok) {
      throw new Error(textBody || "LinkedIn post failed")
    }

    await serviceClient
      .from("content_output_posts")
      .update({
        status: "completed",
        external_id: externalId,
        url: null,
        error_message: null,
      })
      .eq("content_output_id", contentOutputId)
      .eq("platform", "linkedin")

    await serviceClient.from("notifications").insert({
      publisher_id: userId,
      type: "system",
      title: "Posted to LinkedIn",
      message: `Your post has been published to LinkedIn.`,
      preview_data: externalId ? { linkedin_post_id: externalId } : null,
      is_read: false,
    })
  } catch (err) {
    const message = getErrorMessage(err)
    await serviceClient
      .from("content_output_posts")
      .update({ status: "failed", error_message: message })
      .eq("content_output_id", contentOutputId)
      .eq("platform", "linkedin")

    await serviceClient.from("notifications").insert({
      publisher_id: userId,
      type: "system",
      title: "LinkedIn post failed",
      message: `Failed to post to LinkedIn. ${message}`,
      is_read: false,
    })

    if (message.toLowerCase().includes("expired") || message.toLowerCase().includes("reconnect")) {
      await serviceClient
        .from("social_connections")
        .update({ connected: false, connected_at: null })
        .eq("publisher_id", userId)
        .eq("platform", "linkedin")
    }
  }
}

export async function POST(req: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

    const { content_output_id, text, visibility } = await req.json()
    if (!content_output_id || !text) {
      return NextResponse.json({ error: "content_output_id and text are required" }, { status: 400 })
    }

    const serviceClient = await createServiceClient()

    const { data: output } = await serviceClient
      .from("content_outputs")
      .select("run_id")
      .eq("id", content_output_id)
      .single()

    if (!output?.run_id) return NextResponse.json({ error: "Content output not found" }, { status: 404 })

    const { data: run } = await serviceClient
      .from("runs")
      .select("publisher_id")
      .eq("id", output.run_id)
      .single()

    if (!run || run.publisher_id !== user.id) {
      return NextResponse.json({ error: "Content output not found" }, { status: 404 })
    }

    after(postToLinkedIn(user.id, content_output_id, String(text), visibility === "CONNECTIONS" ? "CONNECTIONS" : "PUBLIC"))
    return NextResponse.json({ message: "LinkedIn post started." })
  } catch (err) {
    console.error("[LinkedIn Post] Error:", err)
    return NextResponse.json({ error: "An unexpected error occurred" }, { status: 500 })
  }
}

