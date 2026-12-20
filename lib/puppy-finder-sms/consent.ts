/**
 * Puppy Finder SMS consent wording: two separate, optional checkboxes on the
 * Puppy Finder form, shown to the customer and stored as each consent record.
 * Client-safe: no secrets, no server imports.
 *
 * Same standard as the Pick Your Puppy Live registration form
 * (lib/pypl-sms/consent.ts): Roezan's prescribed opt-in template, one use case
 * per checkbox, only the use case and brand filled in, with the Privacy Policy
 * and Terms & Conditions links after each:
 * https://help.roezan.com/help/opt-in-page-sms-compliance-requirements
 *
 *   Please send me [use case] text messages. By clicking the checkbox, you
 *   agree to receive [use case] text messages from [Your Brand]. Message &
 *   Data Rates May Apply. Message frequency varies. Text HELP for help. Text
 *   STOP to stop. Privacy Policy [link] Terms & Conditions [link]
 *
 * Any change to the wording must bump PUPPY_FINDER_SMS_CONSENT_VERSION, so
 * each stored consent says exactly which wording the person agreed to.
 */
import { PYPL_SMS_BRAND, PYPL_SMS_PRIVACY_URL, PYPL_SMS_TERMS_URL } from "../pypl-sms/consent";

export const PUPPY_FINDER_SMS_CONSENT_VERSION = "puppy_finder_sms_v1";

export const PUPPY_FINDER_SMS_BRAND = PYPL_SMS_BRAND;
export const PUPPY_FINDER_SMS_PRIVACY_URL = PYPL_SMS_PRIVACY_URL;
export const PUPPY_FINDER_SMS_TERMS_URL = PYPL_SMS_TERMS_URL;

function templateText(useCase: string): string {
  return (
    `Please send me ${useCase} text messages. ` +
    `By clicking the checkbox, you agree to receive ${useCase} text messages from ${PUPPY_FINDER_SMS_BRAND}. ` +
    "Message & Data Rates May Apply. Message frequency varies. Text HELP for help. Text STOP to stop."
  );
}

const recordText = (text: string) =>
  `${text} Privacy Policy (${PUPPY_FINDER_SMS_PRIVACY_URL}) Terms & Conditions (${PUPPY_FINDER_SMS_TERMS_URL})`;

/** 1. Transactional: texts about the customer's own Puppy Finder request. */
export const PUPPY_FINDER_UPDATES_LABEL = "Puppy Finder Updates";
export const PUPPY_FINDER_UPDATES_USE_CASE = "Puppy Finder request update";
export const PUPPY_FINDER_UPDATES_TEXT = templateText(PUPPY_FINDER_UPDATES_USE_CASE);
export const PUPPY_FINDER_UPDATES_RECORD_TEXT = recordText(PUPPY_FINDER_UPDATES_TEXT);

/** 2. Marketing: available puppies and offers. Recorded only; this site sends no marketing texts. */
export const PUPPY_FINDER_OFFERS_LABEL = "Offers & Puppy Updates";
export const PUPPY_FINDER_OFFERS_USE_CASE = "Offers & Puppy Updates marketing";
export const PUPPY_FINDER_OFFERS_TEXT = templateText(PUPPY_FINDER_OFFERS_USE_CASE);
export const PUPPY_FINDER_OFFERS_RECORD_TEXT = recordText(PUPPY_FINDER_OFFERS_TEXT);

/** The Roezan list that people who tick Puppy Finder Updates are subscribed to. */
export const PUPPY_FINDER_LIST_NAME = "Puppy Finder";

/**
 * The one automatic text per eligible request, sent by this site. As the
 * first text of the program it carries the opt-in confirmation disclosures:
 * brand, what they signed up for, frequency, rates, HELP and STOP.
 */
export function confirmationMessage(firstName: string | null | undefined): string {
  const name = (firstName || "")
    .normalize("NFKC")
    .replace(/[^\p{L}' .-]/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 20)
    .trim();
  return (
    `${PUPPY_FINDER_SMS_BRAND}: Thanks${name ? `, ${name}` : ""}! We got your Puppy Finder request and you're subscribed to Puppy Finder Updates. ` +
    "We'll text you about your search. Msg frequency varies. Msg & data rates may apply. Reply HELP for help, STOP to opt out."
  );
}
