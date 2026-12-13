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

        <div className="guide-table-wrap">
          <table className="guide-table">
            <thead>
              <tr>
                <th>Surface</th>
                <th>How Judges Access It</th>
                <th>What It Demonstrates</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>
                  <b>Live Demo Ledger (/)</b>
                </td>
                <td>
                  Enter username (<code>treasurer</code>, <code>member</code>,{" "}
                  <code>reviewer-a</code>, or <code>reviewer-b</code>) + single
                  public password <code>CodeQuest#2026</code>
                </td>
                <td>
                  Real AWS Cognito + API Gateway + DynamoDB + S3 flow: separate
                  pages for Overview, Submit Claim, Claims, Funding Order,
                  Review Desk, Treasurer Controls, and Decision History.
                </td>
              </tr>
              <tr>
                <td>
                  <b>Offline Simulation (/)</b>
                </td>
                <td>
                  Click <b>Or open offline practice simulation</b> (no login)
                </td>
                <td>
                  Browser-only ₹3,000 budget rehearsal showing safety permit
                  priority and insufficient-funds blocking.
                </td>
              </tr>
              <tr>
                <td>
                  <b>Community Workspace (/community/)</b>
                </td>
                <td>
                  <a href="/community/">Open /community/</a> and click{" "}
                  <b>Continue with Google</b> + Email OTP
                </td>
                <td>
                  Federated Google OAuth, Gmail API (<code>gmail.send</code>)
                  6-digit email OTP onboarding, Main Treasurer club oversight,
                  Sub-Treasurer group creation, read-only group archival (with
                  deletion reserved for empty groups), join &amp; transfer
                  approvals, Review Desk, and Closeout CSV.
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <p className="guide-hint">
          <b>2-Minute Judge Test Script:</b> (1) Open the pre-seeded{" "}
          <b>Campus TechFest — Judge Demo</b> event (or switch to{" "}
          <b>Campus TechFest — Fresh Replay</b> for a clean rerun), sign in as{" "}
          <code>reviewer-a</code> or <code>treasurer</code> with{" "}
          <code>CodeQuest#2026</code>, or click <b>Copy demo link</b> to share
          a direct link to the Review Desk. (2) Inspect the two ₹2,000 pending
          claims (<b>Mandatory safety permit</b> with{" "}
          <code>safety-permit-receipt.pdf</code> and{" "}
          <b>Optional souvenir gifts</b> with{" "}
          <code>souvenir-gifts-receipt.pdf</code>) against the ₹3,000 balance
          (projected ₹1,000 remaining). (3) Approve the highest-ranked claim as{" "}
          <code>treasurer</code> (or test duplicate SHA-256 matching by
          re-uploading <code>safety-permit-receipt.pdf</code> as{" "}
          <code>safety-permit-copy.pdf</code> as <code>member</code>). (4)
          Export <b>approved expenses CSV</b> from <b>Treasurer Controls</b> and
          confirm only the single approved claim appears.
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
