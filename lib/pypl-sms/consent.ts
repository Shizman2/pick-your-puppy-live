/**
 * Pick Your Puppy Live SMS consent wording, shared by the registration form
 * (shown to the customer) and the server (stored as the consent record and
 * sent to Roezan). Client-safe: no secrets, no server imports.
 *
 * Wording follows Roezan's prescribed opt-in template exactly, with only the
 * use case and brand filled in, as their compliance page allows:
 * https://help.roezan.com/help/opt-in-page-sms-compliance-requirements
 *
 *   Please send me [insert your use case] text messages. By clicking the
 *   checkbox, you agree to receive [use case] text messages from [Your Brand].
 *   Message & Data Rates May Apply. Message frequency varies. Text HELP for
 *   help. Text STOP to stop. Privacy Policy [link] Terms & Conditions [link]
 *
 * Any change to the wording must bump PYPL_SMS_CONSENT_VERSION, so each
 * stored consent says exactly which wording the person agreed to.
 */
export const PYPL_SMS_CONSENT_VERSION = "pypl_event_sms_v1";

export const PYPL_SMS_BRAND = "The Puppy Plugs";
export const PYPL_SMS_USE_CASE = "Pick Your Puppy Live event confirmation and reminder";

export const PYPL_SMS_PRIVACY_URL = "https://thepuppyplugs.com/privacy";
export const PYPL_SMS_TERMS_URL = "https://thepuppyplugs.com/terms";

/** The checkbox sentence, as shown next to the box (links follow it). */
export const PYPL_SMS_CONSENT_TEXT =
  `Please send me ${PYPL_SMS_USE_CASE} text messages. ` +
  `By clicking the checkbox, you agree to receive ${PYPL_SMS_USE_CASE} text messages from ${PYPL_SMS_BRAND}. ` +
  "Message & Data Rates May Apply. Message frequency varies. Text HELP for help. Text STOP to stop.";

/** What is stored and sent to Roezan as the wording agreed to: the sentence plus its two links. */
export const PYPL_SMS_CONSENT_RECORD_TEXT =
  `${PYPL_SMS_CONSENT_TEXT} Privacy Policy (${PYPL_SMS_PRIVACY_URL}) Terms & Conditions (${PYPL_SMS_TERMS_URL})`;
