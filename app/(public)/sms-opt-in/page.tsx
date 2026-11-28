import "./sms-opt-in.css";
import SmsOptInForm from "./SmsOptInForm";
import { buildPageMetadata } from "../../../lib/seo";

export const metadata = buildPageMetadata({
  title: "SMS Text Message Opt-In – ThePuppyPlugs.com",
  path: "/sms-opt-in",
});

/**
 * Permanent, publicly-accessible A2P 10DLC compliance/reviewer page.
 * The form and both consent disclosures render immediately on page
 * load - no expand/collapse gate, no modal, no accordion - so a
 * carrier or GHL reviewer can inspect the opt-in flow directly at this
 * URL without needing to interact with the site first.
 */
export default function SmsOptInPage() {
  return (
    <>
      <div className="optin-hero">
        <h1>Stay Connected With The Puppy Plugs</h1>
        <p>Choose which text messages you&rsquo;d like to receive from The Puppy Plugs.</p>
      </div>

      <SmsOptInForm />
    </>
  );
}
