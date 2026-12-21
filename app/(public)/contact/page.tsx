import "./contact.css";
import { getContentBlocksForPage } from "../../../lib/content";
import { buildPageMetadata } from "../../../lib/seo";

export const metadata = buildPageMetadata({
  title: "Contact – ThePuppyPlugs.com",
  path: "/contact",
  description: "Questions about a puppy or our Puppy Finder service? Contact The Puppy Plugs by phone, text, or email.",
});

const FALLBACK: Record<string, string> = {
  phone: "(555) 123-4567",
  email: "hello@thepuppyplugs.com",
  instagram: "@thepuppyplugs",
  hours_weekday: "9am – 7pm EST",
  hours_saturday: "10am – 5pm EST",
  hours_sunday: "Limited availability",
};

export default async function ContactPage() {
  const text: Record<string, string> = { ...FALLBACK };
  try {
    const blocks = await getContentBlocksForPage("contact");
    for (const block of blocks) {
      if (block.content_type === "text" && block.text_value) {
        text[block.section_key] = block.text_value;
      }
    }
  } catch {
    // Keep fallback content if Supabase is unreachable.
  }

  return (
    <>
      <div className="contact-hero">
        <div className="icon">💬</div>
        <h1>Get In Touch</h1>
        <p>We typically respond within a few hours. We would love to help you find the perfect puppy!</p>
      </div>

      <div className="contact-info-section">
        <h2>Contact Information</h2>
        <p className="contact-info-business">The Puppy Plugs</p>
        {/* Two numbers: the toll-free line takes texts only; calls go to the cell. */}
        <p className="contact-info-line">
          Text Us: <a href="sms:+18448540569">1-844-854-0569</a> (texting only)
        </p>
        <p className="contact-info-line">
          Call Us: <a href="tel:2677743553">267-774-3553</a> (calls)
        </p>
        <p className="contact-info-line">
          Email Us: <a href="mailto:thepuppyplugsonline@gmail.com">thepuppyplugsonline@gmail.com</a>
        </p>
      </div>

      <div className="hours-section">
        <h2>Response Hours</h2>
        <div className="hours-row">
          <span className="hours-day">Monday – Friday</span>
          <span className="hours-time open">{text.hours_weekday}</span>
        </div>
        <div className="hours-row">
          <span className="hours-day">Saturday</span>
          <span className="hours-time open">{text.hours_saturday}</span>
        </div>
        <div className="hours-row">
          <span className="hours-day">Sunday</span>
          <span className="hours-time">{text.hours_sunday}</span>
        </div>
      </div>
    </>
  );
}
