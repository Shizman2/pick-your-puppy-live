"use client";

import Link from "next/link";
import { GUIDES, guideTokens, type Guide, type GuideShow } from "../../../lib/opsGuide/guides";
import { useGuideProgress } from "./useGuideProgress";
import { ShowStatus, ProgressBar } from "./GuideParts";

/** Admin -> Operations Guide: the list of guides with this browser's progress. */
export default function OpsGuideIndex({ show }: { show: GuideShow }) {
  return (
    <div className="guide-page">
      <h1 className="guide-title">Operations Guide</h1>
      <p className="admin-hint guide-subtitle">
        Step-by-step checklists for running Pick Your Puppy Live. Tick steps as you go. Weekly checklists start fresh for
        each new show date. Ticks are saved in this browser.
      </p>
      <ShowStatus show={show} />
      <ul className="guide-list">
        {GUIDES.map((g, i) => (
          <GuideCard key={g.slug} guide={g} number={i + 1} show={show} />
        ))}
      </ul>
    </div>
  );
}

function GuideCard({ guide, number, show }: { guide: Guide; number: number; show: GuideShow }) {
  const { done, loaded } = useGuideProgress(guide, show.showAt);
  const total = guide.steps.length;
  const count = done.size;
  const tokens = guideTokens(show);
  return (
    <li>
      <Link href={`/admin/guide/${guide.slug}`} className={`guide-card${loaded && count === total ? " complete" : ""}`}>
        <div className="guide-card-head">
          <span className="guide-card-num">{number}</span>
          <div className="guide-card-text">
            <div className="guide-card-title">{guide.title}</div>
            <div className="guide-card-summary">{guide.summary}</div>
          </div>
          <span className={`guide-tag${guide.perShow ? " weekly" : ""}`}>{guide.perShow ? "Weekly" : "Reference"}</span>
        </div>
        <ProgressBar done={loaded ? count : 0} total={total} />
        <div className="guide-card-foot">
          {loaded ? (count === total ? "All steps done" : `${count} of ${total} steps done`) : `${total} steps`}
          {guide.perShow && show.showAt ? ` · for ${tokens.list_date}` : ""}
        </div>
      </Link>
    </li>
  );
}
