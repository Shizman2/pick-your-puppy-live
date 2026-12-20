import type { SmsProgram } from "../puppy-finder-sms/engine";
import {
  PUPPY_INQUIRY_LIST_NAME,
  PUPPY_INQUIRY_OFFERS_RECORD_TEXT,
  PUPPY_INQUIRY_SMS_CONSENT_VERSION,
  PUPPY_INQUIRY_UPDATES_RECORD_TEXT,
  inquiryConfirmationMessage,
} from "./consent";

/**
 * The puppy a puppy-inquiry row is about: the listing slug in its source page
 * (/puppies/<slug>/contact). null when the page can't be read.
 */
export function puppyKeyFromSourceUrl(sourceUrl: string | null): string | null {
  if (!sourceUrl) return null;
  let path: string;
  try {
    path = new URL(sourceUrl, "https://thepuppyplugs.com").pathname;
  } catch {
    return null;
  }
  const m = /^\/puppies\/([^/]+)/i.exec(path);
  return m ? m[1].toLowerCase() : null;
}

/**
 * Puppy listing inquiries: own consent wording, the "Puppy Inquiries" list, a confirmation
 * naming the puppy. One confirmation per number and puppy per 24 hours: asking about a
 * different puppy gets its own confirmation.
 */
export const PUPPY_INQUIRY_PROGRAM: SmsProgram = {
  consentSource: "puppy_inquiry_form",
  consentVersion: PUPPY_INQUIRY_SMS_CONSENT_VERSION,
  updatesRecordText: PUPPY_INQUIRY_UPDATES_RECORD_TEXT,
  offersRecordText: PUPPY_INQUIRY_OFFERS_RECORD_TEXT,
  listName: PUPPY_INQUIRY_LIST_NAME,
  onlyToSetting: "PUPPY_INQUIRY_SMS_ONLY_TO",
  confirmation: ({ firstName, puppyName }) => inquiryConfirmationMessage(firstName, puppyName),
  duplicateKey: (rec) => puppyKeyFromSourceUrl(rec.sourceUrl),
};
