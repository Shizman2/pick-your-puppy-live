import "./partner-landing.css";
import "../../faq/faq.css";
import ApplyForm from "../../../../components/partners/ApplyForm";
import PartnerHero from "../../../../components/partners/PartnerHero";
import PartnerHowItWorks from "../../../../components/partners/PartnerHowItWorks";
import PartnerWhyUs from "../../../../components/partners/PartnerWhyUs";
import PartnerHowYouEarn from "../../../../components/partners/PartnerHowYouEarn";
import PartnerFaq from "../../../../components/partners/PartnerFaq";
import PartnerFooter from "../../../../components/partners/PartnerFooter";
import { buildPageMetadata, OG_IMAGES, staticOgImage } from "../../../../lib/seo";

export const metadata = buildPageMetadata({
  title: "Partner Program – ThePuppyPlugs.com",
  path: "/partners/apply",
  description: "Love puppies? Earn by sharing them. Join The Puppy Plugs Affiliate Partner Program: share your unique link, and when a puppy is purchased through it, you earn a commission.",
  ...staticOgImage(OG_IMAGES.affiliatePartner),
});

export default function PartnersApplyPage() {
  return (
    <div className="partner-landing">
      <PartnerHero />
      <PartnerHowItWorks />
      <PartnerWhyUs />
      <PartnerHowYouEarn />
      <PartnerFaq />
      <ApplyForm />
      <PartnerFooter />
    </div>
  );
}
