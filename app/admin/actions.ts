"use server";

import { revalidatePath } from "next/cache";
import { createAdminClient } from "../../lib/supabase/admin";
import { createServerSupabaseClient } from "../../lib/supabase/server";
import type { EventRow } from "../../lib/eventTypes";
import { resizeImageForWeb } from "../../lib/imageProcessing";
import { decideListBinding } from "../../lib/pypl-sms/listBinding";
import { getListUses } from "../../lib/pypl-sms/supabaseStore";

/**
 * V1 is single-event only, so admin reads/writes target "the one event
 * row" directly rather than a hardcoded slug - the slug itself is the
 * private, regenerable attendee-facing URL and shouldn't be relied on
 * as a stable lookup key here. Writes use the row's own id instead.
 * Multi-event support (flagged as future work in the original spec)
 * would replace getEvent() with a real event picker, but nothing else
 * here would need to change.
 */
async function requireAdminSession() {
  const supabase = createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    throw new Error("Not authenticated");
  }
}

export async function getEvent(): Promise<EventRow | null> {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("events")
    .select("*")
    .limit(1)
    .single();

  if (error) return null;
  return data as EventRow;
}

export type SaveEventResult =
  | { ok: true; notice?: string; roezan_list_id?: number | null; roezan_list_show_at?: string | null }
  | { ok: false; error: string };

export async function saveEventDraft(id: string, fields: Partial<EventRow>): Promise<SaveEventResult> {
  await requireAdminSession();

  fields = { ...fields };
  // No longer edited in the admin (Roezan Events API); never written from here.
  delete fields.roezan_event_id;
  // Set only below, by the server.
  delete fields.roezan_list_show_at;

  const admin = createAdminClient();
  let notice: string | undefined;

  // Roezan list for text reminders: bind it to the show time it is entered
  // for, refuse a list already used for another show, and clear it when the
  // show date changes (see lib/pypl-sms/listBinding.ts).
  if ("roezan_list_id" in fields || "show_at" in fields) {
    const { data: current, error: readError } = await admin.from("events").select("*").eq("id", id).single();
    if (readError || !current) throw new Error(readError?.message || "Event not found");

    if (!("roezan_list_id" in current)) {
      // Database update 044 not applied yet.
      const requested = fields.roezan_list_id as unknown;
      if (requested !== undefined && requested !== null && requested !== "") {
        return { ok: false, error: "The Roezan list ID can't be saved until database update 044 is applied." };
      }
      delete fields.roezan_list_id;
    } else {
      let requested: number | null | undefined = undefined;
      if ("roezan_list_id" in fields) {
        const raw = fields.roezan_list_id as unknown;
        const n = typeof raw === "number" ? raw : typeof raw === "string" && raw.trim() ? Number(raw.trim()) : null;
        if (n !== null && !(Number.isInteger(n) && n > 0)) return { ok: false, error: "Roezan list ID must be a whole number." };
        requested = n;
      }
      const currentListId = typeof current.roezan_list_id === "number" ? current.roezan_list_id : null;
      const newShowAt = typeof fields.show_at === "string" && fields.show_at ? fields.show_at : current.show_at;
      const priorUses = requested && requested !== currentListId ? await getListUses(requested) : [];
      const binding = decideListBinding({
        eventId: id,
        current: { showAt: current.show_at, listId: currentListId, listShowAt: current.roezan_list_show_at ?? null },
        requestedListId: requested,
        newShowAt,
        priorUses,
      });
      if (!binding.ok) return { ok: false, error: binding.error };
      fields.roezan_list_id = binding.listId;
      fields.roezan_list_show_at = binding.listShowAt;
      notice = binding.notice;
    }
  }

  const { error } = await admin
    .from("events")
    .update({ ...fields, updated_at: new Date().toISOString() })
    .eq("id", id);

  if (error) throw new Error(error.message);

  revalidatePath("/admin");
  revalidatePath("/show", "layout");

  const result: SaveEventResult = { ok: true, notice };
  if ("roezan_list_id" in fields) {
    result.roezan_list_id = fields.roezan_list_id ?? null;
    result.roezan_list_show_at = fields.roezan_list_show_at ?? null;
  }
  return result;
}

export async function setEventStatus(id: string, status: "draft" | "published" | "unpublished") {
  await requireAdminSession();

  const admin = createAdminClient();
  const { error } = await admin
    .from("events")
    .update({ status, updated_at: new Date().toISOString() })
    .eq("id", id);

  if (error) throw new Error(error.message);

  revalidatePath("/admin");
  revalidatePath("/show", "layout");
}

export async function uploadImage(
  id: string,
  formData: FormData,
  targetColumn: "featured_image_url" | "banner_image_url"
) {
  await requireAdminSession();

  const file = formData.get("file") as File | null;
  if (!file) throw new Error("No file provided");

  const admin = createAdminClient();

  let processedBuffer: Buffer;
  let contentType: string;
  try {
    const inputBuffer = Buffer.from(await file.arrayBuffer());
    // Banner images run full-width at the top of the homepage, so allow a
    // wider max dimension than a typical photo (2000px) to stay sharp on
    // large screens while still cutting down multi-MB source uploads.
    const result = await resizeImageForWeb(inputBuffer, 2000);
    processedBuffer = result.buffer;
    contentType = result.contentType;
  } catch (err) {
    throw new Error(err instanceof Error ? `Image processing failed: ${err.message}` : "Image processing failed.");
  }

  const filePath = `${id}-${targetColumn}-${Date.now()}.jpg`;

  const { error: uploadError } = await admin.storage
    .from("event-images")
    .upload(filePath, processedBuffer, { upsert: true, contentType });

  if (uploadError) throw new Error(uploadError.message);

  const {
    data: { publicUrl },
  } = admin.storage.from("event-images").getPublicUrl(filePath);

  const { error: updateError } = await admin
    .from("events")
    .update({ [targetColumn]: publicUrl, updated_at: new Date().toISOString() })
    .eq("id", id);

  if (updateError) throw new Error(updateError.message);

  revalidatePath("/admin");
  revalidatePath("/show", "layout");

  return publicUrl;
}

export async function removeImage(
  id: string,
  targetColumn: "featured_image_url" | "banner_image_url"
) {
  await requireAdminSession();

  const admin = createAdminClient();
  const { error } = await admin
    .from("events")
    .update({ [targetColumn]: null, updated_at: new Date().toISOString() })
    .eq("id", id);

  if (error) throw new Error(error.message);

  revalidatePath("/admin");
  revalidatePath("/show", "layout");
}

