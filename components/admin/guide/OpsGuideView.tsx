"use client";

import { useState } from "react";
import Link from "next/link";
import { fillTokens, getGuide, guideTokens, type GuideLink, type GuideShow, type GuideTokens } from "../../../lib/opsGuide/guides";
import { useGuideProgress } from "./useGuideProgress";
import { ShowStatus, ProgressBar } from "./GuideParts";

/** One guide: intro, progress, and the step checklist. */
export default function OpsGuideView({ slug, show }: { slug: string; show: GuideShow }) {
  const guide = getGuide(slug)!;
  const tokens = guideTokens(show);
  const { done, loaded, toggle, clear } = useGuideProgress(guide, show.showAt);
  const [openIds, setOpenIds] = useState<Set<string>>(new Set());
  const [confirmClear, setConfirmClear] = useState(false);
  const total = guide.steps.length;
  const count = loaded ? done.size : 0;

  // A step is open when it isn't done yet, or when the user opened it.
  const isOpen = (id: string) => openIds.has(id) || !done.has(id);
  const setOpen = (id: string, open: boolean) =>
    setOpenIds((prev) => {
      const next = new Set(prev);
      if (open) next.add(id);
      else next.delete(id);
      return next;
    });

  function onToggle(id: string) {
    if (!done.has(id)) setOpen(id, false);
    toggle(id);
  }

  return (
    <div className="guide-page">
      <Link href="/admin/guide" className="guide-back">
        ← Operations Guide
      </Link>
      <h1 className="guide-title">{guide.title}</h1>
      {guide.intro.map((p, i) => (
        <p key={i} className="admin-hint guide-intro">
          {fillTokens(p, tokens)}
        </p>
      ))}
      {guide.perShow && <ShowStatus show={show} />}

      <div className="guide-summary">
        <div className="guide-summary-row">
          <strong>{loaded ? (count === total ? "All steps done" : `${count} of ${total} steps done`) : `${total} steps`}</strong>
          {count > 0 &&
            (confirmClear ? (
              <span className="guide-clear-confirm">
                Clear all ticks?{" "}
                <button
                  type="button"
                  className="admin-btn admin-btn--danger"
                  onClick={() => {
                    clear();
                    setOpenIds(new Set());
                    setConfirmClear(false);
                  }}
                >
                  Clear
                </button>
                <button type="button" className="admin-btn" onClick={() => setConfirmClear(false)}>
                  Cancel
                </button>
              </span>
            ) : (
              <button type="button" className="guide-link-btn" onClick={() => setConfirmClear(true)}>
                {guide.perShow ? "Start over" : "Clear checks"}
              </button>
            ))}
        </div>
        <ProgressBar done={count} total={total} />
        {guide.perShow && (
          <p className="admin-hint" style={{ margin: "8px 0 0" }}>
            {show.showAt ? `This checklist is for the ${tokens.list_date} show. It starts empty when you set a new show date.` : "Set a show date first; this checklist is kept per show date."}
          </p>
        )}
      </div>

      <ol className="guide-steps">
        {guide.steps.map((step, i) => {
          const checked = loaded && done.has(step.id);
          const open = !loaded || isOpen(step.id);
          const inputId = `step-${step.id}`;
          return (
            <li key={step.id} className={`guide-step${checked ? " done" : ""}`}>
              <div className="guide-step-head">
                <input id={inputId} type="checkbox" checked={checked} disabled={!loaded} onChange={() => onToggle(step.id)} />
                <label htmlFor={inputId} className="guide-step-title">
                  <span className="guide-step-num">Step {i + 1}</span>
                  {fillTokens(step.title, tokens)}
                </label>
                <button
                  type="button"
                  className="guide-step-toggle"
                  aria-expanded={open}
                  aria-controls={`${inputId}-body`}
                  onClick={() => setOpen(step.id, !open)}
                >
                  {open ? "Hide" : "Show"}
                </button>
              </div>
              {open && (
                <div id={`${inputId}-body`} className="guide-step-body">
                  <StepText paragraphs={step.body} tokens={tokens} />
                  {step.links.length > 0 && (
                    <div className="guide-links">
                      {step.links.map((l) => (
                        <GuideAnchor key={l.label + l.href} link={l} tokens={tokens} />
                      ))}
                    </div>
                  )}
                  <div className="guide-verify">
                    <div className="guide-verify-label">How to check it worked</div>
                    <p>{fillTokens(step.verify, tokens)}</p>
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/** Paragraphs; consecutive "- " lines become one bullet list. */
function StepText({ paragraphs, tokens }: { paragraphs: string[]; tokens: GuideTokens }) {
  const blocks: (string | string[])[] = [];
  for (const p of paragraphs) {
    if (p.startsWith("- ")) {
      const last = blocks[blocks.length - 1];
      if (Array.isArray(last)) last.push(p.slice(2));
      else blocks.push([p.slice(2)]);
    } else blocks.push(p);
  }
  return (
    <>
      {blocks.map((b, i) =>
        Array.isArray(b) ? (
          <ul key={i} className="guide-bullets">
            {b.map((x, j) => (
              <li key={j}>{fillTokens(x, tokens)}</li>
            ))}
          </ul>
        ) : (
          <p key={i}>{fillTokens(b, tokens)}</p>
        )
      )}
    </>
  );
}

function GuideAnchor({ link, tokens }: { link: GuideLink; tokens: GuideTokens }) {
  const href = fillTokens(link.href, tokens);
  if (/^https?:\/\//.test(href)) {
    return (
      <a href={href} target="_blank" rel="noopener noreferrer" className="guide-chip">
        {link.label} ↗
      </a>
    );
  }
  // Public pages and the show page open in a new tab so the checklist stays put.
  const newTab = !href.startsWith("/admin");
  return newTab ? (
    <a href={href} target="_blank" rel="noopener" className="guide-chip">
      {link.label} ↗
    </a>
  ) : (
    <Link href={href} className="guide-chip">
      {link.label}
    </Link>
  );
}
