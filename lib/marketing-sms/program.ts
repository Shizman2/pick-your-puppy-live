import type { SmsProgram } from "../puppy-finder-sms/engine";
import { PUPPY_FINDER_OFFERS_RECORD_TEXT } from "../puppy-finder-sms/consent";
import { MARKETING_LIST_NAME, PYPL_MARKETING_CONSENT_SOURCE, PYPL_MARKETING_SMS_CONSENT_VERSION } from "./consent";

/**
 * Pick Your Puppy Live registration: only the Offers & Puppy Updates box lives
 * in puppy_finder_sms (the event texts are pypl_sms_registrations). Its rows
 * are never worked by a transactional scheduler (status "skipped",
 * marketing_only_form); only lib/marketing-sms sends them to the marketing list.
 */
export const PYPL_MARKETING_PROGRAM: SmsProgram = {
  consentSource: PYPL_MARKETING_CONSENT_SOURCE,
  consentVersion: PYPL_MARKETING_SMS_CONSENT_VERSION,
  updatesRecordText: "",
  offersRecordText: PUPPY_FINDER_OFFERS_RECORD_TEXT,
  listName: MARKETING_LIST_NAME,
  onlyToSetting: "MARKETING_SMS_ONLY_TO",
  confirmation: () => "",
  marketingOnly: true,
};
