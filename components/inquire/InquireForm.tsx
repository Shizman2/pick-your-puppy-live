"use client";

import { useState } from "react";
import PhoneInput from "../PhoneInput";
import {
  PYPL_SMS_CONSENT_TEXT,
  PYPL_SMS_CONSENT_VERSION,
  PYPL_SMS_PRIVACY_URL,
  PYPL_SMS_TERMS_URL,
} from "../../lib/pypl-sms/consent";
import { PUPPY_FINDER_OFFERS_TEXT } from "../../lib/puppy-finder-sms/consent";
import { PYPL_MARKETING_SMS_CONSENT_VERSION } from "../../lib/marketing-sms/consent";
import {
  isServerConfirmedInquiry,
  metaTrackPuppyFinderLead,
  metaTrackPuppyInquiryLead,
  metaTrackPyplRegistration,
} from "../../lib/meta-pixel/client";

type InquiryType = "puppy_interest" | "puppy_finder" | "pypl" | "general";

interface InquireFormProps {
  initialType: InquiryType;
  initialPuppyName?: string;
  initialPuppySlug?: string;
  eventDateDisplay?: string | null;
  eventTimeDisplay?: string | null;
}

const TYPE_OPTIONS: { value: InquiryType; label: string }[] = [
  { value: "puppy_interest", label: "I'm interested in a puppy" },
  { value: "puppy_finder", label: "Help me find a puppy" },
  { value: "pypl", label: "Register for Pick Your Puppy Live" },
  { value: "general", label: "I have a general question" },
];

export default function InquireForm({
  initialType,
  initialPuppyName,
  initialPuppySlug,
  eventDateDisplay,
  eventTimeDisplay,
}: InquireFormProps) {
  // A dedicated, no-other-options registration screen - only true when
  // someone arrives specifically via a PYPL link (?type=pypl), not if
  // they manually click the PYPL radio option from the general form.
  const isDedicatedPypl = initialType === "pypl";

  const [inquiryType, setInquiryType] = useState<InquiryType>(initialType);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [redirecting, setRedirecting] = useState(false);

  // Shared fields
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [city, setCity] = useState("");
  const [state, setState] = useState("");
  const [preferredContactMethod, setPreferredContactMethod] = useState("phone");
  const [consentToContact, setConsentToContact] = useState(false);
  // Optional Pick Your Puppy Live text reminders (Roezan). Never pre-checked,
  // never required, separate from every other consent.
  const [smsEventConsent, setSmsEventConsent] = useState(false);
  // Optional Offers & Puppy Updates (marketing) texts: its own box, same
  // wording as Puppy Finder and puppy inquiries. Never pre-checked or required.
  const [smsOffers, setSmsOffers] = useState(false);
  const [notes, setNotes] = useState("");

  // Puppy interest fields
  const [puppyName, setPuppyName] = useState(initialPuppyName || "");
  const [readyForDeposit, setReadyForDeposit] = useState("not_yet");

  // Puppy finder fields
  const [breed, setBreed] = useState("");
  const [genderPreference, setGenderPreference] = useState("");
  const [budgetConfirmed, setBudgetConfirmed] = useState("");
  const [timeframe, setTimeframe] = useState("");
  const [deliveryNeeded, setDeliveryNeeded] = useState(false);

  // General fields
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");

  // Honeypot - real users never see or fill this
  const [website, setWebsite] = useState("");

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (isDedicatedPypl && !email.trim()) {
      setError("Please enter your email so we can send you the show link.");
      return;
    }

    if (!firstName.trim() || (!phone.trim() && !email.trim())) {
      setError("Please enter your first name and at least a phone number or email.");
      return;
    }

    if (!consentToContact) {
      setError("Please check the box consenting to be contacted before submitting.");
      return;
    }

    if (inquiryType === "pypl" && (smsEventConsent || smsOffers) && !phone.trim()) {
      setError("Please enter your mobile number to get text messages, or uncheck the text message boxes.");
      return;
    }

    setSubmitting(true);

    const payload: Record<string, unknown> = {
      inquiryType,
      firstName,
      lastName,
      phone,
      email,
      city,
      state,
      preferredContactMethod,
      consentToContact,
      notes,
      website, // honeypot
      sourceUrl: typeof window !== "undefined" ? window.location.href : "",
    };

    if (inquiryType === "puppy_interest") {
      payload.puppyName = puppyName;
      payload.puppySlug = initialPuppySlug || "";
      payload.readyForDeposit = readyForDeposit;
    } else if (inquiryType === "puppy_finder") {
      payload.breed = breed;
      payload.genderPreference = genderPreference;
      payload.budgetConfirmed = budgetConfirmed;
      payload.timeframe = timeframe;
      payload.deliveryNeeded = deliveryNeeded;
    } else if (inquiryType === "pypl") {
      payload.smsEventConsent = smsEventConsent;
      payload.smsConsentVersion = PYPL_SMS_CONSENT_VERSION;
      payload.smsMarketingConsent = smsOffers;
      payload.consentVersion = PYPL_MARKETING_SMS_CONSENT_VERSION;
    } else if (inquiryType === "general") {
      payload.subject = subject;
      payload.notes = message;
    }

    try {
      // Same-origin on purpose: this form is served by this app on every
      // host (thepuppyplugs.com, pyplcountdown.netlify.app), and the API
      // sends no CORS headers, so a cross-host URL gets blocked.
      const res = await fetch("/api/inquire", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();

      if (data.success) {
        // Meta Pixel conversions: only for a saved inquiry (never the
        // honeypot's fake success); best-effort, never throws.
        if (isServerConfirmedInquiry(res, data)) {
          if (inquiryType === "pypl") metaTrackPyplRegistration(data.conversionId);
          else if (inquiryType === "puppy_finder") metaTrackPuppyFinderLead();
          else if (inquiryType === "puppy_interest") metaTrackPuppyInquiryLead({ slug: initialPuppySlug, name: initialPuppyName });
        }
        if (inquiryType === "pypl" && data.eventSlug) {
          // Instant, open access - no approval step. The confirmation
          // screen shows briefly, then redirects straight to their
          // private countdown page (never the raw Zoom link).
          setSubmitted(true);
          setRedirecting(true);
          setTimeout(() => {
            window.location.href = `/show/${data.eventSlug}`;
          }, 3000);
        } else {
          setSubmitted(true);
        }
      } else {
        setError(data.error || "We couldn't send your message. Please try again.");
        setSubmitting(false);
      }
    } catch {
      setError("We couldn't send your message. Please try again.");
      setSubmitting(false);
    }
  }

  if (submitted && redirecting) {
    return (
      <div className="inquire-card">
        <div className="inquire-success">
          <h2>You&apos;re In! ✓</h2>
          {eventDateDisplay && (
            <p style={{ fontWeight: 700, marginBottom: 4 }}>
              {eventDateDisplay} • {eventTimeDisplay}
            </p>
          )}
          <p>Redirecting you to your private show page...</p>
        </div>
      </div>
    );
  }

  if (submitted) {
    return (
      <div className="inquire-card">
        <div className="inquire-success">
          <h2>Thank you!</h2>
          <p>We received your message and will be in touch soon.</p>
        </div>
      </div>
    );
  }

  return (
    <form className="inquire-card" onSubmit={handleSubmit}>
      {isDedicatedPypl ? (
        <>
          <h1 className="inquire-title">Register for Pick Your Puppy Live</h1>
          {eventDateDisplay && (
            <p className="inquire-subtitle" style={{ fontWeight: 700 }}>
              {eventDateDisplay} • {eventTimeDisplay}
            </p>
          )}
        </>
      ) : (
        <>
          <h1 className="inquire-title">How can we help you today?</h1>
          <p className="inquire-subtitle">Let us know what you're looking for</p>

          <div className="inquire-field">
            <div className="inquire-radio-group">
              {TYPE_OPTIONS.map((opt) => (
                <div
                  key={opt.value}
                  className={`inquire-radio-option${inquiryType === opt.value ? " selected" : ""}`}
                  onClick={() => setInquiryType(opt.value)}
                >
                  {opt.label}
                </div>
              ))}
            </div>
          </div>
        </>
      )}

      {error && <div className="inquire-error">{error}</div>}

      {inquiryType === "puppy_interest" && (
        <div className="inquire-field">
          <label className="inquire-label">Which puppy are you interested in?</label>
          <input
            className="inquire-input"
            type="text"
            placeholder="Puppy's name from the website"
            value={puppyName}
            onChange={(e) => setPuppyName(e.target.value)}
          />
        </div>
      )}

      <div className="inquire-field">
        <label className="inquire-label">First name</label>
        <input className="inquire-input" value={firstName} onChange={(e) => setFirstName(e.target.value)} required />
      </div>

      {!isDedicatedPypl && (
        <div className="inquire-field">
          <label className="inquire-label">Last name</label>
          <input className="inquire-input" value={lastName} onChange={(e) => setLastName(e.target.value)} />
        </div>
      )}

      <div className="inquire-field">
        <label className="inquire-label">Phone number</label>
        <PhoneInput className="inquire-input" value={phone} onChange={setPhone} />
      </div>

      <div className="inquire-field">
        <label className="inquire-label">Email</label>
        <input className="inquire-input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required={isDedicatedPypl} />
      </div>

      {!isDedicatedPypl && (
        <>
          <div className="inquire-field">
            <label className="inquire-label">City</label>
            <input className="inquire-input" value={city} onChange={(e) => setCity(e.target.value)} />
          </div>

          <div className="inquire-field">
            <label className="inquire-label">State</label>
            <input className="inquire-input" value={state} onChange={(e) => setState(e.target.value)} />
          </div>

          <div className="inquire-field">
            <label className="inquire-label">Preferred contact method</label>
            <select
              className="inquire-select"
              value={preferredContactMethod}
              onChange={(e) => setPreferredContactMethod(e.target.value)}
            >
              <option value="phone">Phone call</option>
              <option value="text">Text</option>
              <option value="email">Email</option>
            </select>
          </div>
        </>
      )}

      {inquiryType === "puppy_interest" && (
        <div className="inquire-field">
          <label className="inquire-label">Are you ready to place a deposit?</label>
          <select
            className="inquire-select"
            value={readyForDeposit}
            onChange={(e) => setReadyForDeposit(e.target.value)}
          >
            <option value="yes">Yes</option>
            <option value="maybe">Maybe</option>
            <option value="not_yet">Not yet</option>
          </select>
        </div>
      )}

      {inquiryType === "puppy_finder" && (
        <>
          <p style={{ fontSize: "13px", color: "#374151", lineHeight: 1.5, marginBottom: "16px", fontWeight: 600 }}>
            Our Puppy Finder service is a paid concierge search — our team works
            directly with you to track down your ideal match, starting at $1,500.
          </p>
          <div className="inquire-field">
            <label className="inquire-label">This service starts at $1,500 - is that okay?</label>
            <select
              className="inquire-select"
              value={budgetConfirmed}
              onChange={(e) => setBudgetConfirmed(e.target.value)}
              required
            >
              <option value="">Select one</option>
              <option value="yes">Yes, that works for me</option>
              <option value="no">No, that's outside my budget</option>
            </select>
          </div>
          <div className="inquire-field">
            <label className="inquire-label">Preferred breed</label>
            <input className="inquire-input" value={breed} onChange={(e) => setBreed(e.target.value)} />
          </div>
          <div className="inquire-field">
            <label className="inquire-label">Gender preference</label>
            <select
              className="inquire-select"
              value={genderPreference}
              onChange={(e) => setGenderPreference(e.target.value)}
            >
              <option value="">No preference</option>
              <option value="male">Male</option>
              <option value="female">Female</option>
            </select>
          </div>
          <div className="inquire-field">
            <label className="inquire-label">Desired timeframe</label>
            <input className="inquire-input" value={timeframe} onChange={(e) => setTimeframe(e.target.value)} />
          </div>
          <div className="inquire-field">
            <label className="inquire-checkbox-row">
              <input
                type="checkbox"
                checked={deliveryNeeded}
                onChange={(e) => setDeliveryNeeded(e.target.checked)}
              />
              I need delivery (not just local pickup)
            </label>
          </div>
        </>
      )}

      {inquiryType === "general" && (
        <>
          <div className="inquire-field">
            <label className="inquire-label">Subject</label>
            <input className="inquire-input" value={subject} onChange={(e) => setSubject(e.target.value)} />
          </div>
          <div className="inquire-field">
            <label className="inquire-label">Message</label>
            <textarea
              className="inquire-textarea"
              value={message}
              onChange={(e) => setMessage(e.target.value)}
            />
          </div>
        </>
      )}

      {!isDedicatedPypl && inquiryType !== "general" && (
        <div className="inquire-field">
          <label className="inquire-label">Anything else we should know? (optional)</label>
          <textarea className="inquire-textarea" value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>
      )}

      <div className="inquire-field">
        <label className="inquire-checkbox-row">
          <input
            type="checkbox"
            checked={consentToContact}
            onChange={(e) => setConsentToContact(e.target.checked)}
          />
          {/* PYPL: text messages have their own optional box below, so this one
              must not include texts (SMS consent can't share a box with other
              channels or be required). */}
          {inquiryType === "pypl"
            ? "I consent to receive follow-up messages by phone or email."
            : "I consent to receive follow-up messages by phone, text, or email."}
        </label>
      </div>

      {inquiryType === "pypl" && (
        <div className="inquire-field">
          <label className="inquire-checkbox-row inquire-sms-consent">
            <input
              type="checkbox"
              name="sms_event_consent"
              checked={smsEventConsent}
              onChange={(e) => setSmsEventConsent(e.target.checked)}
            />
            <span>
              {PYPL_SMS_CONSENT_TEXT}{" "}
              <a href={PYPL_SMS_PRIVACY_URL} target="_blank" rel="noopener noreferrer">
                Privacy Policy
              </a>{" "}
              <a href={PYPL_SMS_TERMS_URL} target="_blank" rel="noopener noreferrer">
                Terms &amp; Conditions
              </a>
            </span>
          </label>
        </div>
      )}

      {inquiryType === "pypl" && (
        <div className="inquire-field">
          <label className="inquire-checkbox-row inquire-sms-consent">
            <input
              type="checkbox"
              name="sms_offers_puppy_updates"
              checked={smsOffers}
              onChange={(e) => setSmsOffers(e.target.checked)}
            />
            <span>
              {PUPPY_FINDER_OFFERS_TEXT}{" "}
              <a href={PYPL_SMS_PRIVACY_URL} target="_blank" rel="noopener noreferrer">
                Privacy Policy
              </a>{" "}
              <a href={PYPL_SMS_TERMS_URL} target="_blank" rel="noopener noreferrer">
                Terms &amp; Conditions
              </a>
            </span>
          </label>
        </div>
      )}

      {/* Honeypot field - hidden from real users via CSS, bots often fill it anyway */}
      <div className="inquire-honeypot">
        <label>Website</label>
        <input
          type="text"
          value={website}
          onChange={(e) => setWebsite(e.target.value)}
          tabIndex={-1}
          autoComplete="off"
        />
      </div>

      <button type="submit" className="inquire-submit" disabled={submitting}>
        {submitting ? "Reserving..." : isDedicatedPypl ? "Reserve My Spot" : "Send"}
      </button>
    </form>
  );
}
