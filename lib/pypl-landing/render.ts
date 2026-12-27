import { START_PAGE_SOURCE } from "./sources.generated";
import { REGISTRATION_URL, webinarPageHtml } from "./webinarPage";
import { metaPixelLandingScript } from "../meta-pixel/landing";
import { landingVisitorTrackingScript } from "./visitorTracking";

/**
 * Pick Your Puppy Live landing pages, served by this app as standalone HTML
 * documents (outside the Puppy Plugs site layout).
 *
 *   "/"      the live showcase registration page - redesigned 2026-12, see
 *            ./webinarPage.ts (the recovered GHL original is kept in
 *            pypl-landing/original/ for reference)
 *   "/start" the evergreen sales page, recovered from the expired GHL funnel.
 *            Its custom code is used verbatim; GHL's page wrapper (and the
 *            CSS that styled it) is reproduced so spacing matches the live
 *            page, and the share image, background texture and favicon are
 *            self-hosted.
 *
 * Both pages carry the Meta Pixel (PageView, Reserve-button clicks,
 * UTM/fbclid forwarding to the registration page) - see
 * lib/meta-pixel/landing.ts. "/" also carries the landing visitor tracking
 * (./visitorTracking.ts); /start's custom code has its own copy.
 */

const SITE_URL = "https://thepuppyplugs.com";

export const PYPL_REGISTRATION_URL = REGISTRATION_URL;

/** The countdown copy says "ET", so the date/time is always shown in Eastern. */
const DISPLAY_TIME_ZONE = "America/New_York";

// ---------------------------------------------------------------------------
// GHL page wrapper
// ---------------------------------------------------------------------------

type GhlIds = { section: string; row: string; col: string; code: string };

/**
 * The CSS GHL applied around the custom-code element, copied from the live
 * pages (2026-12-06). Only rules that match elements on these pages are kept:
 * the page's own section/row/column spacing, GHL's base element resets, and
 * the fixed background layer (white + 30% texture) behind the page.
 */
function ghlCss(ids: GhlIds): string {
  const { section, row, col, code } = ids;
  return `:root{--white:#ffffff;--black:#000000;--transparent:transparent;--sticky-header-height:0px}
.bg-fixed,.bg-fixed::before{bottom:0;top:0;left:0;right:0;position:fixed}.bg-fixed::before{content:"";opacity:.3}.bg-fixed{overflow:auto;background-color:var(--white)}
.hl_page-preview--content .${col},.hl_page-preview--content .${row},.hl_page-preview--content .${section}{box-shadow:none;padding:20px 0;margin:0;background-color:var(--transparent);backdrop-filter:none;border-color:var(--black);border-width:0;border-style:none;border-radius:0}.hl_page-preview--content .${col},.hl_page-preview--content .${row}{margin:0 auto;padding:10px 5px;width:100%}.hl_page-preview--content .${col}{margin:0}.hl_page-preview--content .${code}{margin:0;width:auto;height:auto}#${section}>.inner{max-width:1170px}#${col}>.inner{flex-direction:column;justify-content:center;align-items:inherit;flex-wrap:nowrap}
.bg-fixed::before{background:url(/pypl/bg-texture.webp)!important}
[id]{scroll-margin-top:var(--sticky-header-height)}@media(min-width:768px){body{padding-top:0}}body{margin:0;-webkit-font-smoothing:antialiased}img{border-style:none;vertical-align:middle}.bg-fixed{z-index:-1}button,input,optgroup,select,textarea{border-radius:unset;font-family:unset;font-size:unset;line-height:unset;margin:unset;text-transform:unset}body{font-weight:unset!important;line-height:unset!important;-moz-osx-font-smoothing:grayscale;word-wrap:break-word}*,:after,:before{box-sizing:border-box}
h1,h2,h3,h4,h5,h6{font-weight:500;margin:unset}p{margin:unset}h1:empty:after,h2:empty:after,h3:empty:after,h4:empty:after,h5:empty:after,h6:empty:after,p:empty:after{content:"\\a0"}h1:has(>br:last-child):not(:has(>br:nth-of-type(2))):after,h2:has(>br:last-child):not(:has(>br:nth-of-type(2))):after,h3:has(>br:last-child):not(:has(>br:nth-of-type(2))):after,h4:has(>br:last-child):not(:has(>br:nth-of-type(2))):after,h5:has(>br:last-child):not(:has(>br:nth-of-type(2))):after,h6:has(>br:last-child):not(:has(>br:nth-of-type(2))):after,p:has(>br:last-child):not(:has(>br:nth-of-type(2))):after{content:"\\a";white-space:pre}
.c-section>.inner{display:flex;flex-direction:column;justify-content:center;margin:auto;z-index:2}.c-row>.inner{display:flex;width:100%}.c-column>.inner{display:flex;flex-direction:column;height:100%;justify-content:inherit;width:100%!important}.c-wrapper{position:relative}.c-column{flex:1}.c-column,.c-row{position:relative}
@media only screen and (max-width:767px){.c-row>.inner{flex-direction:column}.c-column,.c-row{width:100%!important}.c-column,.c-column>.inner,.c-row>.inner,.c-section,.c-section>.inner{padding-left:0!important;padding-right:0!important}.c-column,.c-column>.inner,.c-row{margin-left:0!important;margin-right:0!important}.c-row{padding-left:10px!important;padding-right:10px!important}}
.c-column{flex:1 1 auto!important}.c-row>.inner{display:flex;width:100%}.c-section>.inner{margin-left:auto;margin-right:auto;max-width:1170px;width:100%}.c-column{padding-left:15px;padding-right:15px}.row-align-center{margin:0 auto}`;
}

const escapeAttr = (value: string) => value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

type HeadMeta = {
  /** Sets <title> plus the title / og:title meta tags (as GHL did on /start). */
  title?: string;
  /** Sets only the browser-tab <title>, leaving share metadata unchanged. */
  tabTitle?: string;
  description?: string;
  image: string;
};

function headTags({ title, tabTitle, description, image }: HeadMeta): string {
  const img = escapeAttr(`${SITE_URL}${image}`);
  const tags: string[] = ['<meta charset="utf-8">', '<meta name="viewport" content="width=device-width, initial-scale=1">'];
  if (tabTitle) tags.push(`<title>${escapeAttr(tabTitle)}</title>`);
  if (title) {
    const t = escapeAttr(title);
    tags.push(`<title>${t}</title>`, `<meta name="title" content="${t}">`, `<meta property="og:title" content="${t}">`);
  }
  if (description) {
    const d = escapeAttr(description);
    tags.push(`<meta name="description" content="${d}">`, `<meta property="og:description" content="${d}">`);
  }
  tags.push(
    `<meta name="image" content="${img}">`,
    `<meta property="og:image" content="${img}">`,
    '<meta name="twitter:card" content="summary_large_image">',
    `<meta name="twitter:image" content="${img}">`,
    '<meta property="og:type" content="website">',
    '<meta property="twitter:type" content="website">',
    '<link rel="icon" href="/logo-icon.png" type="image/png">',
  );
  return tags.join("");
}

function ghlDocument(meta: HeadMeta, ids: GhlIds, customCode: string, bodyEnd = ""): string {
  const { section, row, col, code } = ids;
  return (
    `<!DOCTYPE html><html lang="en"><head>${headTags(meta)}${metaPixelLandingScript()}<style>${ghlCss(ids)}</style></head>` +
    `<body><div class="none bg-fixed"></div>` +
    `<div id="preview-container" class="preview-container hl_page-preview--content">` +
    `<div id="${section}" class="fullSection c-section c-wrapper ${section}"><div class="inner">` +
    `<div id="${row}" class="row-align-center c-row c-wrapper ${row}"><div class="inner">` +
    `<div id="${col}" class="c-column c-wrapper ${col}"><div class="vertical inner">` +
    `<div id="${code}" class="c-custom-code c-wrapper ${code}"><span></span>` +
    `<div id="${code}__custom-code" class="custom-code-container c${code}">${customCode}</div>` +
    `</div></div></div></div></div></div></div></div>${bodyEnd}</body></html>`
  );
}

// ---------------------------------------------------------------------------
// Webinar page ("/")
// ---------------------------------------------------------------------------

/** [year, monthIndex, day, hour, minute] of the instant, in Eastern time. */
export function easternParts(date: Date): [number, number, number, number, number] {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: DISPLAY_TIME_ZONE,
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    hourCycle: "h23",
  }).formatToParts(date);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return [get("year"), get("month") - 1, get("day"), get("hour") % 24, get("minute")];
}

/**
 * The live showcase registration page (2026-12 redesign - see
 * ./webinarPage.ts). It replaces the recovered GHL page; the original code
 * stays in pypl-landing/original/ for reference.
 *
 * @param showAt ISO timestamp from events.show_at, shown in Eastern time.
 *               When null (no event row), the page says the next date is
 *               coming soon.
 */
export function renderWebinarPage(showAt: string | null): string {
  return webinarPageHtml({
    showAt,
    head:
      headTags({
        tabTitle: "Pick Your Puppy Live | The Puppy Plugs",
        description: "Meet real puppies live, ask questions in real time, and buy with confidence. Reserve your free spot for our next live puppy showcase.",
        image: "/pypl/og-webinar.png",
      }) + metaPixelLandingScript(),
    bodyEnd: landingVisitorTrackingScript(),
  });
}

// ---------------------------------------------------------------------------
// Evergreen sales page ("/start")
// ---------------------------------------------------------------------------

const START_IDS: GhlIds = {
  section: "section-etBs1kHuS",
  row: "row-380-ppl3q0",
  col: "col-_7vOQHikB8",
  code: "custom-code-2gpL1BL2Gw",
};

const START_TITLE = "The Puppy Plugs | A Better Way To Buy A Puppy Online";
const START_DESCRIPTION =
  "Find your puppy with The Puppy Plugs. Browse available puppies or use our Puppy Finder service. Pickup and delivery options available.";

export function renderStartPage(): string {
  return ghlDocument(
    { title: START_TITLE, description: START_DESCRIPTION, image: "/pypl/og-start.png" },
    START_IDS,
    START_PAGE_SOURCE,
  );
}
