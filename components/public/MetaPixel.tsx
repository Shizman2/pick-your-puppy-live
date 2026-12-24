"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { metaPageView } from "../../lib/meta-pixel/client";

/**
 * Meta Pixel PageView. Mounted once in the root layout, which stays
 * mounted across client-side navigation, so the pixel is initialised once
 * per page load and each route change sends exactly one PageView. Pages
 * that must not be tracked (admin, partner portal, waiting room, token
 * URLs) are filtered inside metaPageView - see lib/meta-pixel/.
 */
export default function MetaPixel() {
  const pathname = usePathname();

  useEffect(() => {
    if (!pathname) return;
    metaPageView(pathname);
  }, [pathname]);

  return null;
}
