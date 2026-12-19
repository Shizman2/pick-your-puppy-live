import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Unsubscribe – ThePuppyPlugs.com",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

/**
 * Unsubscribe from Pick Your Puppy Live invitation emails. Opening this page
 * changes nothing (email security scanners open every link); the button
 * does. Mail apps' one-click unsubscribe posts to /api/unsubscribe directly.
 */
export default function UnsubscribePage({ searchParams }: { searchParams: { t?: string; done?: string; error?: string } }) {
  const token = typeof searchParams.t === "string" ? searchParams.t.slice(0, 100) : "";
  const box: React.CSSProperties = { maxWidth: 520, margin: "56px auto", padding: "28px 24px", background: "#fff", border: "1px solid #e7ebf3", borderRadius: 16, textAlign: "center" };
  const button: React.CSSProperties = { display: "inline-block", marginTop: 18, padding: "13px 22px", borderRadius: 12, border: 0, background: "#16213a", color: "#fff", fontSize: 16, fontWeight: 800, cursor: "pointer" };

  if (searchParams.done === "1") {
    return (
      <main style={{ padding: "0 16px" }}>
        <div style={box}>
          <h1 style={{ fontSize: 24, fontWeight: 800, margin: "0 0 10px" }}>You&apos;re unsubscribed</h1>
          <p style={{ margin: 0, lineHeight: 1.5 }}>
            You won&apos;t get any more invitation emails from The Puppy Plugs. If you already registered for a show, you&apos;ll still get your
            registration confirmation and show reminders.
          </p>
        </div>
      </main>
    );
  }

  return (
    <main style={{ padding: "0 16px" }}>
      <div style={box}>
        <h1 style={{ fontSize: 24, fontWeight: 800, margin: "0 0 10px" }}>Unsubscribe from invitations</h1>
        {searchParams.error === "1" ? (
          <p style={{ margin: 0, lineHeight: 1.5, color: "#b42318" }}>
            Something went wrong and you were not unsubscribed yet. Please try again, or reply to any of our emails and we&apos;ll remove you.
          </p>
        ) : (
          <p style={{ margin: 0, lineHeight: 1.5 }}>Stop receiving Pick Your Puppy Live invitation emails from The Puppy Plugs?</p>
        )}
        {token ? (
          <form method="post" action={`/api/unsubscribe?t=${encodeURIComponent(token)}&from=page`}>
            <button type="submit" style={button}>
              Unsubscribe
            </button>
          </form>
        ) : (
          <p style={{ marginTop: 14, color: "#5b6472" }}>This link is incomplete. Please use the unsubscribe link in the email you received.</p>
        )}
      </div>
    </main>
  );
}
