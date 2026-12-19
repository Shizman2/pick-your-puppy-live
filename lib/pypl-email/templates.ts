import type { TemplateKind } from "./types";

/**
 * Branded, mobile-responsive email templates (table layout + inline styles
 * for email-client compatibility). Colours match the landing page.
 *
 * The layout is fixed; the words are editable from the admin dashboard
 * (pypl_email_templates). Editable text may use placeholders, filled in per
 * recipient: the customer's first name, the event date/time (always
 * Eastern, from the event's show_at) and the private waiting-room link.
 *
 * The "invitation" template goes to people who have NOT registered: its
 * button is the registration link (never the private show page), and its
 * footer carries an unsubscribe link and the business mailing address.
 *
 * Pure module (no server imports): also used by the admin live preview.
 */

const TZ = "America/New_York";
const SITE_URL = "https://thepuppyplugs.com";
const DEFAULT_LOGO_URL = `${SITE_URL}/pypl/email-logo.png`;

const C = {
  ink: "#16213a",
  blue: "#1d4fd6",
  yellow: "#f6b81f",
  ctaText: "#201800",
  gray: "#5b6472",
  soft: "#f6f8fc",
  border: "#e7ebf3",
};

/** The editable part of a template. */
export type TemplateContent = {
  enabled: boolean;
  subject: string;
  headline: string;
  /** Paragraphs separated by a blank line. */
  body: string;
  buttonText: string;
  /** Optional small print under the button. */
  note: string;
};

export const TEMPLATE_LABELS: Record<TemplateKind, { name: string; when: string }> = {
  confirmation: { name: "Registration Confirmation", when: "Sent right after someone registers" },
  reminder_24h: { name: "24-Hour Reminder", when: "Sent 24 hours before the show" },
  reminder_1h: { name: "1-Hour Reminder", when: "Sent 1 hour before the show" },
  live: { name: "We're Live", when: "Sent at showtime" },
  invitation: { name: "Invitation", when: "Sent from Invite to Showcase to people you invite" },
};

/** Fixed per email type (not editable): the small label above the headline and the inbox preview line. */
const FIXED: Record<TemplateKind, { eyebrow: string; preheader: string }> = {
  confirmation: { eyebrow: "YOU'RE REGISTERED", preheader: "Your seat is saved for {{event_date}} at {{event_time}}." },
  reminder_24h: { eyebrow: "SHOW REMINDER", preheader: "See you tomorrow, {{event_date}}, at {{event_time}}." },
  reminder_1h: { eyebrow: "STARTING SOON", preheader: "Pick Your Puppy Live starts at {{event_time}}." },
  live: { eyebrow: "WE'RE LIVE", preheader: "Pick Your Puppy Live is happening now." },
  invitation: { eyebrow: "YOU'RE INVITED", preheader: "Join us live on {{event_date}} at {{event_time}}." },
};

export const DEFAULT_TEMPLATES: Record<TemplateKind, TemplateContent> = {
  confirmation: {
    enabled: true,
    subject: "You're registered: Pick Your Puppy Live, {{event_short_date}} at {{event_short_time}}",
    headline: "Your seat is saved!",
    body:
      "Thanks for registering for Pick Your Puppy Live. You'll meet real puppies live, ask questions, and see exactly who you're dealing with before you choose.\n\n" +
      "Your private show page has a countdown. When we go live, the Join button appears right there.",
    buttonText: "Open My Private Show Page",
    note: "We'll send you a reminder the day before and an hour before the show.",
  },
  reminder_24h: {
    enabled: true,
    subject: "Tomorrow at {{event_short_time}}: Pick Your Puppy Live",
    headline: "We go live tomorrow!",
    body: "Pick Your Puppy Live is tomorrow. Have your questions ready. We'll show you real puppies live and help you find the one that feels right for your family.",
    buttonText: "Open My Private Show Page",
    note: "Tip: bookmark your private show page so you can get back to it quickly.",
  },
  reminder_1h: {
    enabled: true,
    subject: "We go live in 1 hour",
    headline: "We go live in 1 hour",
    body: "Grab a spot where you can watch and ask questions. Open your private show page a few minutes early. The Join button appears there the moment we go live.",
    buttonText: "Open My Private Show Page",
    note: "",
  },
  live: {
    enabled: true,
    subject: "We're live now. Join here",
    headline: "We're live right now!",
    body: "The show has started. Open your private show page and tap Join to watch the puppies live.",
    buttonText: "Join the Live Show",
    note: "",
  },
  invitation: {
    enabled: true,
    subject: "You're invited: Pick Your Puppy Live, {{event_short_date}} at {{event_short_time}}",
    headline: "You're invited to Pick Your Puppy Live!",
    body:
      "We'd love for you to join our next live puppy showcase. You'll meet real puppies live, ask questions in real time, and see exactly who you're dealing with before you choose.\n\n" +
      "Register to save your seat. We'll email you the private show link and reminders before we go live.",
    buttonText: "Save My Seat",
    note: "Registration takes less than a minute.",
  },
};

/** Placeholders the admin can use in any editable field. */
export const PLACEHOLDERS: { token: string; example: string }[] = [
  { token: "{{first_name}}", example: "Jordan (or \"there\" if no name)" },
  { token: "{{event_date}}", example: "Saturday, December 12, 2026" },
  { token: "{{event_short_date}}", example: "Sat Dec 12" },
  { token: "{{event_time}}", example: "7:00 PM ET" },
  { token: "{{event_short_time}}", example: "7 PM ET" },
  { token: "{{waiting_room_link}}", example: "the private show page link" },
  { token: "{{registration_link}}", example: "the registration page link (invitation only)" },
];
const KNOWN_TOKENS = new Set(PLACEHOLDERS.map((p) => p.token.slice(2, -2)));

/** Placeholders that may be used in a template of this kind. */
export function placeholdersFor(kind: TemplateKind) {
  return PLACEHOLDERS.filter((p) => (kind === "invitation" ? p.token !== "{{waiting_room_link}}" : p.token !== "{{registration_link}}"));
}

export const LIMITS = { subject: 150, headline: 100, body: 2000, buttonText: 40, note: 300 };

/**
 * Problems that would make a template unusable; empty array = valid.
 * An invitation goes to people who haven't registered, so it can never
 * contain the private show page link.
 */
export function validateTemplate(t: TemplateContent, kind?: TemplateKind): string[] {
  const errors: string[] = [];
  const fields: [keyof typeof LIMITS, string, boolean][] = [
    ["subject", "Subject", true],
    ["headline", "Headline", true],
    ["body", "Message", true],
    ["buttonText", "Button text", true],
    ["note", "Small print", false],
  ];
  for (const [key, label, required] of fields) {
    const value = (t[key] || "").trim();
    if (required && !value) errors.push(`${label} can't be empty.`);
    if (value.length > LIMITS[key]) errors.push(`${label} is too long (max ${LIMITS[key]} characters).`);
    for (const m of value.matchAll(/\{\{\s*([^}]*?)\s*\}\}/g)) {
      if (!KNOWN_TOKENS.has(m[1])) errors.push(`${label}: unknown placeholder {{${m[1]}}}.`);
      else if (kind === "invitation" && m[1] === "waiting_room_link") errors.push(`${label}: {{waiting_room_link}} can't be used in an invitation (only registered people get the private show page).`);
      else if (kind && kind !== "invitation" && m[1] === "registration_link") errors.push(`${label}: {{registration_link}} can only be used in the invitation.`);
    }
    if (/\{\{(?![^}]*\}\})/.test(value)) errors.push(`${label}: a placeholder is missing its closing }}.`);
  }
  return errors;
}

function part(date: Date, opts: Intl.DateTimeFormatOptions) {
  return new Intl.DateTimeFormat("en-US", { timeZone: TZ, ...opts }).format(date);
}

/** "7 PM" or "7:30 PM", Eastern. */
export function shortTime(date: Date): string {
  const minutes = part(date, { minute: "numeric" });
  return part(date, minutes === "0" ? { hour: "numeric" } : { hour: "numeric", minute: "2-digit" });
}

export function showStrings(showAt: string) {
  const d = new Date(showAt);
  return {
    longDate: part(d, { weekday: "long", month: "long", day: "numeric", year: "numeric" }), // Saturday, December 12, 2026
    shortDate: part(d, { weekday: "short", month: "short", day: "numeric" }).replace(",", ""), // Sat Dec 12
    time: `${part(d, { hour: "numeric", minute: "2-digit" })} ET`, // 7:00 PM ET
    shortTime: `${shortTime(d)} ET`, // 7 PM ET
  };
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export type TemplateVars = {
  firstName: string | null;
  showAt: string;
  waitingRoomUrl: string;
  /** Invitation only: the registration page link (the button). */
  registrationUrl?: string;
};

function fill(text: string, v: TemplateVars): string {
  const s = showStrings(v.showAt);
  const values: Record<string, string> = {
    first_name: v.firstName || "there",
    event_date: s.longDate,
    event_short_date: s.shortDate,
    event_time: s.time,
    event_short_time: s.shortTime,
    waiting_room_link: v.waitingRoomUrl,
    registration_link: v.registrationUrl || "",
  };
  return text.replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (m, key: string) => values[key] ?? m);
}

export type RenderedEmail = { subject: string; preheader: string; html: string; text: string };

export type TemplateInput = TemplateVars & {
  kind: TemplateKind;
  /** Invitation only (required for it): footer unsubscribe link and business mailing address. */
  invitation?: { unsubscribeUrl: string; mailingAddress: string };
  /** Admin-edited content; defaults when omitted. */
  content?: TemplateContent;
  /** Admin preview only: a logo path that works before/without the production domain. */
  logoUrl?: string;
};

export function renderEmail({ kind, content, logoUrl, invitation, ...vars }: TemplateInput): RenderedEmail {
  const t = content || DEFAULT_TEMPLATES[kind];
  const isInvite = kind === "invitation";
  if (isInvite && (!invitation || !vars.registrationUrl)) throw new Error("invitation emails need a registration link, unsubscribe link and mailing address");
  // The invitation's button registers; every other email opens the private show page.
  const buttonUrl = isInvite ? vars.registrationUrl! : vars.waitingRoomUrl;
  const s = showStrings(vars.showAt);
  const subject = fill(t.subject, vars).replace(/\s+/g, " ").trim();
  const preheader = fill(FIXED[kind].preheader, vars);
  const headline = fill(t.headline, vars);
  const paragraphs = fill(t.body, vars)
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
  const cta = fill(t.buttonText, vars);
  const note = fill(t.note || "", vars).trim();
  const greeting = vars.firstName ? `Hi ${vars.firstName},` : "Hi there,";
  const url = esc(buttonUrl);
  const font = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
  const para = (p: string) => esc(p).replace(/\n/g, "<br>");

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${esc(subject)}</title>
<style>
  @media only screen and (max-width: 620px) {
    .container { width: 100% !important; }
    .px { padding-left: 22px !important; padding-right: 22px !important; }
    .headline { font-size: 26px !important; line-height: 32px !important; }
    .logo { width: 260px !important; }
  }
</style>
</head>
<body style="margin:0;padding:0;background:${C.soft};-webkit-text-size-adjust:100%;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${esc(preheader)}&#8204;&nbsp;&#8204;&nbsp;&#8204;&nbsp;&#8204;&nbsp;&#8204;&nbsp;&#8204;&nbsp;</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${C.soft};">
  <tr><td align="center" style="padding:24px 12px;">
    <table role="presentation" class="container" width="600" cellpadding="0" cellspacing="0" border="0" style="width:600px;max-width:600px;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid ${C.border};">
      <tr><td align="center" style="background:${C.ink};padding:26px 20px;">
        <img class="logo" src="${esc(logoUrl || DEFAULT_LOGO_URL)}" width="320" alt="Pick Your Puppy Live" style="display:block;width:320px;max-width:100%;height:auto;border:0;color:#ffffff;font:800 24px ${font};">
      </td></tr>
      <tr><td class="px" style="padding:32px 40px 8px;font-family:${font};color:${C.ink};">
        <div style="font-size:12px;font-weight:800;letter-spacing:1.6px;color:${C.blue};">${esc(FIXED[kind].eyebrow)}</div>
        <h1 class="headline" style="margin:8px 0 16px;font-size:30px;line-height:36px;font-weight:800;color:${C.ink};">${esc(headline)}</h1>
        <p style="margin:0 0 14px;font-size:16px;line-height:24px;">${esc(greeting)}</p>
        ${paragraphs.map((p) => `<p style="margin:0 0 14px;font-size:16px;line-height:24px;color:${C.ink};">${para(p)}</p>`).join("\n        ")}
      </td></tr>
      <tr><td class="px" style="padding:6px 40px 4px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${C.soft};border:1px solid ${C.border};border-radius:12px;">
          <tr><td align="center" style="padding:16px 14px;font-family:${font};">
            <div style="font-size:18px;line-height:24px;font-weight:800;color:${C.ink};">${esc(s.longDate)}</div>
            <div style="font-size:15px;line-height:22px;color:${C.gray};font-weight:600;">Live Session &bull; ${esc(s.time)}</div>
          </td></tr>
        </table>
      </td></tr>
      <tr><td class="px" align="center" style="padding:22px 40px 8px;">
        <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="max-width:420px;">
          <tr><td align="center" bgcolor="${C.yellow}" style="border-radius:12px;background:${C.yellow};">
            <a href="${url}" target="_blank" style="display:block;padding:16px 22px;font-family:${font};font-size:17px;font-weight:800;color:${C.ctaText};text-decoration:none;border-radius:12px;">${esc(cta)}</a>
          </td></tr>
        </table>
      </td></tr>
      <tr><td class="px" style="padding:10px 40px 28px;font-family:${font};">
        ${note ? `<p style="margin:0 0 10px;font-size:14px;line-height:21px;color:${C.gray};text-align:center;">${para(note)}</p>` : ""}
        <p style="margin:0;font-size:12px;line-height:18px;color:${C.gray};text-align:center;">Button not working? Copy this link:<br><a href="${url}" style="color:${C.blue};word-break:break-all;">${url}</a></p>
      </td></tr>
      <tr><td class="px" style="padding:18px 40px 24px;background:${C.soft};border-top:1px solid ${C.border};font-family:${font};font-size:12px;line-height:18px;color:${C.gray};text-align:center;">
        ${
          isInvite
            ? `You're receiving this invitation from The Puppy Plugs.<br>
        <a href="${esc(invitation!.unsubscribeUrl)}" style="color:${C.gray};">Unsubscribe</a> from these emails.<br>
        ${esc(invitation!.mailingAddress).replace(/\n/g, ", ")}<br>
        <a href="${SITE_URL}" style="color:${C.gray};">ThePuppyPlugs.com</a>`
            : `You're receiving this because you registered for Pick Your Puppy Live.<br>
        The Puppy Plugs &bull; <a href="${SITE_URL}" style="color:${C.gray};">ThePuppyPlugs.com</a>`
        }
      </td></tr>
    </table>
  </td></tr>
</table>
</body>
</html>`;

  const text = [
    headline,
    "",
    greeting,
    "",
    ...paragraphs.flatMap((p) => [p, ""]),
    s.longDate,
    `Live Session - ${s.time}`,
    "",
    `${cta}: ${buttonUrl}`,
    "",
    ...(note ? [note, ""] : []),
    ...(isInvite
      ? [
          "You're receiving this invitation from The Puppy Plugs.",
          `Unsubscribe: ${invitation!.unsubscribeUrl}`,
          invitation!.mailingAddress.replace(/\n/g, ", "),
          "ThePuppyPlugs.com",
        ]
      : ["You're receiving this because you registered for Pick Your Puppy Live.", "The Puppy Plugs - ThePuppyPlugs.com"]),
  ].join("\n");

  return { subject, preheader, html, text };
}
