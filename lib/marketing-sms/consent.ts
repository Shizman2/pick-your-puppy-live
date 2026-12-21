/**
 * Offers & Puppy Updates (marketing) texts: the shared Roezan list and the
 * marketing opt-in confirmation. Client-safe: no secrets, no server imports.
 *
 * The checkbox wording is the same on every form (Puppy Finder, puppy listing
 * inquiries, Pick Your Puppy Live registration): PUPPY_FINDER_OFFERS_TEXT.
 */
import { PUPPY_FINDER_OFFERS_RECORD_TEXT, PUPPY_FINDER_SMS_BRAND } from "../puppy-finder-sms/consent";

/** One Roezan list for everyone who ticks Offers & Puppy Updates on any form. */
export const MARKETING_LIST_NAME = "Puppy Plugs Marketing";

/** The PYPL registration form's Offers & Puppy Updates box (same wording as the other forms). */
export const PYPL_MARKETING_SMS_CONSENT_VERSION = "pypl_marketing_sms_v1";
export const PYPL_MARKETING_CONSENT_SOURCE = "pypl_registration_form";
export const PYPL_MARKETING_OFFERS_RECORD_TEXT = PUPPY_FINDER_OFFERS_RECORD_TEXT;

/**
 * The first text of the marketing program, sent once when someone is added to
 * "Puppy Plugs Marketing". Roezan: the first message after an opt-in should
 * confirm it, with brand, what they signed up for, frequency, rates and how to
 * stop (https://help.roezan.com/help/sms-confirmation-message-requirements);
 * HELP is included too, as in the consent wording. Not promotional.
 */
export function marketingConfirmationMessage(firstName: string | null | undefined): string {
  const name = (firstName || "")
    .normalize("NFKC")
    .replace(/[^\p{L}' .-]/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 20)
    .trim();
  return (
    `${PUPPY_FINDER_SMS_BRAND}: Thanks${name ? `, ${name}` : ""}! You're subscribed to Offers & Puppy Updates marketing texts. ` +
    "Msg frequency varies. Msg & data rates may apply. Reply HELP for help, STOP to opt out."
  );
}
