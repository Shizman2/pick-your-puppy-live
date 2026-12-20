/**
 * Puppy listing inquiry SMS consent wording: two separate, optional checkboxes
 * on the puppy inquiry form (/puppies/[slug]/contact). Client-safe.
 *
 * Same standard as Puppy Finder (lib/puppy-finder-sms/consent.ts): Roezan's
 * prescribed opt-in template, one use case per checkbox, only the use case
 * and brand filled in, the Privacy Policy and Terms & Conditions links after
 * each: https://help.roezan.com/help/opt-in-page-sms-compliance-requirements
 * "Offers & Puppy Updates" uses exactly the Puppy Finder wording.
 *
 * Any change to the wording must bump PUPPY_INQUIRY_SMS_CONSENT_VERSION.
 */
import {
  PUPPY_FINDER_OFFERS_LABEL,
  PUPPY_FINDER_OFFERS_RECORD_TEXT,
  PUPPY_FINDER_OFFERS_TEXT,
  PUPPY_FINDER_SMS_BRAND,
  PUPPY_FINDER_SMS_PRIVACY_URL,
  PUPPY_FINDER_SMS_TERMS_URL,
} from "../puppy-finder-sms/consent";

export const PUPPY_INQUIRY_SMS_CONSENT_VERSION = "puppy_inquiry_sms_v1";

export const PUPPY_INQUIRY_SMS_PRIVACY_URL = PUPPY_FINDER_SMS_PRIVACY_URL;
export const PUPPY_INQUIRY_SMS_TERMS_URL = PUPPY_FINDER_SMS_TERMS_URL;

/** 1. Transactional: texts about the customer's inquiry about this puppy. */
export const PUPPY_INQUIRY_UPDATES_LABEL = "Puppy Inquiry Updates";
export const PUPPY_INQUIRY_UPDATES_USE_CASE = "Puppy Inquiry update";
export const PUPPY_INQUIRY_UPDATES_TEXT =
  `Please send me ${PUPPY_INQUIRY_UPDATES_USE_CASE} text messages. ` +
  `By clicking the checkbox, you agree to receive ${PUPPY_INQUIRY_UPDATES_USE_CASE} text messages from ${PUPPY_FINDER_SMS_BRAND}. ` +
  "Message & Data Rates May Apply. Message frequency varies. Text HELP for help. Text STOP to stop.";
export const PUPPY_INQUIRY_UPDATES_RECORD_TEXT =
  `${PUPPY_INQUIRY_UPDATES_TEXT} Privacy Policy (${PUPPY_INQUIRY_SMS_PRIVACY_URL}) Terms & Conditions (${PUPPY_INQUIRY_SMS_TERMS_URL})`;

/** 2. Marketing: recorded only; no marketing texts are sent. Same wording as Puppy Finder. */
export const PUPPY_INQUIRY_OFFERS_LABEL = PUPPY_FINDER_OFFERS_LABEL;
export const PUPPY_INQUIRY_OFFERS_TEXT = PUPPY_FINDER_OFFERS_TEXT;
export const PUPPY_INQUIRY_OFFERS_RECORD_TEXT = PUPPY_FINDER_OFFERS_RECORD_TEXT;

/** The Roezan list that people who tick Puppy Inquiry Updates are subscribed to. */
export const PUPPY_INQUIRY_LIST_NAME = "Puppy Inquiries";

/** Letters, spaces and ' . - only, trimmed to `max` characters. */
function clean(text: string | null | undefined, max: number): string {
  return (text || "")
    .normalize("NFKC")
    .replace(/[^\p{L}' .-]/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max)
    .trim();
}

/**
 * The one automatic text per eligible inquiry, sent by this site, naming the
 * puppy asked about. As the program's first text it carries the opt-in
 * confirmation disclosures. It never says or suggests the puppy is reserved
 * or held.
 */
export function inquiryConfirmationMessage(firstName: string | null | undefined, puppyName: string | null | undefined): string {
  const name = clean(firstName, 20);
  const puppy = clean(puppyName, 24);
  return (
    `${PUPPY_FINDER_SMS_BRAND}: Thanks${name ? `, ${name}` : ""}! We got your inquiry about ${puppy || "your puppy"} and you're subscribed to Puppy Inquiry Updates. ` +
    "We'll text you with details. Msg frequency varies. Msg & data rates may apply. Reply HELP for help, STOP to opt out."
  );
}
