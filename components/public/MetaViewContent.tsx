"use client";

import { useEffect } from "react";
import { metaTrackPuppyView } from "../../lib/meta-pixel/client";

/**
 * Meta Pixel ViewContent for one puppy listing. Deferred one tick so the
 * page's PageView (fired by the root layout's MetaPixel) goes first; the
 * cleanup cancels a pending call if React re-mounts the page.
 */
export default function MetaViewContent({ slug, name, breed }: { slug: string; name: string; breed?: string | null }) {
  useEffect(() => {
    const timer = window.setTimeout(() => metaTrackPuppyView({ slug, name, breed }), 0);
    return () => window.clearTimeout(timer);
  }, [slug, name, breed]);

  return null;
}
