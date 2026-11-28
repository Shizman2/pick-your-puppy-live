import type { Metadata } from "next";

/**
 * Social-sharing (Open Graph / Twitter) metadata for the public site.
 *
 * Every URL emitted here is absolute on the production domain, so
 * Facebook, iMessage, X, etc. can fetch it no matter which host
 * (preview deploy, localhost) rendered the page.
 *
 * Next.js replaces a parent's `openGraph` / `twitter` objects wholesale
 * rather than merging them, so each public page builds its full set
 * through buildPageMetadata() - otherwise it would inherit another
 * page's og:url / og:title.
 */
export const SITE_URL = "https://thepuppyplugs.com";
export const SITE_NAME = "The Puppy Plugs";

export const OG_IMAGES = {
  homepage: "/og/homepage.jpg",
  puppyFinder: "/og/puppy-finder.jpg",
  affiliatePartner: "/og/affiliate-partner.jpg",
} as const;

// public/og/*.jpg are all exported at 1200x630.
const STATIC_OG_SIZE = { width: 1200, height: 630 };

export const DEFAULT_DESCRIPTION =
  "There's a better way to find your new puppy. Browse available puppies, or tell us what you're looking for and we'll find the right puppy for you.";

export function absoluteUrl(pathOrUrl: string): string {
  if (/^https?:\/\//i.test(pathOrUrl)) return pathOrUrl;
  return new URL(pathOrUrl, SITE_URL).toString();
}

type PageMetadataInput = {
  /** Full <title>, e.g. "FAQ – ThePuppyPlugs.com". */
  title: string;
  description?: string;
  /**
   * Site path of this page, e.g. "/faq". Pass null for private pages
   * (tokenized links) so no canonical / og:url is emitted at all.
   */
  path: string | null;
  /** Site path or absolute URL. Defaults to the homepage OG image. */
  image?: string;
  imageAlt?: string;
  /** Set only when the real pixel size is known (static OG files). */
  imageSize?: { width: number; height: number };
  robots?: Metadata["robots"];
};

export function buildPageMetadata({
  title,
  description = DEFAULT_DESCRIPTION,
  path,
  image,
  imageAlt,
  imageSize,
  robots,
}: PageMetadataInput): Metadata {
  const url = path === null ? null : absoluteUrl(path);
  const isDefaultImage = !image;
  const imageUrl = absoluteUrl(image || OG_IMAGES.homepage);
  const size = imageSize || (isDefaultImage ? STATIC_OG_SIZE : undefined);
  const alt = imageAlt || title;

  return {
    title,
    description,
    ...(url ? { alternates: { canonical: url } } : {}),
    openGraph: {
      type: "website",
      siteName: SITE_NAME,
      title,
      description,
      ...(url ? { url } : {}),
      images: [{ url: imageUrl, alt, ...(size || {}) }],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [{ url: imageUrl, alt }],
    },
    ...(robots ? { robots } : {}),
  };
}

/** For the static marketing pages that have their own 1200x630 OG file. */
export function staticOgImage(image: string) {
  return { image, imageSize: STATIC_OG_SIZE };
}

type PuppyForMetadata = {
  name: string | null;
  slug: string;
  breed: string;
  description: string | null;
  photo_urls: string[] | null;
};

function summarize(text: string, max = 200): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max);
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut).replace(/[\s,.;:–-]+$/, "")}…`;
}

/** The puppy's primary listing photo: the first photo in its gallery order. */
export function puppyPrimaryPhoto(puppy: Pick<PuppyForMetadata, "photo_urls">): string | null {
  const photos = Array.isArray(puppy.photo_urls) ? puppy.photo_urls.filter(Boolean) : [];
  return photos[0] || null;
}

/**
 * Listing metadata built from the live puppy row on every (re)render, so
 * when the primary photo changes (upload/remove/reorder all revalidate
 * /puppies/[slug]) the shared image changes with it. New uploads get a
 * new storage filename, so social caches see a new image URL too.
 * Falls back to the homepage OG image only if the puppy has no photos.
 */
export function buildPuppyMetadata(
  puppy: PuppyForMetadata,
  opts: { title?: string; path?: string; robots?: Metadata["robots"] } = {},
): Metadata {
  const name = (puppy.name || "").trim();
  const heading = name && name.toLowerCase() !== puppy.breed.toLowerCase() ? `${name} – ${puppy.breed} Puppy` : `${puppy.breed} Puppy`;
  const description = puppy.description?.trim()
    ? summarize(puppy.description)
    : `Meet ${name || "this"} ${name ? `the ${puppy.breed}` : `${puppy.breed} puppy`} at The Puppy Plugs. See photos, details, and how to bring them home.`;
  const photo = puppyPrimaryPhoto(puppy);

  return buildPageMetadata({
    title: opts.title || `${heading} – ThePuppyPlugs.com`,
    description,
    path: opts.path || `/puppies/${encodeURIComponent(puppy.slug)}`,
    image: photo || undefined,
    imageAlt: `${name || puppy.breed}, ${puppy.breed} puppy`,
    robots: opts.robots,
  });
}
