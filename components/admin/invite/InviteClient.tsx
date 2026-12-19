"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import AdminSectionCard from "../AdminSectionCard";
import { renderEmail, showStrings } from "../../../lib/pypl-email/templates";
import { registrationLinkFor, unsubscribeLinkFor, type ExclusionReason } from "../../../lib/pypl-invite/rules";
import type { InviteContact, InvitePageData } from "../../../lib/pypl-invite";
import type { InviteResult } from "../../../lib/pypl-invite/engine";
import { inviteContactsAction, quickInviteAction, saveMailingAddressAction } from "../../../app/admin/invite/actions";
import "./invite.css";

type Actions = {
  quick: typeof quickInviteAction;
  contacts: typeof inviteContactsAction;
  saveAddress: typeof saveMailingAddressAction;
};

type FilterKey = "eligible" | "all" | "new" | "high_interest" | "puppy_interest" | "puppy_finder" | "puppy_reservation" | "pypl" | "customer";
const FILTERS: { key: FilterKey; label: string }[] = [
  { key: "eligible", label: "Can be invited" },
  { key: "all", label: "All" },
  { key: "new", label: "New" },
  { key: "high_interest", label: "High Interest" },
  { key: "puppy_interest", label: "Puppy Interest" },
  { key: "puppy_finder", label: "Puppy Finder" },
  { key: "puppy_reservation", label: "Reservations" },
  { key: "pypl", label: "Past PYPL" },
  { key: "customer", label: "Customers" },
];

function matches(c: InviteContact, f: FilterKey): boolean {
  switch (f) {
    case "eligible":
      return c.excludedReason === null;
    case "all":
      return true;
    case "new":
      return c.status === "new";
    case "high_interest":
      return c.interestLevel === "high";
    case "customer":
      return c.status === "customer";
    default:
      return c.inquiryTypes.includes(f);
  }
}

function resultText(r: InviteResult, labels: Record<ExclusionReason, string>): string {
  if (!r.ok) return r.error;
  const parts = [`${r.sent} sent`];
  if (r.waiting) parts.push(`${r.waiting} will go out automatically soon`);
  if (r.failed) parts.push(`${r.failed} failed (retrying automatically)`);
  if (r.excluded.length) parts.push(`${r.excluded.length} skipped (${[...new Set(r.excluded.map((x) => labels[x.reason].toLowerCase()))].join(", ")})`);
  return parts.join(" · ") + (r.note ? `. ${r.note}` : ".");
}

export default function InviteClient({ data, actions }: { data: InvitePageData; actions?: Actions }) {
  const api: Actions = actions || { quick: quickInviteAction, contacts: inviteContactsAction, saveAddress: saveMailingAddressAction };
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const labels = data.exclusionLabels;
  const when = data.show ? showStrings(data.show.showAt) : null;
  const canSend = !data.notReady && !data.setupError;

  // ---- Share link
  const [copied, setCopied] = useState(false);
  async function copyLink() {
    try {
      await navigator.clipboard.writeText(data.registrationLink);
    } catch {
      const el = document.getElementById("invite-share-link") as HTMLInputElement | null;
      el?.select();
      document.execCommand("copy");
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  // ---- Preview
  const preview = (firstName: string | null) =>
    data.show
      ? renderEmail({
          kind: "invitation",
          content: data.template,
          firstName,
          showAt: data.show.showAt,
          waitingRoomUrl: "",
          registrationUrl: registrationLinkFor(data.registrationLink, "preview"),
          invitation: { unsubscribeUrl: unsubscribeLinkFor("preview"), mailingAddress: data.mailingAddress || "[Your business mailing address]" },
          logoUrl: "/pypl/email-logo.png",
        })
      : null;

  // ---- Quick invite
  const [qEmail, setQEmail] = useState("");
  const [qName, setQName] = useState("");
  const [qPermission, setQPermission] = useState(false);
  const [qPreview, setQPreview] = useState(false);
  const [qMessage, setQMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const qPreviewEmail = useMemo(() => (qPreview ? preview(qName.trim() || null) : null), [qPreview, qName]); // eslint-disable-line react-hooks/exhaustive-deps

  function sendQuick() {
    setQMessage(null);
    startTransition(async () => {
      const r = await api.quick({ email: qEmail, firstName: qName, permissionConfirmed: qPermission });
      if (r.ok && r.sent + r.waiting > 0) {
        setQMessage({ ok: true, text: r.sent ? `Invitation sent to ${qEmail.trim()}.` : `Invitation to ${qEmail.trim()} is queued and will go out automatically. ${r.note || ""}` });
        setQEmail("");
        setQName("");
        setQPermission(false);
        setQPreview(false);
      } else setQMessage({ ok: false, text: r.ok ? resultText(r, labels) : r.error });
      router.refresh();
    });
  }

  // ---- Contacts
  const [filter, setFilter] = useState<FilterKey>("eligible");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [reviewing, setReviewing] = useState(false);
  const [cMessage, setCMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return data.contacts.filter((c) => matches(c, filter)).filter((c) => !q || `${c.name} ${c.email || ""}`.toLowerCase().includes(q));
  }, [data.contacts, filter, query]);
  const visibleEligible = visible.filter((c) => c.excludedReason === null);
  const chosen = data.contacts.filter((c) => selected.has(c.id) && c.excludedReason === null);
  const eligibleCount = data.contacts.filter((c) => c.excludedReason === null).length;
  const reviewPreview = useMemo(() => (reviewing ? preview(chosen[0]?.name.split(" ")[0] || null) : null), [reviewing]); // eslint-disable-line react-hooks/exhaustive-deps

  function toggle(id: string) {
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
    setCMessage(null);
  }
  function selectAllVisible() {
    setSelected((s) => new Set([...s, ...visibleEligible.map((c) => c.id)]));
  }

  function sendContacts() {
    setCMessage(null);
    startTransition(async () => {
      const r = await api.contacts(chosen.map((c) => c.id));
      setCMessage({ ok: r.ok, text: resultText(r, labels) });
      if (r.ok) {
        setSelected(new Set());
        setReviewing(false);
      }
      router.refresh();
    });
  }

  // ---- Mailing address
  const [address, setAddress] = useState(data.mailingAddress || "");
  const [aMessage, setAMessage] = useState<{ ok: boolean; text: string } | null>(null);
  function saveAddress() {
    startTransition(async () => {
      const r = await api.saveAddress(address);
      setAMessage(r.ok ? { ok: true, text: "Saved." } : { ok: false, text: r.error });
      if (r.ok) router.refresh();
    });
  }

  const overBudget = chosen.length > data.budget.allowance;

  const addressCard = (
    <AdminSectionCard title="Business mailing address">
      <p className="admin-hint" style={{ marginTop: -6 }}>
        Required by law in marketing emails. It appears at the bottom of every invitation.
      </p>
      <textarea
        className="admin-textarea"
        rows={3}
        value={address}
        onChange={(e) => {
          setAddress(e.target.value);
          setAMessage(null);
        }}
        placeholder={"The Puppy Plugs\nStreet address or PO box\nCity, State ZIP"}
        aria-label="Business mailing address"
      />
      <div className="invite-actions">
        <button type="button" className="admin-btn admin-btn--primary" disabled={pending || address.trim() === (data.mailingAddress || "")} onClick={saveAddress}>
          Save address
        </button>
      </div>
      {aMessage && <p className={`invite-msg ${aMessage.ok ? "ok" : "err"}`}>{aMessage.text}</p>}
    </AdminSectionCard>
  );

  return (
    <div className="invite-page">
      <h1 className="invite-title">Invite to Showcase</h1>
      <p className="admin-hint invite-subtitle">
        {when ? (
          <>
            Pick Your Puppy Live · <strong>{when.longDate}</strong> at <strong>{when.time}</strong>
          </>
        ) : (
          "No showcase is set up yet."
        )}
      </p>

      {data.testAllowlist.length > 0 && (
        <p className="invite-banner test">
          Test mode: invitations can only go to {data.testAllowlist.join(", ")}. Remove PYPL_INVITE_ONLY_TO in Netlify (and redeploy) to invite real contacts.
        </p>
      )}
      {data.setupError && <p className="invite-banner err">{data.setupError}</p>}
      {data.notReady && !data.setupError && <p className="invite-banner warn">{data.notReady}</p>}
      {!data.mailingAddress && addressCard}

      <AdminSectionCard title="Share registration link">
        <div className="admin-field__row">
          <input id="invite-share-link" className="admin-input" readOnly value={data.registrationLink} onFocus={(e) => e.target.select()} aria-label="Registration link" />
          <button type="button" className="admin-btn admin-btn--primary invite-nowrap" onClick={copyLink}>
            {copied ? "Copied!" : "Copy link"}
          </button>
        </div>
        <p className="admin-hint">Paste it in a text, social post or email. Anyone with the link can register.</p>
      </AdminSectionCard>

      <AdminSectionCard title="Quick invite">
        <div className="invite-grid">
          <div className="admin-field">
            <label className="admin-field__label" htmlFor="q-email">
              Email
            </label>
            <input id="q-email" className="admin-input" type="email" inputMode="email" autoComplete="off" value={qEmail} onChange={(e) => { setQEmail(e.target.value); setQMessage(null); }} placeholder="name@example.com" />
          </div>
          <div className="admin-field">
            <label className="admin-field__label" htmlFor="q-name">
              First name (optional)
            </label>
            <input id="q-name" className="admin-input" type="text" autoComplete="off" value={qName} onChange={(e) => setQName(e.target.value)} placeholder="Jordan" />
          </div>
        </div>
        <label className="invite-check">
          <input type="checkbox" checked={qPermission} onChange={(e) => setQPermission(e.target.checked)} />
          <span>This person asked to be invited or agreed to receive emails from us.</span>
        </label>
        <div className="invite-actions">
          <button type="button" className="admin-btn" onClick={() => setQPreview((v) => !v)} disabled={!data.show}>
            {qPreview ? "Hide preview" : "Preview"}
          </button>
          <button type="button" className="admin-btn admin-btn--primary" disabled={pending || !canSend || !qEmail.trim() || !qPermission} onClick={sendQuick}>
            {pending ? "Sending…" : "Send invitation"}
          </button>
        </div>
        {qMessage && <p className={`invite-msg ${qMessage.ok ? "ok" : "err"}`}>{qMessage.text}</p>}
        {qPreviewEmail && <EmailPreview subject={qPreviewEmail.subject} html={qPreviewEmail.html} />}
      </AdminSectionCard>

      <AdminSectionCard title="Invite contacts">
        <p className="admin-hint" style={{ marginTop: -6 }}>
          {eligibleCount} of {data.contacts.length} contacts can be invited. People who unsubscribed, never agreed to be contacted, already registered or were already invited can&apos;t be selected.
        </p>
        <div className="invite-chips" role="tablist">
          {FILTERS.map((f) => {
            const n = data.contacts.filter((c) => matches(c, f.key)).length;
            return (
              <button key={f.key} type="button" role="tab" aria-selected={filter === f.key} className={`invite-chip${filter === f.key ? " on" : ""}`} onClick={() => setFilter(f.key)}>
                {f.label} <span>{n}</span>
              </button>
            );
          })}
        </div>
        <input className="admin-input" type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search name or email" aria-label="Search contacts" style={{ marginBottom: 10 }} />
        <div className="invite-listbar">
          <span>
            {visible.length} shown · <strong>{chosen.length} selected</strong>
          </span>
          <span className="invite-listbar-actions">
            <button type="button" className="invite-link" onClick={selectAllVisible} disabled={!visibleEligible.length}>
              Select all {visibleEligible.length} eligible
            </button>
            {selected.size > 0 && (
              <button type="button" className="invite-link" onClick={() => setSelected(new Set())}>
                Clear
              </button>
            )}
          </span>
        </div>
        <ul className="invite-list">
          {visible.slice(0, 300).map((c) => {
            const blocked = c.excludedReason !== null;
            return (
              <li key={c.id} className={blocked ? "blocked" : ""}>
                <label>
                  <input type="checkbox" disabled={blocked} checked={!blocked && selected.has(c.id)} onChange={() => toggle(c.id)} />
                  <span className="invite-person">
                    <span className="invite-name">{c.name}</span>
                    <span className="invite-email">{c.email || "no email"}</span>
                  </span>
                  {blocked && <span className="invite-reason">{labels[c.excludedReason!]}</span>}
                </label>
              </li>
            );
          })}
          {!visible.length && <li className="invite-empty">No contacts in this view.</li>}
        </ul>
        {visible.length > 300 && <p className="admin-hint">Showing the first 300. Use search or a filter to narrow the list.</p>}

        {chosen.length > 0 && !reviewing && (
          <div className="invite-sticky">
            <button type="button" className="admin-btn admin-btn--primary invite-wide" disabled={!canSend} onClick={() => setReviewing(true)}>
              Review {chosen.length} invitation{chosen.length === 1 ? "" : "s"}
            </button>
          </div>
        )}

        {reviewing && (
          <div className="invite-review" role="dialog" aria-label="Confirm invitations">
            <h3>Send {chosen.length} invitation{chosen.length === 1 ? "" : "s"}?</h3>
            <ul>
              <li>
                <strong>{chosen.length}</strong> selected contact{chosen.length === 1 ? "" : "s"} will get the invitation email.
              </li>
              <li>
                Today&apos;s room: <strong>{data.budget.allowance}</strong> invitation{data.budget.allowance === 1 ? "" : "s"} ({data.budget.usedLast24h} of {data.budget.dailyLimit} daily emails used; {data.budget.reserve} kept free for registrants&apos; confirmations and reminders).
              </li>
              {overBudget && (
                <li className="warn">
                  {chosen.length - data.budget.allowance} will wait and go out automatically as room frees up (checked every 5 minutes).
                </li>
              )}
              <li>Each person is invited once to this showcase, and every email has an unsubscribe link.</li>
            </ul>
            {reviewPreview && <EmailPreview subject={reviewPreview.subject} html={reviewPreview.html} />}
            <div className="invite-actions">
              <button type="button" className="admin-btn" onClick={() => setReviewing(false)} disabled={pending}>
                Cancel
              </button>
              <button type="button" className="admin-btn admin-btn--primary" onClick={sendContacts} disabled={pending || !canSend}>
                {pending ? "Sending…" : `Send ${chosen.length} invitation${chosen.length === 1 ? "" : "s"}`}
              </button>
            </div>
          </div>
        )}
        {cMessage && <p className={`invite-msg ${cMessage.ok ? "ok" : "err"}`}>{cMessage.text}</p>}
      </AdminSectionCard>

      <AdminSectionCard title="Results for this showcase">
        <div className="invite-stats">
          <Stat label="Sent" value={data.stats.sent} />
          <Stat label="Registered" value={data.stats.registered} accent />
          <Stat label="Waiting" value={data.stats.waiting} />
          <Stat label="Failed" value={data.stats.failed} />
        </div>
        {data.history.length ? (
          <ul className="invite-history">
            {data.history.map((h) => (
              <li key={h.id}>
                <span className="invite-person">
                  <span className="invite-name">{h.firstName || h.email}</span>
                  {h.firstName && <span className="invite-email">{h.email}</span>}
                  {h.lastError && h.status !== "cancelled" && <span className="invite-email err">{h.lastError}</span>}
                </span>
                <span className={`invite-status s-${h.registered ? "registered" : h.retrying ? "queued" : h.status}`}>
                  {h.registered ? "Registered" : h.status === "sent" ? "Sent" : h.retrying || h.status === "queued" || h.status === "sending" ? "Waiting" : h.status === "cancelled" ? "Not sent" : "Failed"}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="admin-hint">No invitations for this showcase yet.</p>
        )}
        <p className="admin-hint">
          &ldquo;Registered&rdquo; means they signed up after being invited (through the invitation link, or with the same email or contact record). Edit the invitation wording under{" "}
          <a href="/admin#email-templates">Pick Your Puppy Live → Email templates → Invitation</a>.
        </p>
      </AdminSectionCard>

      {data.mailingAddress && addressCard}
    </div>
  );
}

function Stat({ label, value, accent }: { label: string; value: number; accent?: boolean }) {
  return (
    <div className={`invite-stat${accent ? " accent" : ""}`}>
      <div className="invite-stat-value">{value}</div>
      <div className="invite-stat-label">{label}</div>
    </div>
  );
}

function EmailPreview({ subject, html }: { subject: string; html: string }) {
  return (
    <div className="invite-preview">
      <div className="invite-preview-subject">
        <span className="admin-hint">Subject: </span>
        <strong>{subject}</strong>
      </div>
      <iframe title="Invitation preview" srcDoc={html} sandbox="allow-same-origin" />
    </div>
  );
}
