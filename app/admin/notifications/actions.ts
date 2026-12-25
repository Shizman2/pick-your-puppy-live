"use server";

import { revalidatePath } from "next/cache";
import { createAdminClient } from "../../../lib/supabase/admin";
import { createServerSupabaseClient } from "../../../lib/supabase/server";

async function isAdmin(): Promise<boolean> {
  const supabase = createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return !!user;
}

export type ActionResult = { success: true } | { success: false; error: string };

/** Unread notification count for the sidebar badge. 0 when signed out or before migration 049. */
export async function getUnreadNotificationCount(): Promise<number> {
  if (!(await isAdmin())) return 0;
  const { count, error } = await createAdminClient()
    .from("owner_notifications")
    .select("id", { count: "exact", head: true })
    .is("read_at", null);
  return error || count === null ? 0 : count;
}

export async function markNotificationRead(id: string): Promise<ActionResult> {
  if (!(await isAdmin())) return { success: false, error: "Not authenticated" };
  const { error } = await createAdminClient()
    .from("owner_notifications")
    .update({ read_at: new Date().toISOString() })
    .eq("id", id)
    .is("read_at", null);
  if (error) return { success: false, error: error.message };
  revalidatePath("/admin/notifications");
  return { success: true };
}

export async function markAllNotificationsRead(): Promise<ActionResult> {
  if (!(await isAdmin())) return { success: false, error: "Not authenticated" };
  const { error } = await createAdminClient()
    .from("owner_notifications")
    .update({ read_at: new Date().toISOString() })
    .is("read_at", null);
  if (error) return { success: false, error: error.message };
  revalidatePath("/admin/notifications");
  return { success: true };
}
