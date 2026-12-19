"use server";

import { revalidatePath } from "next/cache";
import { requireAdminUser } from "../../../lib/authz";
import { inviteContacts, inviteOne } from "../../../lib/pypl-invite";
import { saveMailingAddress } from "../../../lib/pypl-invite/supabaseStore";
import type { InviteResult } from "../../../lib/pypl-invite/engine";

/** Invite to Showcase (admin). Every action is role-checked; email only. */

const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function failed(err: unknown, what: string): InviteResult {
  console.error(`[pypl-invite] ${what} failed: ${err instanceof Error ? err.message : err}`);
  return { ok: false, error: "Something went wrong. Nothing more was sent; please try again in a minute." };
}

export async function quickInviteAction(input: { email: string; firstName: string; permissionConfirmed: boolean }): Promise<InviteResult> {
  const auth = await requireAdminUser();
  if (!auth.ok) return { ok: false, error: auth.error };
  const email = String(input?.email || "").trim();
  if (!EMAIL_SHAPE.test(email)) return { ok: false, error: "Enter a valid email address." };
  try {
    const r = await inviteOne({
      email,
      firstName: String(input?.firstName || "").trim().slice(0, 100),
      permissionConfirmed: input?.permissionConfirmed === true,
      invitedBy: auth.userId,
    });
    revalidatePath("/admin/invite");
    return r;
  } catch (err) {
    return failed(err, "quick invite");
  }
}

export async function inviteContactsAction(contactIds: string[]): Promise<InviteResult> {
  const auth = await requireAdminUser();
  if (!auth.ok) return { ok: false, error: auth.error };
  const ids = Array.isArray(contactIds) ? [...new Set(contactIds.filter((id) => typeof id === "string" && /^[0-9a-f-]{36}$/i.test(id)))] : [];
  if (!ids.length) return { ok: false, error: "Select at least one contact." };
  if (ids.length > 1000) return { ok: false, error: "Select at most 1,000 contacts at a time." };
  try {
    const r = await inviteContacts({ contactIds: ids, invitedBy: auth.userId });
    revalidatePath("/admin/invite");
    revalidatePath("/admin");
    return r;
  } catch (err) {
    return failed(err, "contact invitations");
  }
}

export async function saveMailingAddressAction(value: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const auth = await requireAdminUser();
  if (!auth.ok) return { ok: false, error: auth.error };
  const text = String(value || "").replace(/\r\n/g, "\n").trim();
  if (text.length < 10) return { ok: false, error: "Enter your full mailing address (street or PO box, city, state and ZIP)." };
  if (text.length > 300) return { ok: false, error: "That address is too long (max 300 characters)." };
  try {
    await saveMailingAddress(text);
    revalidatePath("/admin/invite");
    return { ok: true };
  } catch (err) {
    console.error(`[pypl-invite] saving mailing address failed: ${err instanceof Error ? err.message : err}`);
    return { ok: false, error: "Couldn't save. Please try again." };
  }
}
