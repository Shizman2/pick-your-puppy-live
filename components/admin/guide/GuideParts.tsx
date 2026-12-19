"use client";

import { guideTokens, type GuideShow } from "../../../lib/opsGuide/guides";

const STATUS_LABEL: Record<string, string> = { published: "Published", draft: "Draft", unpublished: "Unpublished" };

/** One line about the current show: date, published state, Roezan list. No secrets. */
export function ShowStatus({ show }: { show: GuideShow }) {
  if (!show.showAt) {
    return (
      <p className="guide-show warn">
        No showcase is set up yet. Start with <a href="/admin">Pick Your Puppy Live</a>.
      </p>
    );
  }
  const t = guideTokens(show);
  const past = new Date(show.showAt).getTime() < Date.now();
  return (
    <p className={`guide-show${past ? " warn" : ""}`}>
      <span>
        <strong>Current showcase:</strong> {t.show_date}
        {past ? " (already started; set the next date in Weekly Live Showcase Setup)" : ""}
      </span>
      <span>
        {STATUS_LABEL[show.status || ""] || "Unknown status"} · Roezan list {show.roezanListId ? show.roezanListId : "not set"}
      </span>
    </p>
  );
}

export function ProgressBar({ done, total }: { done: number; total: number }) {
  const pct = total ? Math.round((done / total) * 100) : 0;
  return (
    <div className="guide-progress" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done} aria-label={`${done} of ${total} steps done`}>
      <div className="guide-progress-fill" style={{ width: `${pct}%` }} />
    </div>
  );
}
