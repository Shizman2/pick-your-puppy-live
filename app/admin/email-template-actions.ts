"use server";

import { requireAdminUser } from "../../lib/authz";
import { sendTemplateTest } from "../../lib/pypl-email";
import { deleteTemplateOverride, loadTemplateOverrides, saveTemplateOverride } from "../../lib/pypl-email/supabaseStore";
import { DEFAULT_TEMPLATES, validateTemplate, type TemplateContent } from "../../lib/pypl-email/templates";
import { TEMPLATE_KINDS, type TemplateKind } from "../../lib/pypl-email/types";

/**
 * Pick Your Puppy Live email templates (admin dashboard). Every action is
 * role-checked. Saved changes are read by the email engine on its next run
 * and by the immediate confirmation - no deployment needed.
 */

export type AdminTemplate = { kind: TemplateKind; content: TemplateContent; customized: boolean };
type Result = { ok: true; template: AdminTemplate } | { ok: false; error: string };

function isKind(kind: string): kind is TemplateKind {
  return (TEMPLATE_KINDS as string[]).includes(kind);
}

/** Only the known fields, as strings/booleans - never trust the client shape. */
function clean(input: TemplateContent): TemplateContent {
  return {
    enabled: input?.enabled !== false,
    subject: String(input?.subject ?? ""),
    headline: String(input?.headline ?? ""),
    body: String(input?.body ?? "").replace(/\r\n/g, "\n"),
    buttonText: String(input?.buttonText ?? ""),
    note: String(input?.note ?? ""),
  };
}

export async function getAdminEmailTemplates(): Promise<{ templates: AdminTemplate[]; error?: string }> {
  const auth = await requireAdminUser();
  const defaults = TEMPLATE_KINDS.map((kind) => ({ kind, content: DEFAULT_TEMPLATES[kind], customized: false }));
  if (!auth.ok) return { templates: defaults, error: auth.error };
  try {
    const overrides = await loadTemplateOverrides();
    return {
      templates: TEMPLATE_KINDS.map((kind) => ({ kind, content: overrides[kind] || DEFAULT_TEMPLATES[kind], customized: !!overrides[kind] })),
    };
  } catch (err) {
    console.error(`[pypl-email] loading templates failed: ${err instanceof Error ? err.message : err}`);
    return { templates: defaults, error: "Couldn't load saved templates. Showing the defaults; saving is disabled until this is fixed." };
  }
}

export async function saveEmailTemplate(kind: string, input: TemplateContent): Promise<Result> {
  const auth = await requireAdminUser();
  if (!auth.ok) return { ok: false, error: auth.error };
  if (!isKind(kind)) return { ok: false, error: "Unknown email." };
  const content = clean(input);
  const errors = validateTemplate(content, kind);
  if (errors.length) return { ok: false, error: errors.join(" ") };
  try {
    await saveTemplateOverride(kind, content, auth.userId);
    return { ok: true, template: { kind, content, customized: true } };
  } catch (err) {
    console.error(`[pypl-email] saving template ${kind} failed: ${err instanceof Error ? err.message : err}`);
    return { ok: false, error: "Couldn't save. Please try again." };
  }
}

export async function restoreDefaultEmailTemplate(kind: string): Promise<Result> {
  const auth = await requireAdminUser();
  if (!auth.ok) return { ok: false, error: auth.error };
  if (!isKind(kind)) return { ok: false, error: "Unknown email." };
  try {
    await deleteTemplateOverride(kind);
    return { ok: true, template: { kind, content: DEFAULT_TEMPLATES[kind], customized: false } };
  } catch (err) {
    console.error(`[pypl-email] restoring template ${kind} failed: ${err instanceof Error ? err.message : err}`);
    return { ok: false, error: "Couldn't restore the default. Please try again." };
  }
}

export async function sendEmailTemplateTest(kind: string, input: TemplateContent, to: string): Promise<{ ok: boolean; message: string }> {
  const auth = await requireAdminUser();
  if (!auth.ok) return { ok: false, message: auth.error };
  if (!isKind(kind)) return { ok: false, message: "Unknown email." };
  const address = String(to || "").trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) return { ok: false, message: "Enter a valid email address." };
  try {
    return await sendTemplateTest(kind, clean(input), address);
  } catch (err) {
    console.error(`[pypl-email] test email failed: ${err instanceof Error ? err.message : err}`);
    return { ok: false, message: "The test email could not be sent. Please try again in a minute." };
  }
}
