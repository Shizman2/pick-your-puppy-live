/**
 * pickyourpuppylive.com is attached to this same Netlify site as a domain
 * alias. These host-matched rules apply ONLY to that domain (and its www);
 * requests for thepuppyplugs.com never match them.
 *   /       -> the webinar page (/pypl)
 *   /start  -> the evergreen sales page (/pypl/start)
 * Old GHL funnel links are redirected; everything else on that domain goes
 * to the webinar page, except the few assets the two pages load.
 */
const PYPL_HOST = [{ type: "host", value: "pickyourpuppylive.com" }];
const PYPL_WWW_HOST = [{ type: "host", value: "www.pickyourpuppylive.com" }];
// The pages' own images and fonts under /pypl/ (one optional subfolder, e.g.
// /pypl/fonts/), plus the favicon. /pypl/start is a page, not an asset, and
// never matches (no file extension).
const PYPL_ASSETS = "pypl/(?:[a-z0-9-]+/)?[a-z0-9-]+\\.(?:png|webp|jpg|woff2)$|logo-icon\\.png$";

const pyplRedirects = [
  { source: "/:path*", has: PYPL_WWW_HOST, destination: "https://pickyourpuppylive.com/:path*", permanent: true },
  { source: "/registration", has: PYPL_HOST, destination: "https://thepuppyplugs.com/inquire?type=pypl", permanent: false },
  { source: "/privacy-policy", has: PYPL_HOST, destination: "https://thepuppyplugs.com/privacy", permanent: false },
  { source: "/terms-of-service", has: PYPL_HOST, destination: "https://thepuppyplugs.com/terms", permanent: false },
  { source: "/puppy-deposit-page", has: PYPL_HOST, destination: "https://thepuppyplugs.com/puppies", permanent: false },
  {
    source: `/:path((?!start$|${PYPL_ASSETS}).+)`,
    has: PYPL_HOST,
    destination: "https://pickyourpuppylive.com/",
    permanent: false,
  },
];

/** @type {import('next').NextConfig} */
const nextConfig = {
  experimental: {
    serverActions: {
      // Next.js defaults this to 1MB, which silently rejects most
      // real phone photos (commonly 2-8MB). Raised to 10MB to cover
      // puppy photo uploads with real headroom.
      bodySizeLimit: "10mb",
    },
  },
  async redirects() {
    return [
      ...pyplRedirects,
      // The Happy Homes page was removed from the site. Redirect old
      // links/bookmarks to the homepage instead of 404ing. (/about is a page
      // again: app/(public)/about.)
      { source: "/sold", destination: "/", permanent: false },
    ];
  },
  async rewrites() {
    return {
      beforeFiles: [
        { source: "/", has: PYPL_HOST, destination: "/pypl" },
        { source: "/start", has: PYPL_HOST, destination: "/pypl/start" },
      ],
    };
  },
};

module.exports = nextConfig;
