/**
 * PickYourPuppyLive.com "/" - the live showcase registration page
 * (2026-12 redesign: red, yellow, black and white, from the approved mockup).
 * Served as a standalone HTML document by app/pypl/route.ts through
 * renderWebinarPage() in ./render.ts, which supplies the <head> tags, the
 * Meta Pixel script and the landing visitor tracking script.
 *
 * Kept from the previous page:
 *  - the showcase date and time come from the events record (show_at),
 *    shown in Eastern time; rendered on the server, so no flash of an old date
 *  - every "Reserve" button is an absolute link to the registration screen
 *    (REGISTRATION_URL). The Pixel script and the visitor tracking script
 *    find them by that address, so WebinarRegistrationClick, UTM/fbclid
 *    forwarding and the pp_lv visitor handoff all keep working
 *  - registration itself, SMS consent, Roezan, confirmation emails, lead
 *    notifications and the CompleteRegistration conversion all happen on
 *    thepuppyplugs.com/inquire - this page only links there
 *
 * Videos: the intro is the Pick Your Puppy Live registration video from the
 * previous production page, autoplaying muted with a real "Tap for sound"
 * control (Vimeo postMessage, as on /start), in a 16:9 frame matching the
 * video. The four customer delivery videos (9:16) each fill a 9:16 tile.
 *
 * Images are self-hosted under /pypl/ (allowed on the pickyourpuppylive.com
 * domain by next.config.js).
 */

export const REGISTRATION_URL = "https://thepuppyplugs.com/inquire?type=pypl";
const BROWSE_URL = "https://thepuppyplugs.com/puppies";
const DISPLAY_TIME_ZONE = "America/New_York";

/**
 * The Pick Your Puppy Live registration video - the same Vimeo video the
 * previous production page used ("Funnel Video", 16:9), not the /start sales video.
 */
const INTRO_VIDEO_ID = "1169345712";
/** The four real customer delivery videos from the /start page (9:16). */
const CUSTOMER_VIDEO_IDS = ["1229371966", "1229369303", "1229371683", "1229370482"];

/**
 * The original thumbs-up mascot artwork (supplied by the owner). Only the plain
 * white background was removed (made transparent) and the empty margins
 * trimmed; the mascot itself is untouched. The artwork ends at the legs, so
 * it sits flush on the bottom edge of the trust panel.
 */
const TRUST_MASCOT = { src: "/pypl/mascot-thumbs-up.webp", alt: "The Puppy Plugs mascot giving a thumbs up", width: 520, height: 755 };

/** The Puppy Starter Bundle - the image, icons and copy from the previous production page. */
const BUNDLE_ITEMS: [string, string, string][] = [
  ["health-guarantee", "Health Guarantee", "Peace of mind with your new puppy."],
  ["shot-records", "Shot Records", "Up-to-date vaccination records included."],
  ["crate", "Brand-New Crate", "Safe and comfy from day one."],
  ["puppy-food", "Puppy Food", "Ready for your puppy’s first meals at home."],
  ["bowls", "Food & Water Bowls", "Essentials for day one care."],
  ["training-pads", "Training Pads", "Helpful for the first month at home."],
  ["potty-bags", "Potty Bags", "Included for clean, easy outings."],
];

export interface ShowcaseTime {
  /** e.g. "Sunday • Jan 3, 2027" */
  date: string;
  /** e.g. "6:00 PM ET" */
  time: string;
  iso: string;
}

/** Whole days/hours/minutes/seconds until the showcase (all zero once it has started). */
export function countdownParts(targetIso: string, now: Date): [number, number, number, number] {
  const diff = new Date(targetIso).getTime() - now.getTime();
  if (!(diff > 0)) return [0, 0, 0, 0];
  const s = Math.floor(diff / 1000);
  return [Math.floor(s / 86400), Math.floor((s % 86400) / 3600), Math.floor((s % 3600) / 60), s % 60];
}

/** The showcase date and time in Eastern time, or null when there's no valid date. */
export function formatShowcase(showAt: string | null): ShowcaseTime | null {
  if (!showAt) return null;
  const d = new Date(showAt);
  if (Number.isNaN(d.getTime())) return null;
  const weekday = new Intl.DateTimeFormat("en-US", { timeZone: DISPLAY_TIME_ZONE, weekday: "long" }).format(d);
  const day = new Intl.DateTimeFormat("en-US", { timeZone: DISPLAY_TIME_ZONE, month: "short", day: "numeric", year: "numeric" }).format(d);
  const time = new Intl.DateTimeFormat("en-US", { timeZone: DISPLAY_TIME_ZONE, hour: "numeric", minute: "2-digit", hour12: true }).format(d);
  return { date: `${weekday} • ${day}`, time: `${time} ET`, iso: d.toISOString() };
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// ---- Icons (inline, decorative) ----
const svg = (body: string, cls = "ic") =>
  `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
const I = {
  calendar: svg('<rect x="3" y="4.5" width="18" height="17" rx="2.5"/><path d="M3 9.5h18M8 2.5v4M16 2.5v4"/><path d="M7.5 13h2M11 13h2M14.5 13h2M7.5 17h2M11 17h2" stroke-width="2.2"/>'),
  clock: svg('<circle cx="12" cy="12" r="9.5"/><path d="M12 6.5V12l3.5 2"/>'),
  arrow: svg('<path d="M4 12h15M13 6l6 6-6 6"/>', "ic arrow"),
  camera: svg('<rect x="2" y="6" width="14" height="12" rx="3" fill="currentColor" stroke="none"/><path d="M16 10.5l6-3.5v10l-6-3.5z" fill="currentColor" stroke="none"/>'),
  chat: svg('<path d="M4 4h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H10l-5 4v-4H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z" fill="currentColor" stroke="none"/><circle cx="8" cy="10.5" r="1.3" fill="#fff" stroke="none"/><circle cx="12" cy="10.5" r="1.3" fill="#fff" stroke="none"/><circle cx="16" cy="10.5" r="1.3" fill="#fff" stroke="none"/>'),
  shield: svg('<path d="M12 2.5l8 3v6.2c0 4.8-3.4 8.6-8 9.8-4.6-1.2-8-5-8-9.8V5.5z" fill="currentColor" stroke="none"/><path d="M8.3 12l2.6 2.6 4.8-5" stroke="#fff" stroke-width="2.4"/>'),
  check: svg('<path d="M6 12.5l4 4L18 8" stroke-width="3"/>', "ic check"),
  person: svg('<circle cx="12" cy="7.5" r="4" fill="currentColor" stroke="none"/><path d="M4 21c.8-4.5 4-7 8-7s7.2 2.5 8 7z" fill="currentColor" stroke="none"/>'),
  paw: svg('<ellipse cx="12" cy="16" rx="5" ry="4.2" fill="currentColor" stroke="none"/><circle cx="6" cy="10.5" r="2.1" fill="currentColor" stroke="none"/><circle cx="9.5" cy="6.5" r="2.1" fill="currentColor" stroke="none"/><circle cx="14.5" cy="6.5" r="2.1" fill="currentColor" stroke="none"/><circle cx="18" cy="10.5" r="2.1" fill="currentColor" stroke="none"/>'),
  clipboard: svg('<rect x="5" y="4" width="14" height="18" rx="2"/><path d="M9 2.5h6v3H9zM8.5 11h7M8.5 15h7M8.5 19h4"/>'),
  bubbles: svg('<path d="M3 4h12a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H8l-4 3v-3H3a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z" fill="currentColor" stroke="none"/><path d="M19 9h2a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2h-1v3l-4-3h-5a2 2 0 0 1-2-2v-1" />'),
  house: svg('<path d="M3 11.5L12 4l9 7.5" stroke-width="2.4"/><path d="M5.5 10v10h13V10" fill="currentColor" stroke="none"/><path d="M10 20v-5h4v5" stroke="#fff"/><path d="M12 13.2c-1.4-1.3-2.6-.3-2.2.8.3.8 2.2 2 2.2 2s1.9-1.2 2.2-2c.4-1.1-.8-2.1-2.2-.8z" fill="#fff" stroke="none"/>'),
  question: svg('<circle cx="12" cy="12" r="10.5" fill="currentColor" stroke="none"/><path d="M9.2 9.3a2.9 2.9 0 0 1 5.6 1c0 1.9-2.8 2.4-2.8 4" stroke="#fff" stroke-width="2.2"/><circle cx="12" cy="17.6" r="1.2" fill="#fff" stroke="none"/>', "ic q"),
  chevron: svg('<path d="M6 9l6 6 6-6" stroke-width="2.6"/>', "ic chev"),
  menu: svg('<path d="M3 6h18M3 12h18M3 18h18" stroke-width="2.6"/>'),
  live: svg('<circle cx="12" cy="12" r="2.6" fill="currentColor" stroke="none"/><path d="M7.8 7.8a6 6 0 0 0 0 8.4M16.2 7.8a6 6 0 0 1 0 8.4M4.9 4.9a10 10 0 0 0 0 14.2M19.1 4.9a10 10 0 0 1 0 14.2"/>'),
};

const SCAMS = [
  { title: "The Phantom Puppy", text: "Falling in love with a puppy that doesn’t even exist." },
  { title: "Deposit Scams", text: "Sending money to someone who disappears and stops responding." },
  { title: "Bait & Switch", text: "Receiving a completely different puppy than the one you paid for." },
];

const TRUST_POINTS = [
  "See real puppies before buying",
  "Clear, upfront pricing",
  "Health and shot records",
  "Ask questions live",
  "Pickup and delivery options",
];

const STEPS: [keyof typeof I, string][] = [
  ["person", "Meet Your Host"],
  ["paw", "Watch the Puppies Live"],
  ["clipboard", "Learn About Each Puppy"],
  ["bubbles", "Ask Your Questions"],
  ["house", "Learn How to Bring Your Puppy Home"],
];

const FAQ: [string, string][] = [
  ["Is the live showcase free?", "Yes. Reserving your spot and joining the live puppy showcase is completely free."],
  [
    "Do I have to purchase a puppy?",
    "No. You can join, watch, ask questions, and learn more without any pressure to buy. This way you’ll know the process when you’re ready.",
  ],
  [
    "Can I ask questions during the show?",
    "Yes. You can ask questions in real time and get answers directly, instead of relying on photos, messages or promises alone.",
  ],
  [
    "What if my preferred breed isn’t available?",
    "That’s exactly what our Puppy Finder service is for. Tell us what you’re looking for and we’ll help find puppy options that match your preferences.",
  ],
  [
    "How does pickup or delivery work?",
    "Pickup and delivery options are available depending on your location and the puppy. We’ll coordinate the details with you after you choose your puppy.",
  ],
];

function reserveButton(cls: string): string {
  return `<a class="btn-reserve ${cls}" href="${REGISTRATION_URL}">${I.calendar}<span>Reserve Your Free Spot</span>${I.arrow}</a>`;
}

const CSS = `
@font-face{font-family:"Montserrat";font-style:normal;font-weight:600 900;font-display:swap;src:url(/pypl/fonts/montserrat-latin.woff2) format("woff2")}
@font-face{font-family:"Montserrat";font-style:italic;font-weight:800 900;font-display:swap;src:url(/pypl/fonts/montserrat-italic-latin.woff2) format("woff2")}
:root{--red:#e3141b;--red-dark:#b80d13;--yellow:#ffd21f;--yellow-2:#ffc107;--black:#0c0c0c;--ink:#141414;--gray:#4a4a4a;--pink:#ffe4e7;--cream:#fff6cf;--radius:18px}
*,*::before,*::after{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:#efefef;color:var(--ink);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;line-height:1.4;-webkit-font-smoothing:antialiased}
img{display:block;max-width:100%}
a{color:inherit}
.ic{width:1em;height:1em;flex-shrink:0}
.page{max-width:480px;margin:0 auto;background:#fff;min-height:100vh;overflow:hidden}
.display{font-family:"Montserrat",-apple-system,"Segoe UI",Arial,sans-serif;font-weight:900;letter-spacing:-.02em;line-height:1.02}
.accent{color:var(--red);font-style:italic}
.wrap{padding:0 14px}
[id]{scroll-margin-top:76px}
.sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}

/* Header */
.top{position:sticky;top:0;z-index:20;background:var(--black);display:grid;grid-template-columns:44px 1fr;align-items:center;gap:8px;padding:3px 12px;min-height:56px}
.top>span{display:none}
.menu{position:relative}
.menu summary{list-style:none;cursor:pointer;color:#fff;font-size:28px;display:flex;align-items:center;justify-content:center;width:44px;height:44px;border-radius:10px}
.menu summary::-webkit-details-marker{display:none}
.menu summary:focus-visible{outline:2px solid var(--yellow)}
.menu nav{position:absolute;top:52px;left:-4px;width:min(270px,calc(100vw - 24px));background:#fff;border-radius:14px;box-shadow:0 16px 40px rgba(0,0,0,.28);padding:8px;display:flex;flex-direction:column}
.menu nav a{display:block;padding:12px 12px;border-radius:10px;font-weight:700;text-decoration:none;color:var(--ink)}
.menu nav a:hover,.menu nav a:focus-visible{background:#f3f3f3}
.menu nav a.menu-reserve{background:var(--yellow);margin-top:4px}
.brand{justify-self:center;display:block}
.brand img{display:block;height:min(14vw,54px);width:auto;max-width:100%}

/* Hero */
.hero{position:relative;padding:10px 14px 2px}
.hero::after{content:"";display:block;clear:both}
/* Four deliberate lines: two large, one smaller, then the full-width red line. */
.hero h1{margin:4px 0 8px;position:relative;z-index:2;line-height:1}
.hero h1 .h-big{display:block;font-size:min(9.9vw,45px);white-space:nowrap}
.hero h1 .h-mid{display:block;font-size:min(6.5vw,29px);margin-top:.12em;white-space:nowrap}
.hero h1 .h-red{display:block;width:fit-content;position:relative;margin-top:.12em;font-size:min(9.4vw,43px);white-space:nowrap;padding-right:.06em;clear:both}
.hero h1 .h-red::after{content:"";position:absolute;left:-.04em;right:0;bottom:-.1em;height:.15em;background:var(--yellow);border-radius:99px;transform:rotate(-1deg);z-index:-1}
.hero-sub{font-size:clamp(14px,4vw,17px);color:#222;margin:0 0 2px;position:relative;z-index:2;line-height:1.35}
/* The headline flows around the Yorkie's outline (same-origin image, so shape-outside can read it). */
.hero-pup{float:right;width:37%;height:auto;margin:2px -12px 0 4px;shape-outside:url(/pypl/hero-yorkie.webp);shape-image-threshold:.25;shape-margin:4px;filter:drop-shadow(0 10px 18px rgba(0,0,0,.18))}

/* Intro video (the /start format: muted autoplay + tap for sound) */
.vid{position:relative;margin:10px auto 14px;width:min(92%,420px);aspect-ratio:16/9;border-radius:var(--radius);overflow:hidden;background:#111;border:5px solid #fff;box-shadow:0 10px 30px rgba(0,0,0,.22)}
.vid iframe{position:absolute;inset:0;width:100%;height:100%;border:0}
.unmute{position:absolute;right:10px;bottom:10px;z-index:3;background:rgba(0,0,0,.72);color:#fff;border:0;border-radius:999px;padding:7px 13px;font-size:12.5px;font-weight:800;cursor:pointer}
.unmute:focus-visible{outline:2px solid var(--yellow);outline-offset:2px}

/* Live banner */
.live{margin:0 10px;background:var(--black);border:3px solid var(--red);border-radius:var(--radius);padding:12px 12px 14px;color:#fff;text-align:center;box-shadow:0 10px 24px rgba(227,20,27,.22)}
.live-top{display:flex;align-items:center;justify-content:center;flex-wrap:wrap;gap:6px 8px;font-weight:900;font-size:clamp(12px,3.6vw,15px);letter-spacing:.01em;text-transform:uppercase}
.live-pill{display:inline-flex;align-items:center;gap:4px;background:var(--red);border-radius:999px;padding:3px 10px 3px 8px;font-size:.95em}
.live-pill .ic{font-size:16px}
.live-when{display:flex;align-items:center;justify-content:center;flex-wrap:wrap;gap:4px 12px;margin:8px 0 12px;font-family:"Montserrat",-apple-system,Arial,sans-serif;font-weight:800;font-size:clamp(17px,5vw,23px)}
.live-when span{display:inline-flex;align-items:center;gap:7px;white-space:nowrap}
.live-when .ic{color:var(--yellow);font-size:.95em}
.live-when .sep{width:2px;height:1.1em;background:#fff;opacity:.7}
.live-soon{font-size:clamp(16px,4.8vw,21px)}
.btn-reserve{display:flex;align-items:center;justify-content:center;gap:10px;width:100%;max-width:420px;margin:0 auto;background:linear-gradient(180deg,#ffe25a 0%,var(--yellow) 45%,var(--yellow-2) 100%);color:#121212;text-decoration:none;font-family:"Montserrat",-apple-system,Arial,sans-serif;font-weight:900;font-size:clamp(15px,4.6vw,20px);white-space:nowrap;padding:13px 14px;border-radius:999px;box-shadow:0 6px 0 #c99400,0 12px 22px rgba(0,0,0,.25);transition:transform .1s ease,box-shadow .1s ease,filter .1s ease}
.btn-reserve:hover{filter:brightness(1.05)}
.btn-reserve:active{transform:translateY(3px);box-shadow:0 3px 0 #c99400,0 6px 14px rgba(0,0,0,.25)}
.btn-reserve:focus-visible{outline:3px solid #fff;outline-offset:3px}
.btn-reserve .ic{font-size:1.15em}

/* Countdown (the previous production page's LIVE IN countdown, in the new colours) */
.cd{margin:0 0 14px}
.cd-label{display:flex;align-items:center;justify-content:center;gap:10px;font-weight:900;font-size:12px;letter-spacing:.14em;color:var(--yellow);margin-bottom:8px}
.cd-label::before,.cd-label::after{content:"";flex:1;max-width:60px;height:1px;background:linear-gradient(90deg,transparent,rgba(255,210,31,.7))}
.cd-label::after{transform:scaleX(-1)}
.cd-grid{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;max-width:400px;margin:0 auto}
.cd-box{background:#1d1d1d;border:1px solid #343434;border-radius:12px;padding:9px 2px 7px}
.cd-num{font-family:"Montserrat",-apple-system,Arial,sans-serif;font-weight:900;font-size:clamp(22px,7vw,30px);line-height:1;color:#fff;font-variant-numeric:tabular-nums}
.cd-unit{font-size:11px;font-weight:800;letter-spacing:.08em;color:#bdbdbd;margin-top:5px}

/* Starter bundle */
.bundle{margin:6px 10px 0;background:#fff8dc;border-radius:var(--radius);padding:16px 12px 14px}
.bundle h2{font-size:clamp(22px,6.6vw,30px);text-align:center;margin:0 0 8px}
.bundle-elig{display:block;width:fit-content;max-width:100%;margin:0 auto 12px;background:var(--black);color:#fff;font-weight:800;font-size:clamp(12px,3.5vw,14px);text-align:center;padding:7px 14px;border-radius:999px}
.bundle-elig b{color:var(--yellow)}
.bundle-photo{width:100%;height:auto;border-radius:14px;box-shadow:0 8px 20px rgba(0,0,0,.12);background:#fff}
.bundle-bar{background:var(--red);color:#fff;font-weight:900;text-align:center;border-radius:12px;padding:9px;margin:12px 0 10px;font-size:clamp(13px,3.9vw,16px)}
.bundle-items{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:1fr 1fr;gap:8px}
.bundle-item{display:grid;grid-template-columns:40px 1fr;gap:8px;align-items:center;background:#fff;border-radius:12px;padding:8px;box-shadow:0 3px 10px rgba(0,0,0,.06)}
.bundle-item img{width:40px;height:40px;object-fit:contain}
.bundle-item b{display:block;font-size:13px;line-height:1.15}
.bundle-item span{display:block;font-size:11.5px;color:#555;line-height:1.25;margin-top:2px}
.bundle-item:last-child{grid-column:1/-1;max-width:calc(50% - 4px);justify-self:center;width:100%}

/* Three promises */
.promises{display:grid;grid-template-columns:repeat(3,1fr);margin:16px 10px 12px}
.promise{display:flex;flex-direction:column;align-items:center;text-align:center;gap:6px;padding:2px 6px;font-weight:800;font-size:clamp(13px,3.8vw,16px);line-height:1.1}
.promise+.promise{border-left:2px solid #1d1d1d}
.promise .ic{color:var(--red);font-size:34px}

/* Scams */
.panel{margin:0 10px 12px;border-radius:var(--radius);padding:16px}
.scams{background:var(--pink)}
.scams h2{font-size:clamp(26px,7.6vw,32px);margin:0 0 12px}
.scams h2 .accent{position:relative;display:inline-block}
.scams h2 .accent::after{content:"";position:absolute;left:0;right:0;bottom:-.08em;height:.14em;background:var(--yellow);border-radius:99px;z-index:-1}
.scams h2 .accent{z-index:0}
.scam-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:10px}
.scam-list li{display:grid;grid-template-columns:28px 1fr;gap:10px;align-items:start;font-size:14.5px;color:#262626}
.scam-list b{display:block;color:var(--ink);font-size:15.5px}
.dot{display:flex;align-items:center;justify-content:center;width:28px;height:28px;border-radius:50%;background:var(--red);color:#fff;font-size:16px}

/* Trust */
/* Heading across the top; mascot (left) standing on the bottom edge; checklist (right). */
.trust{background:var(--cream);display:grid;grid-template-columns:40% 1fr;grid-template-areas:"head head" "mascot list";column-gap:8px;row-gap:12px;overflow:hidden;padding-bottom:16px}
.trust-head{grid-area:head;text-align:center;margin:2px 0 0}
.trust-head .t1{display:block;font-size:min(6.1vw,28px);white-space:nowrap}
.trust-head .accent{display:block;font-size:min(6.7vw,31px);margin-top:.06em;white-space:nowrap}
/* Negative margin = the panel's bottom padding, so the mascot meets the bottom edge. */
.trust-mascot{grid-area:mascot;align-self:end;width:calc(100% + 12px);margin:0 0 -16px -12px}
.mascot{display:block;width:100%;height:auto;object-fit:contain;object-position:center bottom}
.trust-list{grid-area:list;align-self:center;list-style:none;margin:0;padding:0 0 6px;display:flex;flex-direction:column;gap:min(3vw,14px)}
.trust-list li{display:grid;grid-template-columns:min(6.6vw,30px) 1fr;gap:min(2.2vw,10px);align-items:center;font-family:"Montserrat",-apple-system,Arial,sans-serif;font-weight:800;font-size:min(4.1vw,19px);line-height:1.12;letter-spacing:-.01em}
.tick{display:flex;align-items:center;justify-content:center;width:min(6.6vw,30px);height:min(6.6vw,30px);border-radius:50%;background:var(--black);color:#fff;font-size:min(3.6vw,16px)}

/* Steps */
.section-title{font-size:clamp(20px,6vw,28px);text-align:center;margin:18px 12px 12px}
.steps{list-style:none;margin:0 10px;padding:0;display:flex;flex-wrap:wrap;justify-content:center;gap:8px}
.steps .step{flex:0 0 calc((100% - 16px)/3)}
.step{position:relative;background:var(--pink);border-radius:14px;padding:22px 6px 10px;text-align:center;font-weight:800;font-size:12.5px;line-height:1.15;margin-top:12px}
.step .num{position:absolute;top:-12px;left:50%;transform:translateX(-50%);width:26px;height:26px;border-radius:50%;background:var(--red);color:#fff;display:flex;align-items:center;justify-content:center;font-size:13px;font-weight:900;border:2px solid #fff}
.step .ic{color:var(--red);font-size:28px;margin:0 auto 6px;display:block}
.steps .arrow-sep{display:none}

/* Families */
.families-sub{text-align:center;margin:-6px 12px 12px;color:#333;font-size:15px}
.families{display:grid;grid-template-columns:repeat(2,1fr);gap:10px;margin:0 auto;padding:0 14px;max-width:560px}
.family{position:relative;aspect-ratio:9/16;border-radius:16px;overflow:hidden;background:#000;box-shadow:0 8px 20px rgba(0,0,0,.2)}
/* The player fills its 9:16 tile exactly (these videos are 9:16), with Vimeo's own controls. */
.family iframe{position:absolute;inset:0;width:100%;height:100%;border:0;display:block}

/* FAQ */
.faq{margin:0 14px;display:flex;flex-direction:column;gap:8px}
.faq details{border:1.5px solid #d9d9d9;border-radius:14px;background:#fff}
.faq summary{list-style:none;cursor:pointer;display:grid;grid-template-columns:24px 1fr 20px;gap:10px;align-items:center;padding:12px 14px;font-weight:800;font-size:15px}
.faq summary::-webkit-details-marker{display:none}
.faq summary:focus-visible{outline:2px solid var(--red);border-radius:14px}
.faq .q{color:var(--red);font-size:24px}
.faq .chev{color:var(--red);font-size:20px;transition:transform .2s ease}
.faq details[open] .chev{transform:rotate(180deg)}
.faq p{margin:0;padding:0 14px 14px 48px;color:var(--gray);font-size:14.5px;line-height:1.5}

/* Final CTA */
.final{position:relative;margin:22px 10px 14px;background:var(--black);border-radius:var(--radius);color:#fff;display:grid;grid-template-columns:36% minmax(0,1fr);align-items:end;overflow:hidden;min-height:180px}
.final img{width:100%;height:auto;align-self:end;margin-bottom:-4px}
.final-copy{padding:16px 14px 16px 4px;text-align:center}
.final h2{font-size:clamp(19px,5.6vw,26px);margin:0 0 6px}
.final h2 .yl{color:var(--yellow);font-style:italic;display:block}
.final p{margin:0 0 12px;font-size:clamp(12.5px,3.6vw,15px);color:#e9e9e9}
.final .btn-reserve{font-size:clamp(12.5px,3.6vw,18px);padding:11px 10px;gap:6px}
/* Don't Want to Wait? - the previous production page's browse option, secondary to registration */
.wait{margin:0 10px 12px;padding:18px 16px 20px;border:2px solid #e9e9e9;border-radius:var(--radius);text-align:center;background:#fff}
.wait h2{font-size:clamp(22px,6.6vw,30px);margin:0 0 8px}
.wait p{margin:0 auto 14px;max-width:36ch;font-size:clamp(14px,3.9vw,16px);color:#333}
.btn-browse{display:flex;align-items:center;justify-content:center;gap:8px;width:100%;max-width:420px;margin:0 auto;background:var(--black);color:#fff;text-decoration:none;font-family:"Montserrat",-apple-system,Arial,sans-serif;font-weight:800;font-size:clamp(14.5px,4.3vw,18px);white-space:nowrap;padding:13px 16px;border-radius:999px;transition:background .1s ease}
.btn-browse:hover{background:#2a2a2a}
.btn-browse:focus-visible{outline:3px solid var(--red);outline-offset:3px}
.foot{text-align:center;padding:4px 16px 28px;font-size:13.5px;color:#777;font-weight:700}

@media (max-width:479px){
  .live-when{flex-direction:column;gap:2px}
  .live-when .sep{display:none}
}
@media (max-width:899px){
  .final .btn-reserve .arrow{display:none}
}
@media (max-width:359px){
  .bundle-items{grid-template-columns:1fr}
  .bundle-item:last-child{max-width:none}
  .final{grid-template-columns:1fr}
  .final img{width:120px;margin:12px auto -4px}
  .final-copy{order:-1;padding:16px 14px 6px}
}
@media (min-width:420px){
  .steps{flex-wrap:nowrap;gap:6px}
  .steps .step{flex:1 1 0;min-width:0}
  .step{font-size:11.5px;padding:22px 4px 10px}
  .step .ic{font-size:24px}
}

/* Desktop */
@media (min-width:900px){
  body{background:#fff}
  .page{max-width:none}
  .top{grid-template-columns:44px 1fr 44px;padding:8px max(24px,calc((100vw - 1120px)/2))}
  .top>span{display:block}
  .brand img{height:56px}
  .main{max-width:1120px;margin:0 auto;padding:0 24px}
  .hero-band{display:grid;grid-template-columns:1.1fr 1fr;gap:32px;align-items:center;padding:28px 0 10px}
  .hero{padding:0}
  .hero h1 .h-big{font-size:58px}
  .hero h1 .h-mid{font-size:37px}
  .hero h1 .h-red{font-size:56px}
  .hero-sub{font-size:19px;max-width:40ch}
  .hero-pup{width:37%;margin:0 -6px 0 8px}
  .vid{width:100%;max-width:none;margin:0}
  .live{margin:18px 0 0;padding:16px 20px 18px}
  .live-top{font-size:17px}
  .live-when{font-size:28px}
  .btn-reserve{font-size:21px;max-width:460px}
  .promises{margin:26px auto 18px;max-width:820px}
  .promise{font-size:18px}
  .promise .ic{font-size:40px}
  .duo{display:grid;grid-template-columns:1fr 1fr;gap:18px}
  .panel{margin:0 0 18px;padding:22px}
  .scams h2{font-size:34px}
  .scam-list li{font-size:15.5px}
  .trust{padding-bottom:22px;grid-template-columns:40% 1fr;column-gap:14px}
  .trust-head .t1{font-size:28px}
  .trust-head .accent{font-size:31px}
  .trust-mascot{width:calc(100% + 14px);margin:0 0 -22px -14px}
  .trust-list{gap:14px}
  .trust-list li{font-size:19px;grid-template-columns:32px 1fr}
  .tick{width:32px;height:32px;font-size:17px}
  .section-title{font-size:34px;margin:28px 0 16px}
  .steps{margin:0;gap:14px}
  .step{font-size:15px;padding:30px 10px 16px}
  .step .ic{font-size:34px}
  .bundle{margin:26px 0 0;padding:26px;display:grid;grid-template-columns:1fr 1fr;gap:12px 28px;align-items:center}
  .bundle h2,.bundle-elig{grid-column:1/-1}
  .bundle h2{font-size:34px}
  .bundle-elig{font-size:15px}
  .bundle-bar{margin-top:0}
  .bundle-item b{font-size:14.5px}
  .bundle-item span{font-size:12.5px}
  .cd-num{font-size:34px}
  .families-sub{font-size:17px}
  .families{gap:16px;max-width:540px}
  .faq{max-width:780px;margin:0 auto}
  .faq summary{font-size:17px}
  .final{margin:30px auto 18px;max-width:900px;grid-template-columns:30% minmax(0,1fr);min-height:230px}
  .final h2{font-size:32px}
  .final p{font-size:17px}
  .final-copy{padding:24px 30px}
  .wait{max-width:900px;margin:0 auto 18px;padding:26px}
  .wait h2{font-size:32px}
  .wait p{font-size:17px}
}
@media (prefers-reduced-motion:reduce){*{transition:none!important}}
`;

const SCRIPT = `<script>
(function () {
  'use strict';
  // Close the menu after choosing a link.
  try {
    var menu = document.getElementById('pypl-menu');
    if (menu) menu.addEventListener('click', function (e) { if (e.target && e.target.closest && e.target.closest('a')) menu.removeAttribute('open'); });
  } catch (e) {}

  // Intro video: autoplays muted; real tap-for-sound via the Vimeo Player postMessage API (as on /start).
  try {
    var iframe = document.getElementById('pypl-intro-video');
    var btn = document.getElementById('pypl-unmute');
    var muted = true;
    var post = function (method, value) {
      if (iframe && iframe.contentWindow) iframe.contentWindow.postMessage(JSON.stringify({ method: method, value: value }), '*');
    };
    window.addEventListener('message', function (event) {
      if (typeof event.data !== 'string') return;
      var data; try { data = JSON.parse(event.data); } catch (e) { return; }
      if (data.event === 'ready') post('setVolume', 0);
    });
    if (btn) btn.addEventListener('click', function () {
      muted = !muted;
      post('setVolume', muted ? 0 : 1);
      btn.textContent = muted ? '\\uD83D\\uDD07 Tap for sound' : '\\uD83D\\uDD0A Sound on';
      btn.setAttribute('aria-pressed', muted ? 'false' : 'true');
    });
  } catch (e) {}

  // Countdown to the showcase (the previous production page's countdown).
  try {
    var cd = document.getElementById('pypl-countdown');
    var target = cd ? Date.parse(cd.getAttribute('data-target') || '') : NaN;
    if (cd && !isNaN(target)) {
      var ids = ['pypl-cd-days', 'pypl-cd-hrs', 'pypl-cd-min', 'pypl-cd-sec'];
      var els = ids.map(function (id) { return document.getElementById(id); });
      var pad = function (n) { return n < 10 ? '0' + n : String(n); };
      var tick = function () {
        var diff = target - Date.now();
        var s = diff > 0 ? Math.floor(diff / 1000) : 0;
        var v = [Math.floor(s / 86400), Math.floor((s % 86400) / 3600), Math.floor((s % 3600) / 60), s % 60];
        for (var i = 0; i < 4; i++) if (els[i]) els[i].textContent = pad(v[i]);
        if (s <= 0 && timer) clearInterval(timer);
      };
      var timer = null;
      tick();
      timer = setInterval(tick, 1000);
    }
  } catch (e) {}
})();
</script>`;

export interface WebinarPageParts {
  showAt: string | null;
  /** <head> contents: meta tags plus the Meta Pixel script. */
  head: string;
  /** Scripts for the end of <body> (landing visitor tracking). */
  bodyEnd: string;
}

export function webinarPageHtml({ showAt, head, bodyEnd, now = new Date() }: WebinarPageParts & { now?: Date }): string {
  const when = formatShowcase(showAt);
  const pad = (n: number) => String(n).padStart(2, "0");
  const countdown = when
    ? (() => {
        const v = countdownParts(when.iso, now);
        const box = (id: string, n: number, unit: string) =>
          `<div class="cd-box"><div class="cd-num" id="${id}">${pad(n)}</div><div class="cd-unit">${unit}</div></div>`;
        return (
          `<div class="cd" id="pypl-countdown" data-target="${when.iso}" role="timer" aria-label="Time until the live showcase">` +
          `<div class="cd-label">LIVE IN</div><div class="cd-grid">` +
          box("pypl-cd-days", v[0], "DAYS") + box("pypl-cd-hrs", v[1], "HRS") + box("pypl-cd-min", v[2], "MIN") + box("pypl-cd-sec", v[3], "SEC") +
          `</div></div>`
        );
      })()
    : "";
  const whenHtml = when
    ? `<div class="live-when"><span>${I.calendar}${esc(when.date)}</span><i class="sep" aria-hidden="true"></i><span>${I.clock}${esc(when.time)}</span></div>`
    : `<div class="live-when live-soon"><span>${I.calendar}Next date announced soon</span></div>`;

  const mascot = `<img class="mascot" src="${TRUST_MASCOT.src}" alt="${esc(TRUST_MASCOT.alt)}" width="${TRUST_MASCOT.width}" height="${TRUST_MASCOT.height}" loading="lazy">`;

  const bundle =
    `<section class="bundle" id="bundle"><h2 class="display">Complimentary Puppy <span class="accent">Starter Bundle.</span></h2>` +
    `<span class="bundle-elig">Included <b>free</b> with qualifying full-price puppy purchases</span>` +
    `<img class="bundle-photo" src="/pypl/bundle/bundle-photo.webp" alt="The Puppy Starter Bundle: crate, food, bowls, training pads, potty bags and records" width="900" height="675" loading="lazy">` +
    `<div><div class="bundle-bar">Every qualifying purchase includes:</div><ul class="bundle-items">` +
    BUNDLE_ITEMS.map(([file, title, text]) => `<li class="bundle-item"><img src="/pypl/bundle/${file}.webp" alt="" width="40" height="40" loading="lazy"><div><b>${esc(title)}</b><span>${esc(text)}</span></div></li>`).join("") +
    `</ul></div></section>`;

  const steps = STEPS.map(
    ([icon, label], i) => `<li class="step"><span class="num">${i + 1}</span>${I[icon]}${esc(label)}</li>`
  ).join("");

  const families = CUSTOMER_VIDEO_IDS.map(
    (id, i) =>
      `<div class="family"><iframe src="https://player.vimeo.com/video/${id}?title=0&amp;byline=0&amp;portrait=0&amp;dnt=1" allow="autoplay; fullscreen; picture-in-picture; clipboard-write; encrypted-media; web-share" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen loading="lazy" title="Real Puppy Plugs customer delivery video ${i + 1}"></iframe></div>`
  ).join("");

  const faq = FAQ.map(
    ([q, a]) => `<details><summary>${I.question}<span>${esc(q)}</span>${I.chevron}</summary><p>${esc(a)}</p></details>`
  ).join("");

  return (
    `<!DOCTYPE html><html lang="en"><head>${head}` +
    `<link rel="preload" href="/pypl/fonts/montserrat-latin.woff2" as="font" type="font/woff2" crossorigin>` +
    `<link rel="preload" href="/pypl/hero-yorkie.webp" as="image">` +
    `<style>${CSS}</style></head><body><div class="page">` +
    // Header
    `<header class="top">` +
    `<details class="menu" id="pypl-menu"><summary aria-label="Menu">${I.menu}</summary><nav aria-label="Page">` +
    `<a href="#showcase">Next Live Showcase</a><a href="#scams">Puppy Scams to Avoid</a><a href="#how">What Happens During the Show</a>` +
    `<a href="#bundle">Starter Bundle</a><a href="#families">Real Families</a><a href="#faq">FAQ</a>` +
    `<a class="menu-reserve" href="${REGISTRATION_URL}">Reserve Your Free Spot</a></nav></details>` +
    `<a class="brand" href="#top" aria-label="Pick Your Puppy Live"><img src="/pypl/pypl-logo-horizontal.webp" alt="Pick Your Puppy Live" width="960" height="200"></a>` +
    `<span aria-hidden="true"></span>` +
    `</header>` +
    `<main class="main" id="top">` +
    // Hero + video + live banner
    `<div class="hero-band"><div>` +
    `<section class="hero"><img class="hero-pup" src="/pypl/hero-yorkie.webp" alt="Yorkie puppy lying down, looking at the camera" width="560" height="527">` +
    `<h1 class="display"><span class="h-big">Meet Your</span> <span class="h-big">Next Puppy</span> <span class="h-mid">Before You Ever</span> <span class="h-red accent">Leave Your Home.</span></h1>` +
    `<p class="hero-sub">Real puppies. Live interactions. A safer, more transparent way to buy a puppy online.</p></section>` +
    `</div><div>` +
    `<div class="vid"><iframe id="pypl-intro-video" src="https://player.vimeo.com/video/${INTRO_VIDEO_ID}?title=0&amp;byline=0&amp;portrait=0&amp;autoplay=1&amp;muted=1" width="1920" height="1080" allow="autoplay; fullscreen; picture-in-picture; clipboard-write; encrypted-media; web-share" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen title="Pick Your Puppy Live introduction video"></iframe>` +
    `<button type="button" class="unmute" id="pypl-unmute" aria-pressed="false">&#x1F507; Tap for sound</button></div>` +
    `</div></div>` +
    `<section class="live" id="showcase" aria-label="Next live puppy showcase">` +
    `<div class="live-top"><span class="live-pill">${I.live}LIVE</span><span>Our Next Live Puppy Showcase</span></div>` +
    whenHtml +
    countdown +
    reserveButton("") +
    `</section>` +
    `<div class="promises"><div class="promise">${I.camera}Meet Puppies Live</div><div class="promise">${I.chat}Ask Questions</div><div class="promise">${I.shield}Buy With Confidence</div></div>` +
    // Scams + trust
    `<div class="duo">` +
    `<section class="panel scams" id="scams"><h2 class="display">Don’t Fall for These 3 <span class="accent">Puppy Scams.</span></h2><ul class="scam-list">` +
    SCAMS.map((s) => `<li><span class="dot">${I.check}</span><span><b>${esc(s.title)}</b>${esc(s.text)}</span></li>`).join("") +
    `</ul></section>` +
    `<section class="panel trust"><h2 class="display trust-head"><span class="t1">That’s Why We Created</span> <span class="accent">Pick Your Puppy Live.</span></h2>` +
    `<div class="trust-mascot">${mascot}</div><ul class="trust-list">` +
    TRUST_POINTS.map((t) => `<li><span class="tick">${I.check}</span><span>${esc(t)}</span></li>`).join("") +
    `</ul></section>` +
    `</div>` +
    // Steps
    `<section id="how"><h2 class="display section-title">What Happens During the <span class="accent">Live Show?</span></h2><ol class="steps">${steps}</ol></section>` +
    // Starter bundle
    bundle +
    // Families
    `<section id="families"><h2 class="display section-title">Real Puppies. <span class="accent">Real Families.</span></h2>` +
    `<p class="families-sub">See some of our puppies meeting their new families.</p><div class="families" id="pypl-families">${families}</div></section>` +
    // FAQ
    `<section id="faq"><h2 class="display section-title">Frequently Asked <span class="accent">Questions</span></h2><div class="faq">${faq}</div></section>` +
    // Final CTA
    `<section class="final"><img src="/pypl/cta-puppy.webp" alt="Fluffy puppy" width="282" height="370" loading="lazy">` +
    `<div class="final-copy"><h2 class="display">Your Next Best Friend <span class="yl">Could Be Waiting.</span></h2>` +
    `<p>Join us for our next live puppy showcase.</p>${reserveButton("")}</div></section>` +
    // Don't Want to Wait? (the only browse link on the page)
    `<section class="wait" aria-labelledby="pypl-wait-title"><h2 class="display" id="pypl-wait-title">Don’t Want to <span class="accent">Wait?</span></h2>` +
    `<p>Already ready to bring a puppy home? Browse our currently available puppies without waiting for the next live showcase.</p>` +
    `<a class="btn-browse" href="${BROWSE_URL}">Browse Available Puppies ${I.arrow}</a></section>` +
    `<footer class="foot">ThePuppyPlugs.com</footer>` +
    `</main></div>${SCRIPT}${bodyEnd}</body></html>`
  );
}
