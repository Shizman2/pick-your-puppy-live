import "../contact/contact.css";
import "./about.css";
import { buildPageMetadata } from "../../../lib/seo";

export const metadata = buildPageMetadata({
  title: "About – ThePuppyPlugs.com",
  path: "/about",
  description:
    "About The Puppy Plugs: browse available puppies, or tell us what you're looking for and we'll find the right puppy for you.",
});

/**
 * About The Puppy Plugs. Uses the Contact page's layout and styles, and only
 * facts already stated elsewhere on the site (FAQ, How It Works, Contact).
 * Also the "About" page the SMS opt-in rules ask the site navigation to link to.
 */
export default function AboutPage() {
  return (
    <>
      <div className="contact-hero">
        <div className="icon">🐾</div>
        <h1>About The Puppy Plugs</h1>
        <p>
          There&rsquo;s a better way to find your new puppy. Browse available puppies, or tell us what you&rsquo;re
          looking for and we&rsquo;ll find the right puppy for you.
        </p>
      </div>

      <div className="contact-info-section">
        <h2>What We Do</h2>
        <ul className="about-list">
          <li>
            <strong>Available puppies.</strong> See the puppies we have now, choose your favorite, and pick up locally
            or arrange delivery. <a href="/puppies">Browse puppies</a>
          </li>
          <li>
            <strong>Puppy Finder.</strong> Tell us what you&rsquo;re looking for and we personally search for 3&ndash;4
            puppy options that match. <a href="/puppy-finder">Start a Puppy Finder request</a>
          </li>
          <li>
            <strong>Pick Your Puppy Live.</strong> Meet real puppies live, ask questions, and see exactly who
            you&rsquo;re dealing with before you choose.
          </li>
        </ul>
      </div>

      <div className="contact-info-section">
        <h2>Our Promise</h2>
        <p className="contact-info-line">Healthy, happy puppies. Honest pricing. Trusted service every step of the way.</p>
        <ul className="about-list">
          <li>Every puppy receives a veterinary check, vaccinations and deworming, and comes with health and shot records.</li>
          <li>Every puppy comes with our written Health Guarantee.</li>
          <li>
            Free pickup, local delivery, and ground delivery to Delaware, Maryland, Pennsylvania, New Jersey, New York and
            Connecticut.
          </li>
        </ul>
        <p className="contact-info-line">
          <a href="/how-it-works">How it works</a> · <a href="/faq">FAQ</a>
        </p>
      </div>

      <div className="contact-info-section about-last">
        <h2>Contact Us</h2>
        <p className="contact-info-business">The Puppy Plugs</p>
        <p className="contact-info-line">
          Phone: <a href="tel:2677743553">267-774-3553</a>
        </p>
        <p className="contact-info-line">
          Email: <a href="mailto:thepuppyplugsonline@gmail.com">thepuppyplugsonline@gmail.com</a>
        </p>
        <p className="contact-info-line">
          <a href="/contact">More ways to reach us</a>
        </p>
      </div>
    </>
  );
}
