/**
 * Operations Guide content (Admin -> Operations Guide).
 *
 * Plain data, client-safe. Written from the systems as built: the event admin
 * (/admin), Invite to Showcase, the email/SMS/invite schedulers (Netlify
 * scheduled functions, every 5 minutes, production only), Roezan lists and
 * custom events, the PUPPY keyword webhook, Contacts and Analytics.
 *
 * Rules for editing this file:
 *  - Never put a secret value here. Setting NAMES (ROEZAN_API_KEY ...) are
 *    fine; their values never are. lib/opsGuide/guides.test.ts checks this.
 *  - Step ids are stored in each browser's checklist progress. Keep them
 *    stable; renaming one just unticks that step.
 *  - Text may use these tokens, filled in from the current show:
 *      {{show_date}}       e.g. Saturday, December 26, 2026 at 6:00 PM EST
 *      {{list_date}}       e.g. December 26, 2026 (the Roezan list name date)
 *      {{show_page_url}}   the private attendee link (same for everyone)
 *      {{utm_date}}        e.g. 2026-12-26 (for utm_campaign names)
 *    Link hrefs may use {{show_page}} (relative /show/<slug>).
 */

export type GuideLink = { label: string; href: string };

export type GuideStep = {
  id: string;
  title: string;
  /** Paragraphs. A paragraph starting with "- " is shown as a bullet. */
  body: string[];
  links: GuideLink[];
  /** How to check the step worked. */
  verify: string;
};

export type Guide = {
  slug: string;
  title: string;
  summary: string;
  /**
   * true: the checklist starts fresh for every new show date (weekly use).
   * false: one checklist, kept until you clear it.
   */
  perShow: boolean;
  /** Short explanation shown at the top of the guide. */
  intro: string[];
  steps: GuideStep[];
};

export const SITE = "https://thepuppyplugs.com";

const L = {
  pypl: { label: "Pick Your Puppy Live (show settings)", href: "/admin" },
  templates: { label: "Email templates", href: "/admin#email-templates" },
  invite: { label: "Invite to Showcase", href: "/admin/invite" },
  contacts: { label: "Contacts", href: "/admin/contacts" },
  messages: { label: "Messages", href: "/admin/messages" },
  tasks: { label: "Tasks", href: "/admin/tasks" },
  sales: { label: "Sales & Payments", href: "/admin/sales" },
  puppies: { label: "Puppies", href: "/admin/puppies" },
  analytics: { label: "Analytics", href: "/admin/analytics" },
  dashboard: { label: "Dashboard", href: "/admin/dashboard" },
  media: { label: "Banner & Media Manager", href: "/admin/media" },
  showPage: { label: "Private show page", href: "{{show_page}}" },
  homepage: { label: "Homepage", href: "/" },
  landing: { label: "pickyourpuppylive.com", href: "https://pickyourpuppylive.com" },
  register: { label: "Registration form", href: "/inquire?type=pypl" },
  roezan: { label: "Roezan", href: "https://app.roezan.com" },
  netlify: { label: "Netlify", href: "https://app.netlify.com" },
  resend: { label: "Resend: sent emails", href: "https://resend.com/emails" },
  adsManager: { label: "Meta Ads Manager", href: "https://adsmanager.facebook.com" },
  fbDebugger: { label: "Facebook Sharing Debugger", href: "https://developers.facebook.com/tools/debug/" },
  guideWeekly: { label: "Guide: Weekly Live Showcase Setup", href: "/admin/guide/weekly-setup" },
  guideSms: { label: "Guide: Roezan SMS", href: "/admin/guide/roezan-sms" },
  guideKeyword: { label: "Guide: PUPPY Keyword", href: "/admin/guide/puppy-keyword" },
  guideTrouble: { label: "Guide: Troubleshooting", href: "/admin/guide/troubleshooting" },
  guideInvite: { label: "Guide: Email Invitations", href: "/admin/guide/email-invitations" },
} satisfies Record<string, GuideLink>;

export const GUIDES: Guide[] = [
  {
    slug: "weekly-setup",
    title: "Weekly Live Showcase Setup",
    summary: "Set the new show date, connect this show's Roezan list, check the emails and publish.",
    perShow: true,
    intro: [
      "Do this once for every new showcase. There is one show record: you move it to the next date. The private attendee link stays the same every week.",
      "This checklist is tied to the show date. When you set a new date, it starts empty again.",
    ],
    steps: [
      {
        id: "date",
        title: "Set the show date and time",
        body: [
          "On the Pick Your Puppy Live page, under \"Live show date and time\", choose the date and time and the time zone (Eastern for the regular show). Then press Save draft (or Publish if the show is already live on the site).",
          "- Changing the date clears the Roezan list ID on purpose, because every show needs its own Roezan list (steps 4 and 5).",
          "- Invitations still waiting for the previous date are stopped automatically.",
        ],
        links: [L.pypl],
        verify: "The Invite to Showcase page header shows the new date and time, and pickyourpuppylive.com shows the same date (it's always shown in Eastern time).",
      },
      {
        id: "messages",
        title: "Check the countdown start and page messages",
        body: [
          "Under \"Countdown page start\", pick Start immediately (usual) or a custom start. Review the headlines and messages: Scheduled, Countdown, Live, and the private waiting-room and live-show messages.",
          "Update the featured image if it shows a previous litter.",
        ],
        links: [L.pypl, L.media],
        verify: "Use the Preview buttons (Scheduled, Countdown, Live) at the bottom of the page. Each opens the private show page in that state without changing the real show.",
      },
      {
        id: "live-link",
        title: "Paste this week's live stream link",
        body: [
          "Under \"Live show link\", paste the link people use to join the stream. It stays hidden until the countdown ends, then the Enter Live Show button uses it.",
        ],
        links: [L.pypl],
        verify: "Open the stream link yourself in a private browser window and confirm it's this week's stream. (The Live preview never reveals the real link; its button is a placeholder.)",
      },
      {
        id: "roezan-list",
        title: "Create this show's Roezan list and custom event",
        body: [
          "In Roezan, create a new list named with the show date, for example \"Pick Your Puppy Live – {{list_date}}\". The date in the name is required: the site refuses to add anyone to a list whose name doesn't contain the show's date.",
          "Create (or copy) the Roezan custom event for this show, connect it to the new list, and set its Webinar Join URL to the private attendee link: {{show_page_url}}. Everyone gets the same link.",
          "Set the custom event's confirmation and reminder texts to this show's time.",
        ],
        links: [L.roezan, L.guideSms],
        verify: "In Roezan, the list shows the new date in its name and has 0 contacts, and the custom event shows the list, the show time and the join URL above.",
      },
      {
        id: "list-id",
        title: "Enter the new Roezan list ID and save",
        body: [
          "On the Pick Your Puppy Live page, under \"Text message reminders (Roezan)\", enter the new list's ID number and save. A list that already held a previous show's registrants is refused.",
        ],
        links: [L.pypl],
        verify: "Saving shows no error, and after a reload the field still shows the new ID with the line \"This show: 0 on the Roezan list · 0 waiting · 0 failed …\".",
      },
      {
        id: "homepage",
        title: "Check the homepage display",
        body: [
          "Under \"Homepage Display\": event title, registration link (normally {{site}}/inquire?type=pypl), banner image, and the two switches \"Show banner on homepage\" and \"Show countdown on homepage\".",
        ],
        links: [L.pypl, L.homepage],
        verify: "After publishing (step 8), the homepage shows the countdown to the new date, and the Reserve Your FREE Seat button opens the registration form.",
      },
      {
        id: "emails",
        title: "Review the show emails and send yourself a test",
        body: [
          "Under Email templates, check the four automatic emails: Registration Confirmation (right after someone registers), 24-Hour Reminder, 1-Hour Reminder and We're Live (at showtime). Each can be turned off separately.",
          "Use \"Send a test email\" with your own address. Tests use a sample name and the current show date.",
        ],
        links: [L.templates],
        verify: "The test email arrives within a minute or two and shows the new date and time. If not, see Troubleshooting.",
      },
      {
        id: "publish",
        title: "Publish the show",
        body: [
          "Press Publish at the bottom of the Pick Your Puppy Live page. The reminder emails, text sync and invitations only run for a published show.",
        ],
        links: [L.pypl, L.showPage],
        verify: "The page says \"Published.\" and the private show page opens with the countdown (not a not-found page).",
      },
      {
        id: "test-registration",
        title: "Register yourself as a test",
        body: [
          "Open the registration form and register with your own name, email and mobile number, and tick the text message box.",
          "This sends you the real confirmation email and confirmation text, so you'll know both are working for this show.",
        ],
        links: [L.register, L.contacts],
        verify: "Within about 5 minutes: the confirmation email arrives, your contact shows under Contacts → PYPL Registered, the Roezan line on the show page counts 1 on the list, and Roezan's confirmation text arrives.",
      },
    ],
  },
  {
    slug: "ad-campaign",
    title: "Advertising Campaign Launch",
    summary: "Build a tracked link, launch the ad, log the spend and watch registrations.",
    perShow: true,
    intro: [
      "Ads are created in Meta Ads Manager (or another ad platform). The site doesn't connect to the ad platforms: you track clicks with UTM tags and log spend yourself.",
      "Ads send people to the show landing page, https://pickyourpuppylive.com. Its Reserve Your Free Seat buttons open the registration form.",
      "Good to know: Analytics doesn't record visits to pickyourpuppylive.com yet. Use Ads Manager for clicks, and count registrations in Contacts → PYPL Registered.",
    ],
    steps: [
      {
        id: "ready",
        title: "Make sure this week's show is set up and published",
        body: ["Finish the Weekly Live Showcase Setup first, including your test registration. Ads should never send people to an old date."],
        links: [L.guideWeekly, L.landing],
        verify: "pickyourpuppylive.com shows this week's date, and its Reserve Your Free Seat button opens the registration form.",
      },
      {
        id: "utm-link",
        title: "Build the tracked ad link",
        body: [
          "Send ad clicks to the show landing page. Add UTM tags so each ad's clicks are labeled:",
          "- https://pickyourpuppylive.com/?utm_source=facebook&utm_medium=paid&utm_campaign=pypl-{{utm_date}}",
          "Use utm_source=facebook or instagram for Meta ads, and utm_content to tell ads apart (for example utm_content=video1).",
        ],
        links: [L.landing],
        verify: "Open the link: pickyourpuppylive.com loads with this week's date, and the address bar still shows the utm_ tags.",
      },
      {
        id: "share-preview",
        title: "Check the link preview",
        body: ["Paste the link into the Facebook Sharing Debugger and press Scrape Again so Facebook picks up the current image and title."],
        links: [L.fbDebugger],
        verify: "The debugger shows the Pick Your Puppy Live title and image, with no errors.",
      },
      {
        id: "create-ad",
        title: "Create and schedule the ad",
        body: [
          "In Meta Ads Manager, use the tracked link as the website URL. Make sure the ad text matches the show date and time ({{show_date}}).",
          "Set the ad to end at the show start time so you don't pay for clicks after registration closes.",
        ],
        links: [L.adsManager],
        verify: "Ads Manager shows the ad as In review or Active, with the correct URL and an end date at showtime.",
      },
      {
        id: "test-click",
        title: "Test the ad link end to end",
        body: [
          "On your phone, open the tracked link (or the ad's preview in Ads Manager) and tap Reserve Your Free Seat.",
        ],
        links: [L.landing, L.register],
        verify: "The landing page shows this week's date and time, and the button opens the Pick Your Puppy Live registration form.",
      },
      {
        id: "spend",
        title: "Log the ad spend",
        body: [
          "In Analytics (or the Dashboard), use the Ad Spend card: date, amount, platform (Meta, Google, TikTok, Other) and the campaign name. Use the same name as utm_campaign so they're easy to match.",
          "Log spend daily or once at the end, whichever you'll keep up with.",
        ],
        links: [L.analytics, L.dashboard],
        verify: "The entry appears in the Ad Spend list with the right amount and platform.",
      },
      {
        id: "daily-check",
        title: "Check results every day until the show",
        body: [
          "Compare link clicks in Ads Manager with new registrations in Contacts → PYPL Registered (sorted Newest). Pause ads that bring clicks but no registrations.",
        ],
        links: [L.adsManager, L.contacts],
        verify: "You can name today's registration count and today's spend. Spend divided by registrations = your cost per registration.",
      },
    ],
  },
  {
    slug: "go-live",
    title: "Go-Live Checklist",
    summary: "Show-day checks from the morning through showtime.",
    perShow: true,
    intro: [
      "Use this on show day. The emails and text reminders send themselves; these checks confirm they did and that people can get in.",
      "The schedulers run every 5 minutes on the live site, so allow a few minutes after each scheduled time.",
    ],
    steps: [
      {
        id: "morning",
        title: "Morning: show is published with the right date",
        body: ["Open the Pick Your Puppy Live page and the homepage."],
        links: [L.pypl, L.homepage, L.landing],
        verify: "The show is Published, the date and time are today's, and the homepage and pickyourpuppylive.com countdowns point to today.",
      },
      {
        id: "reminder-24h",
        title: "Confirm the 24-hour reminder went out",
        body: ["Check the inbox you used for your test registration. You can also look at Resend's list of sent emails."],
        links: [L.resend],
        verify: "Your 24-Hour Reminder arrived yesterday around this time and shows the right date and the private show page button.",
      },
      {
        id: "sms-status",
        title: "Check the text reminder sync",
        body: [
          "On the Pick Your Puppy Live page, read the line under \"Text message reminders (Roezan)\".",
          "- On the Roezan list: added and will get Roezan's texts.",
          "- Waiting: will be tried again within minutes.",
          "- Failed: needs a look (see Troubleshooting).",
          "- Not sent: no text consent, opted out or unusable number. This is normal.",
        ],
        links: [L.pypl, L.roezan],
        verify: "Failed is 0, Waiting is 0 or falling, and the number on the Roezan list roughly matches the contact count on this show's list in Roezan.",
      },
      {
        id: "stream",
        title: "Test the stream link",
        body: ["Open the live stream link from the show settings in a private window on your phone."],
        links: [L.pypl],
        verify: "The stream opens and is this week's stream.",
      },
      {
        id: "reminder-1h",
        title: "One hour before: 1-hour reminders",
        body: ["The 1-Hour Reminder email goes out about an hour before the show. Roezan sends its reminder texts on the custom event's own schedule."],
        links: [L.resend, L.roezan],
        verify: "Your 1-Hour Reminder email arrives, and your reminder text arrives if the custom event has one at this time.",
      },
      {
        id: "waiting-room",
        title: "10 minutes before: open the waiting room",
        body: ["Open the private attendee link ({{show_page_url}}) on your phone, as an attendee would."],
        links: [L.showPage],
        verify: "The countdown is running and shows minutes, not days.",
      },
      {
        id: "showtime",
        title: "At showtime: page switches to live",
        body: ["Refresh the private show page at the start time. The We're Live email goes out at showtime."],
        links: [L.showPage, L.resend],
        verify: "The Enter Live Show button appears and opens the stream, and the We're Live email arrives within about 5 minutes.",
      },
      {
        id: "during",
        title: "During the show: watch messages and PUPPY texts",
        body: [
          "Keep Messages open for questions. If you tell viewers to text PUPPY, new texters appear under Contacts → PUPPY Text Leads.",
          "Invitations stop by themselves at showtime: nothing to turn off.",
        ],
        links: [L.messages, L.contacts],
        verify: "New website messages show an unread badge on Messages, and the PUPPY Text Leads count goes up as people text.",
      },
    ],
  },
  {
    slug: "post-show",
    title: "Post-Show Follow-Up",
    summary: "Follow up with registrants and PUPPY texters, record sales, and get ready for next week.",
    perShow: true,
    intro: [
      "Nothing is sent automatically after the show: there's no replay or follow-up email. Follow-up is done from the CRM.",
      "Attendance isn't tracked, so work from the registration list and the people who texted or messaged you.",
    ],
    steps: [
      {
        id: "registrants",
        title: "Review this show's registrants",
        body: ["Open Contacts → PYPL Registered, sorted Newest. Open anyone who asked about a puppy during the show."],
        links: [L.contacts],
        verify: "Each contact's profile shows their registration and any messages in the activity timeline.",
      },
      {
        id: "keyword-leads",
        title: "Follow up with PUPPY text leads",
        body: [
          "Open Contacts → PUPPY Text Leads (sorted by latest text). People who weren't in the CRM before appear as \"PUPPY Text Lead\" with only a phone number.",
          "Reply personally. Texting PUPPY is not consent to marketing texts, so don't add them to promotional lists unless they agree.",
          "When you learn a name, edit the contact. If they later fill in the website form with the same phone number, their name and email are added to the same contact automatically.",
        ],
        links: [L.contacts, L.guideKeyword],
        verify: "Everyone in the filter has a status other than New, or a follow-up task.",
      },
      {
        id: "statuses",
        title: "Update lead statuses and set follow-ups",
        body: [
          "On each warm lead, set the status (Contacted, Interested, Needs Follow-Up, Reserved) and add a task with a due date for the next touch.",
        ],
        links: [L.contacts, L.tasks],
        verify: "Tasks lists the follow-ups with due dates, and Contacts → Needs Follow-Up shows the people you marked.",
      },
      {
        id: "messages",
        title: "Answer every open message",
        body: ["Work through Messages until the unread badge is gone."],
        links: [L.messages],
        verify: "The Messages item in the sidebar has no unread number.",
      },
      {
        id: "sales",
        title: "Record reservations and sales",
        body: ["Add each deposit or sale under Sales & Payments, and update the puppy's status under Puppies."],
        links: [L.sales, L.puppies],
        verify: "The sale appears in Sales & Payments, and the puppy's status is updated under Puppies.",
      },
      {
        id: "spend-final",
        title: "Log final ad spend and compare",
        body: ["Add any spend you haven't logged, then compare spend against registrations and sales for this show."],
        links: [L.analytics, L.dashboard],
        verify: "The Dashboard's marketing numbers include this show's spend.",
      },
      {
        id: "next-week",
        title: "Get ready for the next show",
        body: [
          "When you're ready, set the next show date (Weekly Live Showcase Setup). Until then, consider turning off \"Show countdown on homepage\" so visitors don't see a finished show.",
          "The weekly checklists start fresh automatically when the date changes.",
        ],
        links: [L.guideWeekly, L.pypl],
        verify: "The homepage shows either the next show's countdown or no countdown.",
      },
    ],
  },
  {
    slug: "roezan-sms",
    title: "Roezan SMS Setup and Management",
    summary: "How show reminder texts work, the weekly Roezan list, testing, and pausing.",
    perShow: false,
    intro: [
      "How it works: people who tick the optional text box when they register are saved with their text consent. Every 5 minutes the site adds them to this show's Roezan list. Roezan's custom event, connected to that list, sends the confirmation and reminder texts.",
      "The site never sends texts itself, never adds anyone who didn't tick the box, and never adds anyone to a list that isn't named for the current show's date.",
    ],
    steps: [
      {
        id: "settings",
        title: "Check the Netlify settings (names only)",
        body: [
          "In Netlify, under Site configuration → Environment variables, these settings control texts:",
          "- ROEZAN_API_KEY: the Roezan API key (secret, never share or paste it anywhere else).",
          "- ROEZAN_SYNC_ENABLED: must be true for anyone to be added.",
          "- ROEZAN_SMS_ONLY_TO (optional): test mode. When set, only those phone numbers are added.",
          "Changes only take effect after a new deploy.",
        ],
        links: [L.netlify],
        verify: "The names are listed in Netlify. You don't need to open or copy any value.",
      },
      {
        id: "weekly-list",
        title: "Every show: create a new list named with the show date",
        body: [
          "In Roezan, create a list called \"Pick Your Puppy Live – {{list_date}}\". Never reuse a previous show's list: the site refuses a list that already held another show's registrants.",
        ],
        links: [L.roezan],
        verify: "The new list exists in Roezan, contains the show date in its name and has 0 contacts.",
      },
      {
        id: "custom-event",
        title: "Every show: connect the custom event",
        body: [
          "Set the custom event to use the new list and this show's time. For the Webinar Join URL, use the private attendee link: {{show_page_url}}. All registrants share this one link.",
          "Write the reminder texts in Roezan. Include the show time and \"Reply STOP to opt out\" (Roezan handles STOP).",
        ],
        links: [L.roezan],
        verify: "The custom event shows the new list, the correct date and time, and the join URL above.",
      },
      {
        id: "list-id",
        title: "Every show: enter the list ID in the show settings",
        body: [
          "Enter the list's ID under \"Text message reminders (Roezan)\" and save. Changing the show date clears this field, so do this after setting the date.",
        ],
        links: [L.pypl],
        verify: "After a reload the ID is still there, with the line \"This show: … on the Roezan list\" below it.",
      },
      {
        id: "test",
        title: "Test with your own number",
        body: ["Register on the form with your own mobile number and the text box ticked."],
        links: [L.register, L.pypl],
        verify: "Within about 5 minutes, the show page counts you on the Roezan list, your number appears on the list in Roezan, and the confirmation text arrives.",
      },
      {
        id: "monitor",
        title: "Read the status line",
        body: [
          "- On the Roezan list: done.",
          "- Waiting: tried again automatically within minutes. A setup problem (wrong list, sync off) also shows here as Waiting.",
          "- Failed: Roezan refused the number after several tries.",
          "- Not sent: no consent, opted out or an unusable number. These are never sent.",
        ],
        links: [L.pypl, L.guideTrouble],
        verify: "Failed stays at 0 and Waiting returns to 0 within 10–15 minutes of a new registration.",
      },
      {
        id: "pause",
        title: "Know how to pause texts",
        body: [
          "To stop adding people to Roezan: in Netlify set ROEZAN_SYNC_ENABLED to false and redeploy. Registrations keep their consent and wait; turning it back on adds them.",
          "To stop texts already scheduled for people on the list, pause the custom event in Roezan.",
        ],
        links: [L.netlify, L.roezan],
        verify: "After a new registration with the text box ticked, Waiting goes up and the On the Roezan list count stays the same.",
      },
    ],
  },
  {
    slug: "puppy-keyword",
    title: "PUPPY Keyword Management",
    summary: "How PUPPY texts reach the CRM, daily review, consent rules and the Roezan webhook.",
    perShow: false,
    intro: [
      "How it works: someone texts PUPPY to your Roezan number. Roezan sends its automatic reply, then sends the text to {{site}}/api/webhooks/roezan, signed with the webhook signing secret.",
      "The site records the text, finds the contact by phone number (or creates a \"PUPPY Text Lead\" with source \"Roezan – PUPPY Keyword\" and status New), and adds an entry to the contact's activity timeline. It never sends a message and never marks the person as agreeing to marketing texts.",
      "Only the word PUPPY counts (any capitals, spaces or punctuation around it are fine). Other texts are ignored.",
    ],
    steps: [
      {
        id: "auto-reply",
        title: "Keep the keyword and auto-reply set up in Roezan",
        body: ["The PUPPY keyword and its automatic reply live in Roezan. Edit the reply text there."],
        links: [L.roezan],
        verify: "Text PUPPY to your Roezan number from your phone and the automatic reply arrives.",
      },
      {
        id: "webhook",
        title: "Check the webhook is active",
        body: [
          "In Roezan's webhook (hooks) settings there should be one message.receive webhook pointing to {{site}}/api/webhooks/roezan, not marked broken.",
          "The signing secret is stored in Netlify as ROEZAN_WEBHOOK_SECRET. Never paste it into chat, documents or code.",
          "If the webhook ever needs to be set up again, run this on your computer from the project folder. It reuses the existing secret and reads it from your clipboard, so it never appears on screen:",
          "- powershell -ExecutionPolicy Bypass -File scripts\\roezan-keyword-webhook-setup.ps1 -UseExistingSecret",
        ],
        links: [L.roezan, L.netlify],
        verify: "After you text PUPPY, Contacts → PUPPY Text Leads shows you at the top within a minute, and your profile's timeline shows the text.",
      },
      {
        id: "daily",
        title: "Review PUPPY Text Leads daily",
        body: [
          "Open Contacts → PUPPY Text Leads. It counts people, not texts, and is sorted by the latest text. The Texts column shows how many times each person texted.",
          "Contact new leads personally and update their status.",
        ],
        links: [L.contacts],
        verify: "No one in the list has been sitting at status New for more than a day.",
      },
      {
        id: "names",
        title: "Fill in names for new leads",
        body: [
          "New texters show as \"PUPPY Text Lead\". When you learn their name, edit the contact. If they fill in a website form with the same phone number, their name, email and consent are added automatically. Existing contacts are never overwritten.",
        ],
        links: [L.contacts],
        verify: "The contact's name shows in the list instead of \"PUPPY Text Lead\".",
      },
      {
        id: "consent",
        title: "Respect consent",
        body: [
          "Texting PUPPY is a request for information, not permission for marketing texts or emails. Keyword leads are created with consent off, so Invite to Showcase skips them (\"Never agreed to be contacted\") until they agree, for example by registering or filling in a website form.",
        ],
        links: [L.invite],
        verify: "On Invite to Showcase, a new keyword lead shows \"Never agreed to be contacted\" and can't be selected.",
      },
      {
        id: "pause",
        title: "Know how to pause it",
        body: [
          "To stop PUPPY texts reaching the CRM, disable the webhook in Roezan. Don't delete or change the Netlify secret. Roezan's auto-reply keeps working either way.",
        ],
        links: [L.roezan],
        verify: "While paused, a PUPPY text gets the auto-reply but doesn't appear in Contacts.",
      },
    ],
  },
  {
    slug: "email-invitations",
    title: "Email Invitations",
    summary: "Invite contacts to this week's showcase by email, safely and within the daily email limit.",
    perShow: true,
    intro: [
      "Invite to Showcase sends the Invitation email (with an unsubscribe link and your mailing address) to people who asked to hear from you. Each person is invited once per showcase.",
      "Invitations share the daily email limit with the show emails. Some room is always kept free each day for new registrants' confirmations. Extra invitations wait and go out automatically as room frees up.",
      "Waiting invitations are never sent after the show starts, if the show is unpublished, or if the show date changes.",
    ],
    steps: [
      {
        id: "address",
        title: "Save your business mailing address (once)",
        body: ["Marketing emails must include a mailing address. Invite to Showcase asks for it until it's saved."],
        links: [L.invite],
        verify: "The Business mailing address card no longer shows at the top of Invite to Showcase, and test invitations show the address at the bottom.",
      },
      {
        id: "template",
        title: "Review the Invitation email",
        body: ["Under Email templates, open Invitation. Check the subject and text, then send a test to yourself."],
        links: [L.templates],
        verify: "The test arrives with this week's date, time and registration button.",
      },
      {
        id: "test-mode",
        title: "Check whether test mode is on",
        body: [
          "While the Netlify setting PYPL_INVITE_ONLY_TO is set, a blue Test mode banner shows on Invite to Showcase and invitations can only go to the addresses in it.",
          "To invite real contacts: remove PYPL_INVITE_ONLY_TO in Netlify, then redeploy. Only do this once a test invitation to yourself looks right.",
        ],
        links: [L.invite, L.netlify],
        verify: "The banner matches what you intend: present while testing, gone when you're inviting real contacts.",
      },
      {
        id: "quick",
        title: "Send a Quick invite to yourself",
        body: [
          "Use Quick invite with your own email and tick the permission box. It's usually sent right away; if today's room is used up, it's queued and goes out automatically.",
          "Open the unsubscribe link to see the page, but don't press the button unless you want to stop invitations to that address.",
        ],
        links: [L.invite],
        verify: "The invitation arrives, its button opens the registration form, and Sent goes up by 1 in the stats.",
      },
      {
        id: "contacts",
        title: "Invite existing contacts",
        body: [
          "Under Invite contacts, start with the \"Can be invited\" filter, narrow with search or the other filters, select people, review and send.",
          "People who can't be invited show the reason (unsubscribed, never agreed to be contacted, already invited or registered, and so on) and can't be selected.",
          "If you choose more people than today's room allows, the review says so. The rest wait and go out automatically as room frees up (the limit counts the last 24 hours), but never after showtime.",
        ],
        links: [L.invite],
        verify: "The result message shows how many were sent, how many will go out automatically, and how many were skipped and why. The stats below match.",
      },
      {
        id: "share",
        title: "Share the registration link",
        body: ["Use Copy link in \"Share registration link\" for texts, social posts or emails you send yourself."],
        links: [L.invite],
        verify: "The copied link opens the registration form.",
      },
      {
        id: "track",
        title: "Track results",
        body: ["Under \"Results for this showcase\", the stats show Sent, Registered (invited people who then registered), Waiting and Failed for this showcase."],
        links: [L.invite, L.contacts],
        verify: "Waiting falls to 0 over the next runs, and Failed stays at 0 or near it.",
      },
    ],
  },
  {
    slug: "troubleshooting",
    title: "Troubleshooting",
    summary: "What to check when emails, texts, PUPPY leads, invitations or the show page don't behave.",
    perShow: false,
    intro: [
      "Tick a check once you've confirmed it's fine. Clear the checks when you start a new investigation.",
      "Good to know: the emails, text sync and invitations all run every 5 minutes, and only on the live (production) site. Nothing scheduled happens on a local copy or a preview deploy.",
      "Never paste API keys or signing secrets into chat, screenshots or documents. Netlify shows only setting names on the Environment variables list.",
    ],
    steps: [
      {
        id: "emails",
        title: "Show emails aren't arriving",
        body: [
          "- Is the show Published, with the right date? Emails only go out for a published show.",
          "- Is that email turned on in Email templates?",
          "- Has the daily email limit been reached? Look at today's count in Resend.",
          "- Is PYPL_EMAIL_ONLY_TO set in Netlify? It restricts all show emails to the listed addresses.",
          "- Check the spam folder, and search for the address in Resend's sent emails.",
        ],
        links: [L.pypl, L.templates, L.resend, L.netlify],
        verify: "A test email from Email templates arrives, and Resend lists the missing email as delivered (or explains why not).",
      },
      {
        id: "texts",
        title: "Text reminders aren't sending",
        body: [
          "- Did the person tick the text box? If not, they count as Not sent. This is correct.",
          "- Is a list ID entered for this show? Changing the date clears it.",
          "- Does the Roezan list's name contain the show date (for example {{list_date}})? Otherwise the site won't use it.",
          "- Was that list used for a previous show? Create a new one.",
          "- Is ROEZAN_SYNC_ENABLED true in Netlify, and is ROEZAN_SMS_ONLY_TO (test mode) unset when you mean to text everyone?",
          "- If people are on the list but no texts arrive, check the custom event in Roezan (list, time, active).",
        ],
        links: [L.pypl, L.roezan, L.netlify, L.guideSms],
        verify: "After fixing, Waiting drops to 0 and the On the Roezan list count goes up within 10–15 minutes.",
      },
      {
        id: "keyword",
        title: "PUPPY texts aren't showing in Contacts",
        body: [
          "- Did the auto-reply arrive? If not, the problem is the keyword in Roezan, not the site.",
          "- Is the message.receive webhook in Roezan active and not marked broken? Roezan marks a hook broken after repeated failures.",
          "- Did the text contain only PUPPY? \"Puppy please\" is ignored by design.",
          "- Check the Archived view: an archived contact who texts PUPPY is unarchived, but double-check.",
          "- If the webhook was recreated or the secret changed, run the setup script with -UseExistingSecret (PUPPY Keyword guide). Don't create a new secret unless you also update Netlify and redeploy.",
        ],
        links: [L.contacts, L.roezan, L.guideKeyword],
        verify: "A new PUPPY text from your phone appears under Contacts → PUPPY Text Leads within a minute.",
      },
      {
        id: "invites",
        title: "Invitations stuck on Waiting or Failed",
        body: [
          "- Waiting usually means today's room is used up. They go out automatically as room frees up, before showtime.",
          "- A yellow banner on Invite to Showcase explains what is missing before invitations can go out (for example no published show).",
          "- Test mode (blue banner) only allows the test addresses.",
          "- Failed: the email couldn't be delivered after automatic retries. That address isn't invited again for this showcase.",
        ],
        links: [L.invite, L.netlify],
        verify: "No yellow or red banner on Invite to Showcase, and Waiting falls with each run.",
      },
      {
        id: "countdown",
        title: "Homepage countdown or banner missing",
        body: [
          "- Is the show Published?",
          "- Are \"Show countdown on homepage\" and \"Show banner on homepage\" switched on and saved?",
          "- Is the show date in the future? After showtime the countdown ends.",
        ],
        links: [L.pypl, L.homepage],
        verify: "The homepage shows the countdown after a refresh.",
      },
      {
        id: "join",
        title: "Attendees can't join the show",
        body: [
          "- The Enter Live Show button only appears at showtime. Before that the page shows the countdown.",
          "- Is the Live show link filled in with this week's stream?",
          "- Is the time zone right? A wrong zone makes the countdown end at the wrong hour.",
          "- Give people the private attendee link: {{show_page_url}}.",
        ],
        links: [L.pypl, L.showPage],
        verify: "At showtime the private show page shows the Enter Live Show button and it opens the stream.",
      },
      {
        id: "analytics",
        title: "Ads get clicks but no registrations",
        body: [
          "- Analytics doesn't record pickyourpuppylive.com visits yet, so use Ads Manager's link clicks, not Analytics.",
          "- Does the ad link open https://pickyourpuppylive.com with this week's date?",
          "- Does Reserve Your Free Seat open the registration form, and does a test registration go through?",
          "- Is the show published? The form and emails depend on it.",
        ],
        links: [L.adsManager, L.landing, L.register],
        verify: "A test from your phone goes from the ad link to a completed registration, and you appear under Contacts → PYPL Registered.",
      },
      {
        id: "stale",
        title: "Admin page looks out of date",
        body: ["Use the Refresh button at the top right of any admin page, or reload the page. Admin pages always read the latest data."],
        links: [L.contacts],
        verify: "The new contact, message or count appears after refreshing.",
      },
    ],
  },
];

export function getGuide(slug: string): Guide | undefined {
  return GUIDES.find((g) => g.slug === slug);
}

/** The current show, as the guide needs it. All fields optional: the guide works with no show set. */
export type GuideShow = {
  showAt: string | null;
  timezone: string | null;
  slug: string | null;
  status: string | null;
  roezanListId: number | null;
};

export type GuideTokens = Record<"show_date" | "list_date" | "show_page_url" | "utm_date" | "site" | "show_page", string>;

export function guideTokens(show: GuideShow): GuideTokens {
  const tz = show.timezone || "America/New_York";
  const at = show.showAt ? new Date(show.showAt) : null;
  const valid = at && !Number.isNaN(at.getTime());
  const fmt = (o: Intl.DateTimeFormatOptions) => (valid ? new Intl.DateTimeFormat("en-US", { timeZone: tz, ...o }).format(at!) : "");
  const showPath = show.slug ? `/show/${show.slug}` : "/admin";
  let utmDate = "YYYY-MM-DD";
  if (valid) {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(at!).map((x) => [x.type, x.value]));
    utmDate = `${p.year}-${p.month}-${p.day}`;
  }
  return {
    show_date: valid
      ? `${fmt({ weekday: "long", month: "long", day: "numeric", year: "numeric" })} at ${fmt({ hour: "numeric", minute: "2-digit", timeZoneName: "short" })}`
      : "the show date",
    list_date: valid ? fmt({ month: "long", day: "numeric", year: "numeric" }) : "<show date>",
    show_page_url: show.slug ? `${SITE}/show/${show.slug}` : "(the private attendee link on the show settings page)",
    utm_date: utmDate,
    site: SITE,
    show_page: showPath,
  };
}

export function fillTokens(text: string, tokens: GuideTokens): string {
  return text.replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (m, k: string) => (k in tokens ? tokens[k as keyof GuideTokens] : m));
}

/** localStorage key for one guide's ticks. Weekly guides get a fresh key per show date. */
export function progressKey(guide: Pick<Guide, "slug" | "perShow">, showAt: string | null): string {
  const scope = guide.perShow ? `show:${showAt || "none"}` : "always";
  return `pp-ops-guide:v1:${guide.slug}:${scope}`;
}

/** Parses stored ticks, keeping only ids of steps that still exist. */
export function parseProgress(raw: string | null, guide: Pick<Guide, "steps">): Set<string> {
  if (!raw) return new Set();
  try {
    const arr: unknown = JSON.parse(raw);
    if (!Array.isArray(arr)) return new Set();
    const ids = new Set(guide.steps.map((s) => s.id));
    return new Set(arr.filter((x): x is string => typeof x === "string" && ids.has(x)));
  } catch {
    return new Set();
  }
}
