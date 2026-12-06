# Pick Your Puppy Live landing pages (recovered from GHL)

The two pickyourpuppylive.com pages, rebuilt from the GHL funnel after the
subscription lapsed. They are served by this app as standalone documents
(outside the Puppy Plugs site layout):

| Route        | Original                          |
|--------------|-----------------------------------|
| `/pypl`       | https://pickyourpuppylive.com/      |
| `/pypl/start` | https://pickyourpuppylive.com/start |

## Folders

- `original/`: untouched page code. Don't edit these files.
  - `webinar-page.html`: the custom code of the live "/" page (byte-identical to the live page, checked 2026-12-06)
  - `start-page.html`: the "/start" custom code, before the analytics script was added
  - `start-page-live.html`: the "/start" custom code as live, including the Puppy Plugs analytics script. This is the version that is served.
- The full HTML that GHL served for both pages on 2026-12-06 is kept outside
  the repo, in `Desktop/Pick Your Puppy Live/ghl-archive-2026-12-06/`. It's
  reference only and not tracked by Git, because it contains GHL account
  identifiers that Netlify's secrets scanner flags. `ghl-live-snapshot/` is
  in `.gitignore`.
- `embed.mjs`: copies `original/` into `lib/pypl-landing/sources.generated.ts`, so the pages are bundled with the server code.

## Where the edits are

All edits are in `lib/pypl-landing/render.ts`, applied when the page is served:

- The 4 "Reserve Your Free Seat" buttons link to `https://thepuppyplugs.com/inquire?type=pypl`.
- The event date comes from the `events` record (`show_at`). The date and time are always shown in Eastern time, and the countdown targets the exact show time.
- GHL's page wrapper and its CSS are reproduced so the spacing matches the live pages.
- The share images, background texture and favicon are served from `public/pypl/` and `/logo-icon.png`, not from GHL.

If anything in `original/` changes, run `node pypl-landing/embed.mjs`.
