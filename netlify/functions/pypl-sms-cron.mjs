// Netlify scheduled function: every 5 minutes, ask the app to send any Pick
// Your Puppy Live registrations not yet on the Roezan event, and retry
// failures. All logic lives in the app (app/api/cron/pypl-sms); this only
// triggers it. It does nothing until ROEZAN_API_KEY is set and
// ROEZAN_SYNC_ENABLED=true. Netlify runs scheduled functions on published
// production deploys only.
//
// URL is set by Netlify (the site's primary URL). CRON_SECRET is a secret
// environment variable; it is sent as a bearer token and never logged.

export default async () => {
  const base = process.env.URL;
  const secret = process.env.CRON_SECRET;
  if (!base || !secret) {
    console.error("[pypl-sms-cron] URL or CRON_SECRET is not set; skipping");
    return;
  }
  try {
    const res = await fetch(`${base}/api/cron/pypl-sms`, {
      method: "POST",
      headers: { Authorization: `Bearer ${secret}` },
    });
    const body = await res.text();
    console.log(`[pypl-sms-cron] ${res.status} ${body.slice(0, 800)}`);
  } catch (err) {
    console.error(`[pypl-sms-cron] request failed: ${err instanceof Error ? err.message : "unknown"}`);
  }
};

export const config = {
  schedule: "*/5 * * * *",
};
