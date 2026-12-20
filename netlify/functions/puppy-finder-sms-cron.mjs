// Netlify scheduled function: every 5 minutes, ask the app to finish any
// Puppy Finder text work (subscribe to the "Puppy Finder" Roezan list, send
// the one confirmation text) and retry failures. All logic lives in the app
// (app/api/cron/puppy-finder-sms); this only triggers it. It does nothing
// until ROEZAN_API_KEY is set and PUPPY_FINDER_SMS_ENABLED=true. Netlify runs
// scheduled functions on published production deploys only.
//
// URL is set by Netlify (the site's primary URL). CRON_SECRET is a secret
// environment variable; it is sent as a bearer token and never logged.

export default async () => {
  const base = process.env.URL;
  const secret = process.env.CRON_SECRET;
  if (!base || !secret) {
    console.error("[puppy-finder-sms-cron] URL or CRON_SECRET is not set; skipping");
    return;
  }
  try {
    const res = await fetch(`${base}/api/cron/puppy-finder-sms`, {
      method: "POST",
      headers: { Authorization: `Bearer ${secret}` },
    });
    const body = await res.text();
    console.log(`[puppy-finder-sms-cron] ${res.status} ${body.slice(0, 800)}`);
  } catch (err) {
    console.error(`[puppy-finder-sms-cron] request failed: ${err instanceof Error ? err.message : "unknown"}`);
  }
};

export const config = {
  schedule: "*/5 * * * *",
};
