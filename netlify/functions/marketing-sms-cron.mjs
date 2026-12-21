// Netlify scheduled function: every 5 minutes, ask the app to finish any
// Offers & Puppy Updates work (subscribe to the "Puppy Plugs Marketing" Roezan
// list, send the one marketing opt-in confirmation) and retry failures. All logic lives in the app
// (app/api/cron/marketing-sms); this only triggers it. It does nothing
// until ROEZAN_API_KEY is set and MARKETING_SMS_ENABLED=true. Netlify runs
// scheduled functions on published production deploys only.
//
// URL is set by Netlify (the site's primary URL). CRON_SECRET is a secret
// environment variable; it is sent as a bearer token and never logged.

export default async () => {
  const base = process.env.URL;
  const secret = process.env.CRON_SECRET;
  if (!base || !secret) {
    console.error("[marketing-sms-cron] URL or CRON_SECRET is not set; skipping");
    return;
  }
  try {
    const res = await fetch(`${base}/api/cron/marketing-sms`, {
      method: "POST",
      headers: { Authorization: `Bearer ${secret}` },
    });
    const body = await res.text();
    console.log(`[marketing-sms-cron] ${res.status} ${body.slice(0, 800)}`);
  } catch (err) {
    console.error(`[marketing-sms-cron] request failed: ${err instanceof Error ? err.message : "unknown"}`);
  }
};

export const config = {
  schedule: "*/5 * * * *",
};
