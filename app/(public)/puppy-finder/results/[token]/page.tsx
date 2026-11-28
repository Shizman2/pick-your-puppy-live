import { notFound } from "next/navigation";
import "./results.css";
import { getProposalByToken, createPuppyFinderReadClient } from "../../../../../lib/puppyFinderAccess";
import ResultsHeader from "./ResultsHeader";
import ProcessSteps from "./ProcessSteps";
import OptionRow from "./OptionRow";
import { buildPageMetadata, OG_IMAGES, staticOgImage } from "../../../../../lib/seo";

export const dynamic = "force-dynamic";

// Private, per-customer page reached by a secret access token. Metadata is
// fully static: no customer name, no proposal details, and no URL (the
// token is the access key, so it never goes into canonical / og:url).
// Kept out of search engines entirely.
export const metadata = buildPageMetadata({
  title: "Your Puppy Finder Results - ThePuppyPlugs.com",
  description: "Your private Puppy Finder results from The Puppy Plugs.",
  path: null,
  ...staticOgImage(OG_IMAGES.puppyFinder),
  robots: { index: false, follow: false, googleBot: { index: false, follow: false } },
});

export default async function PuppyFinderResultsPage({ params }: { params: { token: string } }) {
  const proposal = await getProposalByToken(params.token);
  if (!proposal) notFound();

  const admin = createPuppyFinderReadClient();

  const { data: contact } = await admin
    .from("contacts")
    .select("first_name, display_name")
    .eq("id", proposal.contact_id)
    .maybeSingle();

  let inquiryBreed: string | null = null;
  if (proposal.inquiry_id) {
    const { data: inquiry } = await admin
      .from("inquiries")
      .select("breed")
      .eq("id", proposal.inquiry_id)
      .maybeSingle();
    inquiryBreed = inquiry?.breed || null;
  }

  const firstName = contact?.first_name || contact?.display_name || "there";
  const selectedOption = proposal.options.find((o) => o.is_selected);

  return (
    <>
      <ResultsHeader firstName={firstName} breed={inquiryBreed} />

      {proposal.status !== "proposed" &&
        (proposal.status === "deposit_confirmed" ? (
          <div className="pfr-banner pfr-banner--secured">
            <div className="pfr-banner-title">🎉 Your puppy is secured!</div>
            <p className="pfr-banner-body">
              Your deposit for {selectedOption?.name || selectedOption?.breed || "your puppy"} has been confirmed.
              We&rsquo;ll be in touch with next steps.
            </p>
          </div>
        ) : (
          <div className="pfr-banner pfr-banner--pending">
            <div className="pfr-banner-title">
              You selected {selectedOption?.name || selectedOption?.breed || "your puppy"}!
            </div>
            <p className="pfr-banner-body">
              A deposit is required to secure your puppy. We&rsquo;ll contact you with the next steps.
            </p>
          </div>
        ))}

      <ProcessSteps />

      <div className="pfr-options">
        {proposal.options.length === 0 ? (
          <div className="pfr-empty">We&rsquo;re still finding the perfect puppies for you. Check back soon!</div>
        ) : (
          proposal.options.map((option, index) => (
            <OptionRow
              key={option.id}
              token={params.token}
              option={option}
              proposalStatus={proposal.status}
              isFirst={index === 0}
            />
          ))
        )}
      </div>
    </>
  );
}
