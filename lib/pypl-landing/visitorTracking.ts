/**
 * Landing-page visitor tracking for the PickYourPuppyLive.com webinar page
 * ("/"). On GHL this ran from the funnel's tracking code; the recovered
 * custom code doesn't include it, so the webinar page recorded no visitors
 * after the move (only "/start", whose custom code carries its own copy).
 *
 * Same behaviour as that /start copy, so the two pages count one visitor
 * once: the same localStorage keys, the same endpoint
 * (app/api/analytics/landing-track, CORS-limited to this domain) and the
 * same pp_lv handoff on links to thepuppyplugs.com. Additions: the page's
 * own path, and ?pp_test=1 visits use a throwaway "test_" id that every
 * count and the visitor alert ignore. Sends no names, emails or phone
 * numbers; any failure is swallowed so the page is never affected.
 */
export function landingVisitorTrackingScript(): string {
  return `<script>
(function () {
  'use strict';
  try {
    var TRACK_ENDPOINT = 'https://thepuppyplugs.com/api/analytics/landing-track';
    var DEST_HOST = 'thepuppyplugs.com';
    var VISITOR_KEY = 'tpp_landing_visitor_id';
    var SESSION_KEY = 'tpp_landing_session';
    var SESSION_TIMEOUT = 30 * 60 * 1000;

    function createId() {
      if (window.crypto && typeof window.crypto.randomUUID === 'function') return window.crypto.randomUUID();
      return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
        var r = Math.random() * 16 | 0;
        return (c === 'x' ? r : (r & 3 | 8)).toString(16);
      });
    }
    function getParam(name) {
      try { return new URLSearchParams(window.location.search).get(name); } catch (e) { return null; }
    }
    var testMode = getParam('pp_test') === '1';

    function getLandingVisitorId() {
      if (testMode) return 'test_' + createId();
      try {
        var id = localStorage.getItem(VISITOR_KEY);
        if (!id) { id = createId(); localStorage.setItem(VISITOR_KEY, id); }
        return id;
      } catch (e) { return createId(); }
    }
    function getLandingSessionId() {
      var now = Date.now();
      var session = null;
      try { session = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null'); } catch (e) {}
      if (!session || !session.id || !session.lastSeen || (now - session.lastSeen) > SESSION_TIMEOUT) {
        session = { id: createId(), lastSeen: now };
      } else {
        session.lastSeen = now;
      }
      try { localStorage.setItem(SESSION_KEY, JSON.stringify(session)); } catch (e) {}
      return session.id;
    }

    var landingVisitorId = getLandingVisitorId();
    var landingSessionId = getLandingSessionId();

    try {
      fetch(TRACK_ENDPOINT, {
        method: 'POST',
        mode: 'cors',
        credentials: 'omit',
        keepalive: true,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          landingVisitorId: landingVisitorId,
          landingSessionId: landingSessionId,
          path: window.location.pathname || '/',
          utmSource: getParam('utm_source'),
          utmMedium: getParam('utm_medium'),
          utmCampaign: getParam('utm_campaign'),
          utmContent: getParam('utm_content'),
          utmTerm: getParam('utm_term'),
          fbclid: getParam('fbclid')
        })
      }).catch(function () {});
    } catch (e) {}

    function wireLinks() {
      var links = document.querySelectorAll('a[href]');
      for (var i = 0; i < links.length; i++) {
        try {
          var url = new URL(links[i].href, window.location.href);
          if (url.hostname !== DEST_HOST && url.hostname !== 'www.' + DEST_HOST) continue;
          url.searchParams.set('pp_lv', landingVisitorId);
          links[i].href = url.toString();
        } catch (e) {}
      }
    }
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', wireLinks, { once: true });
    } else {
      wireLinks();
    }
  } catch (e) {
    // Tracking must never interfere with the page.
  }
})();
</script>`;
}
