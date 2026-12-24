import { META_PIXEL_ID, META_PIXEL_SCRIPT_URL } from "./config";
import { NON_PRODUCTION_HOSTNAME_SUBSTRINGS } from "../analytics/environment";

/**
 * Meta Pixel for the PickYourPuppyLive.com landing pages (plain HTML, see
 * lib/pypl-landing/render.ts). Returns one <script> for the page <head>:
 *
 *   1. Meta base code + PageView: skipped on non-production hosts
 *      (localhost, *.netlify.app) and when the browser sends Global
 *      Privacy Control. Automatic configuration is off.
 *   2. "Reserve Your Free Seat" clicks: the custom event
 *      WebinarRegistrationClick. This is a click, not a registration; the
 *      registration itself is counted on ThePuppyPlugs.com
 *      (CompleteRegistration) only after the server saves it.
 *   3. Registration links carry the visitor's UTM parameters and fbclid
 *      over to thepuppyplugs.com/inquire, so the pixel there keeps the ad
 *      attribution (it sets its own _fbc cookie from fbclid). Applied even
 *      when the pixel is off, as it shares nothing with Meta by itself.
 *
 * Everything is wrapped in try/catch: a blocked or failed pixel never
 * changes the page, its countdown or its links.
 */
export function metaPixelLandingScript(): string {
  const config = {
    pixelId: META_PIXEL_ID,
    scriptUrl: META_PIXEL_SCRIPT_URL,
    nonProd: NON_PRODUCTION_HOSTNAME_SUBSTRINGS,
  };
  return `<script>
(function () {
  var C = ${JSON.stringify(config)};
  var FORWARD = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term", "utm_id", "fbclid"];
  var pixelOn = false;

  try {
    var host = String(window.location.hostname || "").toLowerCase();
    var nonProd = false;
    for (var i = 0; i < C.nonProd.length; i++) {
      if (host.indexOf(C.nonProd[i]) !== -1) nonProd = true;
    }
    if (C.pixelId && !nonProd && navigator.globalPrivacyControl !== true) {
      !function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?
      n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;
      n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;
      t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,
      document,'script',C.scriptUrl);
      window.fbq("set", "autoConfig", false, C.pixelId);
      window.fbq("init", C.pixelId);
      window.fbq("track", "PageView");
      pixelOn = true;
    }
  } catch (e) {}

  function isRegistrationLink(a) {
    try {
      var u = new URL(a.href, window.location.href);
      var h = u.hostname.toLowerCase();
      return (h === "thepuppyplugs.com" || h === "www.thepuppyplugs.com") &&
        u.pathname === "/inquire" && u.searchParams.get("type") === "pypl";
    } catch (e) {
      return false;
    }
  }

  function registrationLinks() {
    var out = [];
    var links = document.querySelectorAll("a[href]");
    for (var i = 0; i < links.length; i++) {
      if (isRegistrationLink(links[i])) out.push(links[i]);
    }
    return out;
  }

  function forwardAttribution() {
    try {
      var here = new URLSearchParams(window.location.search);
      var links = registrationLinks();
      for (var i = 0; i < links.length; i++) {
        var u = new URL(links[i].href, window.location.href);
        var changed = false;
        for (var k = 0; k < FORWARD.length; k++) {
          var v = here.get(FORWARD[k]);
          if (v && !u.searchParams.has(FORWARD[k])) {
            u.searchParams.set(FORWARD[k], v);
            changed = true;
          }
        }
        if (changed) links[i].href = u.toString();
      }
    } catch (e) {}
  }

  try {
    document.addEventListener("click", function (ev) {
      try {
        if (!pixelOn || !window.fbq) return;
        var el = ev.target;
        while (el && el.tagName !== "A") el = el.parentElement;
        if (!el || !isRegistrationLink(el)) return;
        window.fbq("trackCustom", "WebinarRegistrationClick", {
          content_name: "Pick Your Puppy Live",
          cta_position: registrationLinks().indexOf(el) + 1
        });
      } catch (e) {}
    }, true);

    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", forwardAttribution);
    } else {
      forwardAttribution();
    }
  } catch (e) {}
})();
</script>`;
}
