"use client";

import { useState } from "react";
import type { LeadSourceItem } from "../../../lib/leadSourceData";
import { SOURCE_LABEL } from "../../../lib/messageSource";
import type { InquiryType } from "../../../lib/contactTypes";
import { formatShortDate } from "../../../lib/formatRelative";

const when = (iso: string) => new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });

/**
 * Display-only: where this contact's form submissions came from (ad
 * campaign, Facebook click, first landing-page visit). Hidden when none of
 * their inquiries carries any of that. Same card styles as Affiliate Referral.
 */
export default function LeadSourceCard({ items }: { items: LeadSourceItem[] }) {
  const [expanded, setExpanded] = useState(false);
  if (items.length === 0) return null;
  const latest = items[0];
  const s = latest.source;
  // First-touch campaign from the landing visit fills in what the form page lacks.
  const source = s.utmSource || latest.landing?.utmSource || null;
  const campaign = s.utmCampaign || latest.landing?.utmCampaign || null;
  const ad = s.utmContent || latest.landing?.utmContent || null;
  const fields: [string, string | null][] = [
    ["Form", `${SOURCE_LABEL[latest.inquiryType as InquiryType] || latest.inquiryType} · ${formatShortDate(latest.createdAt)}`],
    ["Source", source],
    ["Medium", s.utmMedium],
    ["Campaign", campaign],
    ["Ad", ad],
    ["Facebook Click", s.facebookClick ? "Yes" : null],
    ["First Landing Visit", latest.landing ? when(latest.landing.firstSeenAt) : null],
  ];

  return (
    <div className="profile-card">
      <h2 className="admin-card__title">Lead Source</h2>
      <div className="profile-info-grid">
        {fields
          .filter(([, v]) => v)
          .map(([label, value]) => (
            <div key={label}>
              <span className="profile-info-label">{label}</span>
              <span className="profile-info-value">{value}</span>
            </div>
          ))}
      </div>

      {items.length > 1 && (
        <div style={{ marginTop: 12 }}>
          <button type="button" className="admin-btn" onClick={() => setExpanded((v) => !v)}>
            {expanded ? "Hide earlier forms" : `Earlier forms (${items.length - 1})`}
          </button>
          {expanded && (
            <ul className="profile-timeline" style={{ marginTop: 10 }}>
              {items.slice(1).map((i) => (
                <li key={i.inquiryId} className="profile-timeline-item">
                  <div className="profile-timeline-dot" />
                  <div>
                    <p className="profile-timeline-desc" style={{ textTransform: "none" }}>
                      {SOURCE_LABEL[i.inquiryType as InquiryType] || i.inquiryType}:{" "}
                      {[i.source.utmSource || i.landing?.utmSource, i.source.utmCampaign || i.landing?.utmCampaign, i.source.utmContent]
                        .filter(Boolean)
                        .join(" · ") || (i.source.facebookClick ? "Facebook click" : "landing page visit")}
                    </p>
                    <span className="profile-timeline-time">{formatShortDate(i.createdAt)}</span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
