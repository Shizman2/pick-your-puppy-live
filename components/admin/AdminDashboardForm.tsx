"use client";

import { useState, useTransition } from "react";
import AdminSectionCard from "./AdminSectionCard";
import DateTimeField from "./DateTimeField";
import TimezoneSelect from "./TimezoneSelect";
import ImageUploader from "./ImageUploader";
import MessageEditor from "./MessageEditor";
import LiveLinkField from "./LiveLinkField";
import PreviewButtons from "./PreviewButtons";
import PublishControls from "./PublishControls";
import PublicLinkDisplay from "./PublicLinkDisplay";
import ToggleField from "./ToggleField";
import type { EventRow } from "../../lib/eventTypes";
import { localToUtcIso, utcToLocalParts } from "../../lib/zonedTime";
import {
  saveEventDraft,
  setEventStatus,
  uploadImage,
  removeImage,
} from "../../app/admin/actions";

interface AdminDashboardFormProps {
  initialEvent: EventRow;
  /** Registrations for this show by Roezan status, or null if unavailable. */
  smsCounts?: Record<string, number> | null;
}

export default function AdminDashboardForm({ initialEvent, smsCounts }: AdminDashboardFormProps) {
  const [event, setEvent] = useState(initialEvent);
  const [isPending, startTransition] = useTransition();
  const [savedMessage, setSavedMessage] = useState<string | null>(null);

  const showLocal = utcToLocalParts(event.show_at, event.show_timezone);
  const countdownLocal = utcToLocalParts(event.countdown_starts_at, event.show_timezone);

  function update<K extends keyof EventRow>(key: K, value: EventRow[K]) {
    setEvent((prev) => ({ ...prev, [key]: value }));
    setSavedMessage(null);
  }

  function updateShowDate(dateStr: string) {
    const iso = localToUtcIso(dateStr, showLocal.time, event.show_timezone);
    update("show_at", iso);
  }

  function updateShowTime(timeStr: string) {
    const iso = localToUtcIso(showLocal.date, timeStr, event.show_timezone);
    update("show_at", iso);
  }

  function updateCountdownDate(dateStr: string) {
    const iso = localToUtcIso(dateStr, countdownLocal.time, event.show_timezone);
    update("countdown_starts_at", iso);
  }

  function updateCountdownTime(timeStr: string) {
    const iso = localToUtcIso(countdownLocal.date, timeStr, event.show_timezone);
    update("countdown_starts_at", iso);
  }

  function updateTimezone(tz: string) {
    // Re-derive both timestamps using the *same* local wall-clock values
    // but the new zone, so the displayed date/time doesn't silently shift.
    const newShowAt = localToUtcIso(showLocal.date, showLocal.time, tz);
    const newCountdownAt = localToUtcIso(countdownLocal.date, countdownLocal.time, tz);
    setEvent((prev) => ({
      ...prev,
      show_timezone: tz,
      show_at: newShowAt,
      countdown_starts_at: newCountdownAt,
    }));
  }

  /** Saves the form; on success, takes the Roezan list values the server settled on. */
  async function save(): Promise<{ ok: boolean; notice?: string }> {
    const res = await saveEventDraft(event.id, event);
    if (!res.ok) {
      setSavedMessage(res.error);
      return { ok: false };
    }
    if ("roezan_list_id" in res) {
      setEvent((prev) => ({ ...prev, roezan_list_id: res.roezan_list_id ?? null, roezan_list_show_at: res.roezan_list_show_at ?? null }));
    }
    return { ok: true, notice: res.notice };
  }

  function handleSaveDraft() {
    startTransition(async () => {
      const res = await save();
      if (res.ok) setSavedMessage(res.notice ? `Saved. ${res.notice}` : "Saved.");
    });
  }

  function handlePublish() {
    startTransition(async () => {
      const res = await save();
      if (!res.ok) return;
      await setEventStatus(event.id, "published");
      setEvent((prev) => ({ ...prev, status: "published" }));
      setSavedMessage(res.notice ? `Published. ${res.notice}` : "Published.");
    });
  }

  function handleUnpublish() {
    startTransition(async () => {
      await setEventStatus(event.id, "unpublished");
      setEvent((prev) => ({ ...prev, status: "unpublished" }));
      setSavedMessage("Unpublished.");
    });
  }

  async function handleImageUpload(file: File) {
    const formData = new FormData();
    formData.append("file", file);
    const publicUrl = await uploadImage(event.id, formData, "featured_image_url");
    setEvent((prev) => ({ ...prev, featured_image_url: publicUrl }));
  }

  async function handleImageRemove() {
    await removeImage(event.id, "featured_image_url");
    setEvent((prev) => ({ ...prev, featured_image_url: null }));
  }

  async function handleBannerUpload(file: File) {
    const formData = new FormData();
    formData.append("file", file);
    const publicUrl = await uploadImage(event.id, formData, "banner_image_url");
    setEvent((prev) => ({ ...prev, banner_image_url: publicUrl }));
  }

  async function handleBannerRemove() {
    await removeImage(event.id, "banner_image_url");
    setEvent((prev) => ({ ...prev, banner_image_url: null }));
  }

  return (
    <div>
      <AdminSectionCard title="Public link">
        <PublicLinkDisplay slug={event.slug} />
      </AdminSectionCard>

      <AdminSectionCard title="Live show date and time">
        <DateTimeField
          label="Show date and time"
          dateValue={showLocal.date}
          timeValue={showLocal.time}
          onDateChange={updateShowDate}
          onTimeChange={updateShowTime}
        />
        <TimezoneSelect value={event.show_timezone} onChange={updateTimezone} />
      </AdminSectionCard>

      <AdminSectionCard title="Countdown page start">
        <div className="admin-radio-row">
          <input
            type="radio"
            name="countdown-start"
            checked={event.countdown_start_mode === "immediate"}
            onChange={() => update("countdown_start_mode", "immediate")}
          />
          <span>Start immediately</span>
        </div>
        <div className="admin-radio-row">
          <input
            type="radio"
            name="countdown-start"
            checked={event.countdown_start_mode === "custom"}
            onChange={() => update("countdown_start_mode", "custom")}
          />
          <span>Custom start date and time</span>
        </div>
        {event.countdown_start_mode === "custom" && (
          <DateTimeField
            label="Countdown page start"
            dateValue={countdownLocal.date}
            timeValue={countdownLocal.time}
            onDateChange={updateCountdownDate}
            onTimeChange={updateCountdownTime}
          />
        )}
      </AdminSectionCard>

      <AdminSectionCard title="Featured image">
        <ImageUploader
          currentUrl={event.featured_image_url}
          onUpload={handleImageUpload}
          onRemove={handleImageRemove}
        />
      </AdminSectionCard>

      <AdminSectionCard title="Headline and messages">
        <MessageEditor
          label="Scheduled headline"
          value={event.scheduled_headline}
          onChange={(v) => update("scheduled_headline", v)}
        />
        <MessageEditor
          label="Scheduled message"
          value={event.scheduled_message}
          onChange={(v) => update("scheduled_message", v)}
        />
        <MessageEditor
          label="Scheduled helper message"
          value={event.scheduled_helper_message}
          onChange={(v) => update("scheduled_helper_message", v)}
        />
        <MessageEditor
          label="Countdown headline"
          value={event.countdown_headline}
          onChange={(v) => update("countdown_headline", v)}
        />
        <MessageEditor
          label="Countdown helper message"
          value={event.countdown_helper_message}
          onChange={(v) => update("countdown_helper_message", v)}
          multiline
        />
        <MessageEditor
          label="Live headline"
          value={event.live_headline}
          onChange={(v) => update("live_headline", v)}
        />
        <MessageEditor
          label="Live supporting message"
          value={event.live_message}
          onChange={(v) => update("live_message", v)}
        />
        <MessageEditor
          label="Private waiting-room message"
          value={event.private_waiting_message}
          onChange={(v) => update("private_waiting_message", v)}
        />
        <MessageEditor
          label="Private live-show message"
          value={event.private_live_message}
          onChange={(v) => update("private_live_message", v)}
        />
      </AdminSectionCard>

      <AdminSectionCard title="Live show link">
        <LiveLinkField
          value={event.live_show_link ?? ""}
          onChange={(v) => update("live_show_link", v)}
        />
      </AdminSectionCard>

      <AdminSectionCard title="Text message reminders (Roezan)">
        <div className="admin-field">
          <label className="admin-field__label">Roezan list ID</label>
          <input
            className="admin-input"
            type="text"
            inputMode="numeric"
            value={event.roezan_list_id ?? ""}
            onChange={(e) => {
              const digits = e.target.value.replace(/\D/g, "");
              update("roezan_list_id", digits ? Number(digits) : null);
            }}
          />
          <p className="admin-hint">
            The Roezan list connected to this show&apos;s Roezan custom event. People who tick the optional text
            message box when they register are added to it, and the custom event sends its confirmation and
            reminder texts. Use a new list for each show, with the show&apos;s date in its name (for example
            &quot;Pick Your Puppy Live – December 26, 2026&quot;); otherwise no one is sent. Changing the show
            date above clears this field.
          </p>
          {smsCounts && (
            <p className="admin-hint" style={{ fontWeight: 700 }}>
              This show: {(smsCounts.registered ?? 0) + (smsCounts.already_registered ?? 0)} on the Roezan list
              {" · "}
              {(smsCounts.pending ?? 0) + (smsCounts.in_progress ?? 0)} waiting
              {" · "}
              {smsCounts.failed ?? 0} failed
              {" · "}
              {smsCounts.skipped ?? 0} not sent (no text consent, opted out or unusable number)
            </p>
          )}
        </div>
      </AdminSectionCard>

      <AdminSectionCard title="Homepage Display">
        <MessageEditor
          label="Event title (shown above the homepage countdown box)"
          value={event.event_title ?? ""}
          onChange={(v) => update("event_title", v)}
        />
        <MessageEditor
          label="Registration link (homepage 'Reserve Your FREE Seat' button)"
          value={event.registration_link ?? ""}
          onChange={(v) => update("registration_link", v)}
        />
        <div className="admin-field">
          <label className="admin-field__label">Banner image (homepage)</label>
          <ImageUploader
            currentUrl={event.banner_image_url}
            onUpload={handleBannerUpload}
            onRemove={handleBannerRemove}
          />
        </div>
        <ToggleField
          label="Show banner on homepage"
          checked={event.banner_visible}
          onChange={(v) => update("banner_visible", v)}
        />
        <ToggleField
          label="Show countdown on homepage"
          checked={event.countdown_visible}
          onChange={(v) => update("countdown_visible", v)}
        />
      </AdminSectionCard>

      <AdminSectionCard title="Preview">
        <PreviewButtons slug={event.slug} />
      </AdminSectionCard>

      {savedMessage && (
        <p className="admin-hint" style={{ marginBottom: "10px", fontWeight: 700 }}>
          {savedMessage}
        </p>
      )}

      <PublishControls
        status={event.status}
        onSaveDraft={handleSaveDraft}
        onPublish={handlePublish}
        onUnpublish={handleUnpublish}
        busy={isPending}
      />
    </div>
  );
}
