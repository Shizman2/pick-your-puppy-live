import "./globals.css";
import type { Metadata } from "next";
import AffiliateClickCapture from "../components/public/AffiliateClickCapture";
import MetaPixel from "../components/public/MetaPixel";
import { SITE_URL, SITE_NAME, OG_IMAGES } from "../lib/seo";

// Applies to the non-public sections (show waiting room, inquire, partner
// portal, admin). Public pages override all of this - see lib/seo.ts.
// metadataBase makes any relative OG/Twitter URL resolve to the live domain.
export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: "Pick Your Puppy Live",
  description: "Private waiting room for registered Pick Your Puppy Live attendees.",
  openGraph: {
    type: "website",
    siteName: SITE_NAME,
    images: [{ url: OG_IMAGES.homepage, width: 1200, height: 630 }],
  },
  twitter: { card: "summary_large_image", images: [OG_IMAGES.homepage] },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <AffiliateClickCapture />
        <MetaPixel />
        {children}
      </body>
    </html>
  );
}
