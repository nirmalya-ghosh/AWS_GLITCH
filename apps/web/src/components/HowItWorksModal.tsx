"use client";

import { useEffect, useRef } from "react";
import { Lock, X } from "lucide-react";
import { GitHubRepoLink } from "@/components/GitHubRepoLink";
import { TreasuryAiHelp } from "@/components/TreasuryAiHelp";

type HowItWorksModalProps = {
  open: boolean;
  onClose: () => void;
};

export function HowItWorksModal({ open, onClose }: HowItWorksModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);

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

  return (
    <div
      className="how-modal-backdrop"
      role="presentation"
      onMouseDown={(e) => {
        // Keep clicks inside the modal barrier; prevent touching underlying elements.
        e.stopPropagation();
      }}
    >
      <div
        ref={dialogRef}
        className="how-modal-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="how-modal-title"
      >
        <div className="how-modal-head">
          <div>
            <small>
              <Lock size={12} style={{ display: "inline", marginRight: 5, verticalAlign: -1 }} />
              LOCKED GUIDE MODAL · CLOSE TO RETURN TO WORKSPACE
            </small>
            <h2 id="how-modal-title">How Club Treasury works end to end</h2>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            className="how-modal-close"
            onClick={onClose}
            aria-label="Close How Club Treasury Works modal"
          >
            <X size={18} />
            Close
          </button>
        </div>

        <p className="how-modal-lead">
          Club Treasury solves lost campus club receipts, opaque reimbursement
          delays, and untracked event overspending using a serverless AWS
          financial ledger—recording commitments without ever moving real money.
        </p>

        <div className="guide-grid">
          <article>
            <h3>
              <span className="step-num">1</span>Role &amp; Access Isolation
            </h3>
            <p>
              API Gateway validates Amazon Cognito JWTs on every route. Event
              endpoints check both Cognito group role and explicit assignment
              (or approved group membership in{" "}
              <a href="/community/">/community/</a>). Unassigned accounts receive
              HTTP <code>403</code> on ledgers, reviews, and receipts.
            </p>
          </article>
          <article>
            <h3>
              <span className="step-num">2</span>Private S3 &amp; SHA-256 Match
            </h3>
            <p>
              Uploaded receipt bytes (PDF, PNG, JPG/JPEG, or TXT up to 1 MB) are
              stored in a private Sydney S3 bucket and hashed server-side with
              SHA-256. Re-uploading the exact same file—such as{" "}
              <code>safety-permit-receipt.pdf</code> renamed to{" "}
              <code>safety-permit-copy.pdf</code>—triggers an{" "}
              <b>Exact file match</b> warning on the Review Desk. Replacing a
              receipt during clarification clears stale fingerprints.
            </p>
          </article>
          <article>
            <h3>
              <span className="step-num">3</span>Priority Ranking Classifier
            </h3>
            <p>
              A lightweight multinomial Naive Bayes text classifier inside the
              Lambda scores claim descriptions and urgency deadlines—ranking
              mandatory safety/operational expenses ahead of optional souvenirs
              without using member identities or submission timestamps.
            </p>
          </article>
          <article>
            <h3>
              <span className="step-num">4</span>Review Desk &amp; Budget Math
            </h3>
            <p>
              Treasurers inspect the private receipt preview, exact-match alert,
              and integer-paise budget breakdown (Allocated, Approved, Pending,
              Available, and Other pending—counting the selected claim once)
              with the projected balance shown right beside <b>Approve</b>.
            </p>
          </article>
          <article>
            <h3>
              <span className="step-num">5</span>Atomic Approvals &amp; CSV
            </h3>
            <p>
              Approving runs a single DynamoDB{" "}
              <code>TransactWriteItems</code> checking the event{" "}
              <code>version</code>, claim <code>Pending</code> state, duplicate
              acknowledgement, and <code>remainingPaise &gt;= amount</code>.
              Concurrent approvals or tab retries fail safely with{" "}
              <code>409</code> and auto-refresh. Treasurers export strictly
              approved expenses via formula-safe <b>Closeout CSV</b>.
            </p>
          </article>
          <article>
            <h3>
              <span className="step-num">6</span>Core Security Guardrails
            </h3>
            <p>
              <b>Ledger-Only:</b> Zero Stripe/Razorpay/bank payout SDKs—funds
              are never moved by the app. <b>Audit Trail:</b> Every action
              writes an append-only <code>AUDIT#</code> item with actor, reason,
              UTC timestamp, and duplicate acknowledgement metadata.
            </p>
          </article>
        </div>

        <div className="guide-grid">
          <article>
            <h3>Event Workspace</h3>
            <p>Choose a persona and load the pre-seeded scenario or start with an empty workspace. Practice submitting and reviewing claims, approving join requests, and checking budgets.</p>
            <a href="/">Open Event Workspace</a>
          </article>
          <article>
            <h3>Community Workspace</h3>
            <p>Sign in with Google and verify your email if prompted. Join a group to submit claims or use your treasurer access to manage requests, receipts, and decisions.</p>
            <a href="/community/">Open Community Workspace</a>
          </article>
        </div>

        <p className="guide-hint">
          <b>Try the demo.</b> Load the pre-seeded scenario as Main Treasurer.
          Open Notifications to review a pending request. Then switch to Member
          to see the result or submit a claim.
        </p>

        <TreasuryAiHelp />
        <div className="how-modal-foot">
          <GitHubRepoLink />
          <button type="button" onClick={onClose}>
            Close guide &amp; return to workspace
          </button>
        </div>
      </div>
    </div>
  );
}
