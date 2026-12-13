"use client";

import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  Clock,
  RefreshCw,
  Sparkles,
  X,
} from "lucide-react";

export type NotificationAction = {
  label: string;
  variant?: "primary" | "secondary" | "danger";
  disabled?: boolean;
  requireNote?: boolean;
  confirm?: boolean;
  onClick: (noteValue?: string) => void | Promise<void>;
};

export type ActionNotificationItem = {
  id: string;
  severity: "urgent" | "action" | "info" | "success";
  badge: string;
  title: string;
  detail: string;
  guidance?: string;
  timestamp?: string;
  metaChips?: string[];
  noteLabel?: string;
  notePlaceholder?: string;
  actions: NotificationAction[];
};

type ActionNotificationsPopupProps = {
  open: boolean;
  onClose: () => void;
  title?: string;
  subtitle?: string;
  items: ActionNotificationItem[];
  busy?: boolean;
  onDismissAll?: () => void;
  onRefresh?: () => void;
};

export function ActionNotificationsPopup({
  open,
  onClose,
  title = "Notifications & Action Center",
  subtitle = "Review pending requests, claims, and status updates directly from this popup.",
  items,
  busy = false,
  onDismissAll,
  onRefresh,
}: ActionNotificationsPopupProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const confirmBtnRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef(onClose);
  const inputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [itemErrors, setItemErrors] = useState<Record<string, string>>({});
  const [activeActionKey, setActiveActionKey] = useState("");
  const [confirmation, setConfirmation] = useState<{ itemId: string; label: string }>();
  const [feedback, setFeedback] = useState("");
  const [filter, setFilter] = useState<"all" | "action" | "urgent" | "updates">(
    "all",
  );

  useEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (confirmation) confirmBtnRef.current?.focus();
  }, [confirmation]);

  useEffect(() => {
    if (open) return;
    setConfirmation(undefined);
    setFeedback("");
    setNotes({});
    setItemErrors({});
    setFilter("all");
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    const prevActive = document.activeElement as HTMLElement | null;
    document.body.style.overflow = "hidden";
    closeBtnRef.current?.focus();

    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        closeRef.current();
        return;
      }
      if (e.key !== "Tab" || !dialogRef.current) return;
      const focusables = dialogRef.current.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      );
      if (!focusables.length) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }

    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown, true);
      prevActive?.focus?.();
    };
  }, [open]);

  if (!open) return null;

  const counts = {
    all: items.length,
    urgent: items.filter((i) => i.severity === "urgent").length,
    action: items.filter((i) => i.severity === "action").length,
    updates: items.filter(
      (i) => i.severity === "info" || i.severity === "success",
    ).length,
  };
  const visibleItems = items.filter((item) => {
    if (filter === "all") return true;
    if (filter === "updates")
      return item.severity === "info" || item.severity === "success";
    return item.severity === filter;
  });
  const sections = [
    {
      key: "urgent",
      heading: "Needs attention now",
      description: "Budget risks and time-sensitive claims",
      entries: visibleItems.filter((item) => item.severity === "urgent"),
    },
    {
      key: "action",
      heading: "Awaiting a decision",
      description: "Requests and claims ready for review",
      entries: visibleItems.filter((item) => item.severity === "action"),
    },
    {
      key: "updates",
      heading: "Recent updates",
      description: "Completed actions and account changes",
      entries: visibleItems.filter(
        (item) => item.severity === "info" || item.severity === "success",
      ),
    },
  ].filter((section) => section.entries.length > 0);
  const activeFilterCount = [counts.urgent, counts.action, counts.updates].filter(
    (c) => c > 0,
  ).length;

  const iconFor = (severity: ActionNotificationItem["severity"]) => {
    if (severity === "urgent") return <AlertTriangle size={14} aria-hidden="true" />;
    if (severity === "success") return <CheckCircle2 size={14} aria-hidden="true" />;
    if (severity === "action") return <Clock size={14} aria-hidden="true" />;
    return <Sparkles size={14} aria-hidden="true" />;
  };

  async function triggerAction(item: ActionNotificationItem, act: NotificationAction, confirmed = false) {
    const trimmed = (notes[item.id] ?? "").trim();
    if (act.requireNote && !trimmed) {
      setItemErrors((prev) => ({
        ...prev,
        [item.id]: `Please enter a brief note above before choosing "${act.label}".`,
      }));
      inputRefs.current[item.id]?.focus();
      return;
    }
    setItemErrors((prev) => {
      if (!prev[item.id]) return prev;
      const copy = { ...prev };
      delete copy[item.id];
      return copy;
    });
    if (act.confirm && !confirmed) {
      setConfirmation({ itemId: item.id, label: act.label });
      return;
    }
    setFeedback("");
    const key = `${item.id}::${act.label}`;
    setActiveActionKey(key);
    try {
      await act.onClick(trimmed);
      if (act.confirm) {
        setFeedback(`Decision saved for ${item.title}.`);
        setConfirmation(undefined);
      }
    } catch (err) {
      setConfirmation(undefined);
      setItemErrors((prev) => ({
        ...prev,
        [item.id]: (err as Error).message || "Unable to complete action.",
      }));
    } finally {
      setActiveActionKey("");
    }
  }

  return (
    <div
      className="how-modal-backdrop"
      role="presentation"
      onMouseDown={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        className="how-modal-dialog notif-modal-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="notif-modal-title"
      >
        <div className="how-modal-head">
          <div>
            <small>
              <Bell size={12} style={{ display: "inline", marginRight: 5, verticalAlign: -1 }} />
              LIVE UPDATES · {items.length} ITEM{items.length === 1 ? "" : "S"}
            </small>
            <h2 id="notif-modal-title">{title}</h2>
          </div>
          <div className="notif-head-actions">
            {onRefresh && (
              <button
                type="button"
                className="notif-btn notif-btn-secondary"
                disabled={busy || Boolean(activeActionKey)}
                onClick={onRefresh}
                aria-label="Refresh notifications"
              >
                <RefreshCw size={15} />
                Refresh
              </button>
            )}
            <button
              ref={closeBtnRef}
              type="button"
              className="how-modal-close"
              onClick={onClose}
              aria-label="Close Notifications popup"
            >
              <X size={18} />
              Close
            </button>
          </div>
        </div>

        <p className="how-modal-lead notif-lead">{subtitle}</p>
        <div role="status">{feedback && <p className="notif-feedback">{feedback}</p>}</div>

        {activeFilterCount > 1 && (
          <div className="notif-filter-bar" role="tablist" aria-label="Filter notifications">
            {(
              [
                ["all", `All (${counts.all})`],
                ...(counts.urgent > 0
                  ? ([["urgent", `Urgent (${counts.urgent})`]] as const)
                  : []),
                ...(counts.action > 0
                  ? ([["action", `Action needed (${counts.action})`]] as const)
                  : []),
                ...(counts.updates > 0
                  ? ([["updates", `Updates (${counts.updates})`]] as const)
                  : []),
              ] as ReadonlyArray<
                readonly ["all" | "urgent" | "action" | "updates", string]
              >
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={filter === key}
                className={`notif-filter-pill ${filter === key ? "is-active" : ""}`}
                onClick={() => setFilter(key)}
              >
                {label}
              </button>
            ))}
          </div>
        )}

        {items.length === 0 ? (
          <div className="notif-empty">
            <CheckCircle2 size={24} aria-hidden="true" />
            <p>All caught up! No pending notifications or actions require your attention right now.</p>
          </div>
        ) : visibleItems.length === 0 ? (
          <div className="notif-empty">
            <CheckCircle2 size={22} aria-hidden="true" />
            <p>No items match this filter.</p>
            <button
              type="button"
              className="notif-btn notif-btn-secondary"
              onClick={() => setFilter("all")}
            >
              Show all notifications
            </button>
          </div>
        ) : (
          <div className="notif-list">
            {sections.map((section) => (
              <section className="notif-section" key={section.key} aria-label={section.heading}>
                <div className="notif-section-head">
                  <div>
                    <h3>{section.heading}</h3>
                    <p>{section.description}</p>
                  </div>
                  <span className="notif-section-count">{section.entries.length}</span>
                </div>
                <div className="notif-section-items">
            {section.entries.map((item) => (
              <article key={item.id} className={`notif-item is-${item.severity}`}>
                <div className="notif-item-top">
                  <div className="notif-item-badges">
                    <span className={`notif-badge is-${item.severity}`}>
                      {iconFor(item.severity)}
                      {item.badge}
                    </span>
                    {item.metaChips?.map((chip) => (
                      <span key={chip} className="notif-meta-chip">
                        {chip}
                      </span>
                    ))}
                  </div>
                  {item.timestamp && (
                    <time className="notif-time" dateTime={item.timestamp}>
                      {new Date(item.timestamp).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}
                    </time>
                  )}
                </div>
                <h3>{item.title}</h3>
                <p>{item.detail}</p>
                {item.guidance && <p className="notif-guidance">{item.guidance}</p>}
                {item.notePlaceholder && (
                  <label className="notif-note-label">
                    {item.noteLabel || "Decision note / remark"}
                    <input
                      ref={(el) => {
                        inputRefs.current[item.id] = el;
                      }}
                      type="text"
                      maxLength={500}
                      placeholder={item.notePlaceholder}
                      value={notes[item.id] ?? ""}
                      onChange={(e) => {
                        const val = e.target.value;
                        setNotes((prev) => ({
                          ...prev,
                          [item.id]: val,
                        }));
                        if (val.trim()) {
                          setItemErrors((prev) => {
                            if (!prev[item.id]) return prev;
                            const copy = { ...prev };
                            delete copy[item.id];
                            return copy;
                          });
                        }
                      }}
                    />
                  </label>
                )}
                {itemErrors[item.id] && (
                  <p className="notif-item-error" role="alert">
                    {itemErrors[item.id]}
                  </p>
                )}
                {confirmation?.itemId === item.id && (() => {
                  const action = item.actions.find((entry) => entry.label === confirmation.label);
                  if (!action || action.disabled) return null;
                  return (
                    <div className="notif-confirm" aria-label="Confirm decision" role="group">
                      <strong>Confirm: {action.label}</strong>
                      <div className="notif-actions">
                        <button ref={confirmBtnRef} type="button"
                          className={`notif-btn notif-btn-${action.variant === "danger" ? "danger" : "primary"}`}
                          disabled={busy || Boolean(activeActionKey)}
                          onClick={() => void triggerAction(item, action, true)}>
                          {activeActionKey ? "Saving…" : "Confirm decision"}
                        </button>
                        <button type="button" className="notif-btn notif-btn-secondary" disabled={Boolean(activeActionKey)}
                          onClick={() => { setConfirmation(undefined); closeBtnRef.current?.focus(); }}>
                          Cancel
                        </button>
                      </div>
                    </div>
                  );
                })()}
                <div className="notif-actions">
                  {item.actions.map((act) => {
                    const key = `${item.id}::${act.label}`;
                    const isWorking = activeActionKey === key;
                    return (
                      <button
                        key={act.label}
                        type="button"
                        disabled={busy || Boolean(activeActionKey) || act.disabled || confirmation?.itemId === item.id}
                        className={
                          "notif-btn " +
                          (act.variant === "danger"
                            ? "notif-btn-danger"
                            : act.variant === "secondary"
                              ? "notif-btn-secondary"
                              : "notif-btn-primary")
                        }
                        onClick={() => void triggerAction(item, act)}
                      >
                        {isWorking ? "Working…" : act.label}
                      </button>
                    );
                  })}
                </div>
              </article>
            ))}
                </div>
              </section>
            ))}
          </div>
        )}

        <div className="how-modal-foot">
          {onDismissAll && items.length > 0 ? (
            <button
              type="button"
              className="notif-btn notif-btn-secondary"
              disabled={busy || Boolean(activeActionKey)}
              onClick={onDismissAll}
            >
              Acknowledge notices
            </button>
          ) : (
            <span />
          )}
          <button type="button" onClick={onClose}>
            Done reviewing
          </button>
        </div>
      </div>
    </div>
  );
}
