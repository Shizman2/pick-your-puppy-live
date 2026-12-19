"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import AdminSectionCard from "./AdminSectionCard";
import ToggleField from "./ToggleField";
import {
  DEFAULT_TEMPLATES,
  LIMITS,
  TEMPLATE_LABELS,
  placeholdersFor,
  renderEmail,
  validateTemplate,
  type TemplateContent,
} from "../../lib/pypl-email/templates";
import type { TemplateKind } from "../../lib/pypl-email/types";
import { registrationLinkFor, unsubscribeLinkFor } from "../../lib/pypl-invite/rules";
import {
  restoreDefaultEmailTemplate,
  saveEmailTemplate,
  sendEmailTemplateTest,
  type AdminTemplate,
} from "../../app/admin/email-template-actions";

type Actions = {
  save: typeof saveEmailTemplate;
  restore: typeof restoreDefaultEmailTemplate;
  sendTest: typeof sendEmailTemplateTest;
};

interface Props {
  initialTemplates: AdminTemplate[];
  loadError?: string;
  showAt: string;
  slug: string;
  defaultTestEmail: string;
  /** Invitation preview: the registration link and business mailing address. */
  registrationLink?: string | null;
  mailingAddress?: string | null;
  /** Overridable for the local screenshot harness only. */
  actions?: Actions;
}

const SAMPLE_NAME = "Jordan";
const KINDS: TemplateKind[] = ["confirmation", "reminder_24h", "reminder_1h", "live", "invitation"];
const same = (a: TemplateContent, b: TemplateContent) => JSON.stringify(a) === JSON.stringify(b);

export default function EmailTemplatesSection({ initialTemplates, loadError, showAt, slug, defaultTestEmail, registrationLink, mailingAddress, actions }: Props) {
  const api: Actions = actions || { save: saveEmailTemplate, restore: restoreDefaultEmailTemplate, sendTest: sendEmailTemplateTest };
  const byKind = Object.fromEntries(initialTemplates.map((t) => [t.kind, t])) as Record<TemplateKind, AdminTemplate>;

  const [saved, setSaved] = useState(byKind);
  const [drafts, setDrafts] = useState<Record<TemplateKind, TemplateContent>>(
    () => Object.fromEntries(KINDS.map((k) => [k, (byKind[k] || { content: DEFAULT_TEMPLATES[k] }).content])) as Record<TemplateKind, TemplateContent>,
  );
  const [active, setActive] = useState<TemplateKind>("confirmation");
  const [device, setDevice] = useState<"desktop" | "mobile">("desktop");
  const [testTo, setTestTo] = useState(defaultTestEmail);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [pending, startTransition] = useTransition();
  const frameRef = useRef<HTMLIFrameElement>(null);

  const draft = drafts[active];
  const dirty = !same(draft, saved[active].content);
  const errors = validateTemplate(draft, active);

  const preview = useMemo(
    () =>
      renderEmail({
        kind: active,
        content: draft,
        firstName: SAMPLE_NAME,
        showAt,
        waitingRoomUrl: `https://thepuppyplugs.com/show/${slug}`,
        logoUrl: "/pypl/email-logo.png",
        ...(active === "invitation"
          ? {
              registrationUrl: registrationLinkFor(registrationLink, "preview"),
              invitation: { unsubscribeUrl: unsubscribeLinkFor("preview"), mailingAddress: mailingAddress || "[Your business mailing address - add it in Invite to Showcase]" },
            }
          : {}),
      }),
    [active, draft, showAt, slug, registrationLink, mailingAddress],
  );

  function edit<K extends keyof TemplateContent>(key: K, value: TemplateContent[K]) {
    setDrafts((d) => ({ ...d, [active]: { ...d[active], [key]: value } }));
    setMessage(null);
  }

  function save() {
    startTransition(async () => {
      const r = await api.save(active, draft);
      if (r.ok) {
        setSaved((s) => ({ ...s, [active]: r.template }));
        setDrafts((d) => ({ ...d, [active]: r.template.content }));
        setMessage({ kind: "ok", text: "Saved. The next email sent uses this version." });
      } else setMessage({ kind: "error", text: r.error });
    });
  }

  function restore() {
    if (!window.confirm(`Restore the default "${TEMPLATE_LABELS[active].name}" email? Your edits to it will be replaced.`)) return;
    startTransition(async () => {
      const r = await api.restore(active);
      if (r.ok) {
        setSaved((s) => ({ ...s, [active]: r.template }));
        setDrafts((d) => ({ ...d, [active]: r.template.content }));
        setMessage({ kind: "ok", text: "Default restored." });
      } else setMessage({ kind: "error", text: r.error });
    });
  }

  function sendTest() {
    startTransition(async () => {
      const r = await api.sendTest(active, draft, testTo);
      setMessage({ kind: r.ok ? "ok" : "error", text: r.message });
    });
  }

  // Size the preview frame to the email itself (body height, so it can also
  // shrink), again once the logo loads and after device/template changes.
  const fitFrame = useCallback(() => {
    const frame = frameRef.current;
    const body = frame?.contentDocument?.body;
    if (frame && body) frame.style.height = `${Math.ceil(body.getBoundingClientRect().height) + 2}px`;
  }, []);
  const onFrameLoad = useCallback(() => {
    fitFrame();
    for (const img of Array.from(frameRef.current?.contentDocument?.images || [])) img.addEventListener("load", fitFrame);
  }, [fitFrame]);
  useEffect(() => {
    const t = setTimeout(fitFrame, 30);
    return () => clearTimeout(t);
  }, [fitFrame, device, preview.html]);

  const canSave = !loadError && dirty && !errors.length && !pending;
  const isDefault = same(draft, DEFAULT_TEMPLATES[active]);

  return (
    <AdminSectionCard title="Email templates">
      <p className="admin-hint" style={{ marginTop: -6, marginBottom: 14 }}>
        Automatic emails to people who register, and the invitation sent from Invite to Showcase. Changes apply as soon as you save.
      </p>
      {loadError && (
        <p className="admin-hint" style={{ color: "#b42318", fontWeight: 700, marginBottom: 12 }}>
          {loadError}
        </p>
      )}

      <div role="tablist" style={{ display: "grid", gridTemplateColumns: "repeat(2, 1fr)", gap: 8, marginBottom: 16 }}>
        {KINDS.map((k) => {
          const on = drafts[k].enabled;
          const changed = !same(drafts[k], saved[k].content);
          return (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={active === k}
              className="admin-btn"
              onClick={() => {
                setActive(k);
                setMessage(null);
              }}
              style={{
                textAlign: "left",
                display: "flex",
                alignItems: "center",
                gap: 8,
                borderColor: active === k ? "var(--color-accent)" : undefined,
                boxShadow: active === k ? "0 0 0 1px var(--color-accent) inset" : undefined,
              }}
            >
              <span aria-hidden style={{ width: 8, height: 8, borderRadius: 8, flexShrink: 0, background: on ? "#16a34a" : "#a1a1aa" }} />
              <span style={{ flex: 1 }}>{TEMPLATE_LABELS[k].name}</span>
              {changed ? (
                <span style={{ fontSize: 11, color: "#b45309" }}>Unsaved</span>
              ) : saved[k].customized ? (
                <span style={{ fontSize: 11, color: "var(--color-text-muted)" }}>Edited</span>
              ) : null}
            </button>
          );
        })}
      </div>

      <p className="admin-hint" style={{ marginTop: 0, marginBottom: 6 }}>
        {TEMPLATE_LABELS[active].when}.
      </p>
      <ToggleField label={draft.enabled ? "Sending is on" : "Sending is off"} checked={draft.enabled} onChange={(v) => edit("enabled", v)} />

      <Field label="Subject line" value={draft.subject} max={LIMITS.subject} onChange={(v) => edit("subject", v)} />
      <Field label="Headline" value={draft.headline} max={LIMITS.headline} onChange={(v) => edit("headline", v)} />
      <Field
        label="Message"
        value={draft.body}
        max={LIMITS.body}
        onChange={(v) => edit("body", v)}
        multiline
        hint="Leave a blank line between paragraphs. The greeting (Hi Jordan,) is added automatically."
      />
      <Field label="Button text" value={draft.buttonText} max={LIMITS.buttonText} onChange={(v) => edit("buttonText", v)} />
      <Field label="Small print under the button (optional)" value={draft.note} max={LIMITS.note} onChange={(v) => edit("note", v)} />

      <details style={{ margin: "4px 0 14px" }}>
        <summary className="admin-hint" style={{ cursor: "pointer", fontWeight: 700 }}>
          Personalize with placeholders
        </summary>
        <table style={{ width: "100%", fontSize: 12, marginTop: 8, borderCollapse: "collapse" }}>
          <tbody>
            {placeholdersFor(active).map((p) => (
              <tr key={p.token}>
                <td style={{ padding: "3px 8px 3px 0", whiteSpace: "nowrap" }}>
                  <code>{p.token}</code>
                </td>
                <td className="admin-hint" style={{ padding: "3px 0", margin: 0 }}>
                  {p.example}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="admin-hint">
          {active === "invitation"
            ? "Always included automatically: the event date and time box, the registration button, the backup link, an unsubscribe link and your mailing address."
            : "Always included automatically: the event date and time box, the private show page button, and the backup link."}
        </p>
      </details>

      {errors.length > 0 && (
        <ul style={{ color: "#b42318", fontSize: 13, margin: "0 0 12px", paddingLeft: 18 }}>
          {errors.map((e) => (
            <li key={e}>{e}</li>
          ))}
        </ul>
      )}

      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", margin: "6px 0 8px" }}>
        <span className="admin-field__label" style={{ margin: 0 }}>
          Preview
        </span>
        <div style={{ display: "flex", gap: 6 }}>
          {(["desktop", "mobile"] as const).map((d) => (
            <button
              key={d}
              type="button"
              className={`admin-btn${device === d ? " admin-btn--primary" : ""}`}
              style={{ padding: "5px 12px" }}
              onClick={() => setDevice(d)}
              aria-pressed={device === d}
            >
              {d === "desktop" ? "Desktop" : "Mobile"}
            </button>
          ))}
        </div>
      </div>
      <div style={{ fontSize: 13, marginBottom: 8, wordBreak: "break-word" }}>
        <span className="admin-hint">Subject: </span>
        <strong>{preview.subject}</strong>
        {!draft.enabled && <span style={{ color: "#b45309", marginLeft: 8 }}>(sending is off)</span>}
      </div>
      <div style={{ background: "#eef1f6", borderRadius: 12, padding: device === "mobile" ? "12px 0" : 0, marginBottom: 14 }}>
        <iframe
          ref={frameRef}
          title="Email preview"
          srcDoc={preview.html}
          onLoad={onFrameLoad}
          sandbox="allow-same-origin"
          style={{ display: "block", width: device === "mobile" ? 375 : "100%", maxWidth: "100%", height: 700, margin: "0 auto", border: 0, borderRadius: device === "mobile" ? 18 : 12, background: "#fff" }}
        />
      </div>
      <p className="admin-hint" style={{ marginTop: -6, marginBottom: 14 }}>
        Preview and test emails use the sample name {SAMPLE_NAME} and the current event date.
      </p>

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
        <button type="button" className="admin-btn admin-btn--primary" disabled={!canSave} onClick={save} style={{ opacity: canSave ? 1 : 0.5 }}>
          {pending ? "Working…" : "Save changes"}
        </button>
        <button type="button" className="admin-btn" disabled={pending || !!loadError || (isDefault && !saved[active].customized)} onClick={restore}>
          Restore default
        </button>
      </div>

      <div className="admin-field" style={{ marginBottom: 6 }}>
        <label className="admin-field__label">Send a test email</label>
        <div className="admin-field__row">
          <input className="admin-input" type="email" value={testTo} onChange={(e) => setTestTo(e.target.value)} placeholder="you@example.com" />
          <button type="button" className="admin-btn" disabled={pending || !!errors.length || !testTo} onClick={sendTest} style={{ whiteSpace: "nowrap" }}>
            Send test
          </button>
        </div>
        <p className="admin-hint">Sends this version (including unsaved edits) with [TEST] in the subject.</p>
      </div>

      {message && (
        <p role="status" style={{ fontSize: 13, fontWeight: 700, margin: "8px 0 0", color: message.kind === "ok" ? "#15803d" : "#b42318" }}>
          {message.text}
        </p>
      )}
    </AdminSectionCard>
  );
}

function Field({
  label,
  value,
  onChange,
  max,
  multiline,
  hint,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  max: number;
  multiline?: boolean;
  hint?: string;
}) {
  return (
    <div className="admin-field">
      <label className="admin-field__label" style={{ display: "flex", justifyContent: "space-between" }}>
        <span>{label}</span>
        <span style={{ fontWeight: 400, color: value.length > max ? "#b42318" : undefined }}>
          {value.length}/{max}
        </span>
      </label>
      {multiline ? (
        <textarea className="admin-textarea" rows={6} value={value} onChange={(e) => onChange(e.target.value)} />
      ) : (
        <input className="admin-input" type="text" value={value} onChange={(e) => onChange(e.target.value)} />
      )}
      {hint && <p className="admin-hint">{hint}</p>}
    </div>
  );
}
