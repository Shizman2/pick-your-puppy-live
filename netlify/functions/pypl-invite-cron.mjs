// Netlify scheduled function: every 5 minutes, ask the app to send Invite to
// Showcase invitations that are still waiting (daily room or time budget)
// and retry failures. All logic lives in the app (app/api/cron/pypl-invites);
// this only triggers it. It never creates invitations. Netlify runs scheduled
// functions on published production deploys only.
//
// URL is set by Netlify (the site's primary URL). CRON_SECRET is a secret
// environment variable; it is sent as a bearer token and never logged.

export default async () => {
  const base = process.env.URL;
  const secret = process.env.CRON_SECRET;
  if (!base || !secret) {
    console.error("[pypl-invite-cron] URL or CRON_SECRET is not set; skipping");
    return;
  }
  try {
    const res = await fetch(`${base}/api/cron/pypl-invites`, {
      method: "POST",
      headers: { Authorization: `Bearer ${secret}` },
    });
    const body = await res.text();
    console.log(`[pypl-invite-cron] ${res.status} ${body.slice(0, 800)}`);
  } catch (err) {
    console.error(`[pypl-invite-cron] request failed: ${err instanceof Error ? err.message : "unknown"}`);
  }
};

export const config = {
  schedule: "*/5 * * * *",
};
