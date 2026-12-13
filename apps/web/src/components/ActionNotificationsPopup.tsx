"use client";

import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Bell, CheckCircle2, Clock, Sparkles, X } from "lucide-react";

export type NotificationAction = {
  label: string;
  variant?: "primary" | "secondary" | "danger";
  disabled?: boolean;
  onClick: (noteValue?: string) => void | Promise<void>;
};

export type ActionNotificationItem = {
  id: string;
  severity: "urgent" | "action" | "info" | "success";
  badge: string;
  title: string;
  detail: string;
  timestamp?: string;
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
};

export function ActionNotificationsPopup({
  open,
  onClose,
  title = "Notifications & Action Center",
  subtitle = "Review pending requests, claims, and status updates directly from this popup.",
  items,
  busy = false,
  onDismissAll,
}: ActionNotificationsPopupProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    const prevActive = document.activeElement as HTMLElement | null;
    document.body.style.overflow = "hidden";
    closeBtnRef.current?.focus();

    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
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
  }, [open, onClose]);

  if (!open) return null;

  const iconFor = (severity: ActionNotificationItem["severity"]) => {
    if (severity === "urgent") return <AlertTriangle size={14} aria-hidden="true" />;
    if (severity === "success") return <CheckCircle2 size={14} aria-hidden="true" />;
    if (severity === "action") return <Clock size={14} aria-hidden="true" />;
    return <Sparkles size={14} aria-hidden="true" />;
  };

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

        <p className="how-modal-lead">{subtitle}</p>

        {items.length === 0 ? (
          <div className="notif-empty">
            <CheckCircle2 size={24} aria-hidden="true" />
            <p>All caught up! No pending notifications or actions require your attention right now.</p>
          </div>
        ) : (
          <div className="notif-list">
            {items.map((item) => (
              <article key={item.id} className={`notif-item is-${item.severity}`}>
                <div className="notif-item-top">
                  <span className={`notif-badge is-${item.severity}`}>
                    {iconFor(item.severity)}
                    {item.badge}
                  </span>
                  {item.timestamp && (
                    <time className="notif-time">
                      {new Date(item.timestamp).toLocaleString()}
                    </time>
                  )}
                </div>
                <h3>{item.title}</h3>
                <p>{item.detail}</p>
                {item.notePlaceholder && (
                  <label className="notif-note-label">
                    Note / Reason (optional)
                    <input
                      type="text"
                      maxLength={500}
                      placeholder={item.notePlaceholder}
                      value={notes[item.id] ?? ""}
                      onChange={(e) =>
                        setNotes((prev) => ({
                          ...prev,
                          [item.id]: e.target.value,
                        }))
                      }
                    />
                  </label>
                )}
                <div className="tools notif-actions">
                  {item.actions.map((act) => (
                    <button
                      key={act.label}
                      type="button"
                      disabled={busy || act.disabled}
                      className={
                        act.variant === "danger"
                          ? "notif-btn-danger"
                          : act.variant === "secondary"
                            ? "secondary-btn"
                            : undefined
                      }
                      style={
                        act.variant === "secondary"
                          ? { width: "auto", marginBottom: 0 }
                          : undefined
                      }
                      onClick={() => void act.onClick(notes[item.id])}
                    >
                      {act.label}
                    </button>
                  ))}
                </div>
              </article>
            ))}
          </div>
        )}

        <div className="how-modal-foot">
          {onDismissAll && items.length > 0 ? (
            <button
              type="button"
              className="secondary-btn"
              style={{ width: "auto", marginBottom: 0 }}
              disabled={busy}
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
