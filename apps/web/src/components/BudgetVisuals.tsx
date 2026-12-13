"use client";

import { useEffect, useRef, useState } from "react";

export const formatInr = (paise: number) =>
  (paise / 100).toLocaleString("en-IN", {
    style: "currency",
    currency: "INR",
  });

export function AnimatedMoney({ paise }: { paise: number }) {
  const safeTarget = Number.isFinite(paise) ? Math.round(paise) : 0;
  const [shown, setShown] = useState(safeTarget);
  const currentRef = useRef(safeTarget);

  useEffect(() => {
    const start = currentRef.current;
    if (start === safeTarget) return;
    if (
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    ) {
      currentRef.current = safeTarget;
      setShown(safeTarget);
      return;
    }
    let frame = 0;
    const duration = 380;
    const t0 = performance.now();
    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / duration);
      const eased = 1 - Math.pow(1 - p, 3);
      const next = Math.round(start + (safeTarget - start) * eased);
      currentRef.current = next;
      setShown(next);
      if (p < 1) {
        frame = requestAnimationFrame(tick);
      } else {
        currentRef.current = safeTarget;
        setShown(safeTarget);
      }
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [safeTarget]);

  return <span className="mono">{formatInr(shown)}</span>;
}

export function BudgetProgressBar({
  allocatedPaise,
  approvedPaise,
  pendingPaise = 0,
  candidatePaise = 0,
  label = "Budget utilization",
}: {
  allocatedPaise: number;
  approvedPaise: number;
  pendingPaise?: number;
  candidatePaise?: number;
  label?: string;
}) {
  const total = Math.max(1, allocatedPaise);
  const spent = Math.max(0, Math.min(total, approvedPaise));
  const remaining = Math.max(0, allocatedPaise - spent);
  const spentPct = Math.min(100, (spent / total) * 100);
  const candidateSlice = Math.max(0, Math.min(remaining, candidatePaise));
  const candidatePct = Math.min(100 - spentPct, (candidateSlice / total) * 100);
  const otherPending = Math.max(0, pendingPaise - candidatePaise);
  const pendingRoom = Math.max(0, remaining - candidateSlice);
  const pendingSlice = Math.min(pendingRoom, otherPending);
  const pendingPct = Math.min(
    100 - spentPct - candidatePct,
    (pendingSlice / total) * 100,
  );
  const overCandidate = candidatePaise > remaining;
  const overPending = !overCandidate && pendingPaise > remaining;

  return (
    <div className="budget-meter-wrap" aria-label={label}>
      <div
        className="budget-meter-track"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={Math.round(allocatedPaise / 100)}
        aria-valuenow={Math.round(spent / 100)}
      >
        <span
          className="budget-seg-spent"
          style={{ width: `${spentPct}%` }}
          title={`Approved spent: ${formatInr(spent)}`}
        />
        {candidatePct > 0 && (
          <span
            className={`budget-seg-candidate ${overCandidate ? "is-over" : ""}`}
            style={{ width: `${candidatePct}%` }}
            title={`Selected claim: ${formatInr(candidatePaise)}`}
          />
        )}
        {pendingPct > 0 && (
          <span
            className="budget-seg-pending"
            style={{ width: `${pendingPct}%` }}
            title={`Pending claims: ${formatInr(pendingPaise)}`}
          />
        )}
      </div>
      <div className="budget-meter-legend">
        <span>
          <i className="dot-spent" />
          Spent {Math.round(spentPct)}% ({formatInr(spent)})
        </span>
        {candidatePaise > 0 && (
          <span>
            <i className={overCandidate ? "dot-over" : "dot-candidate"} />
            This claim ({formatInr(candidatePaise)})
          </span>
        )}
        {pendingPaise > 0 && (
          <span>
            <i className={overPending || overCandidate ? "dot-over" : "dot-pending"} />
            Pending queue ({formatInr(pendingPaise)})
          </span>
        )}
        <span>Available {formatInr(remaining)}</span>
      </div>
      {overCandidate && (
        <p className="desk-warning" style={{ marginTop: 8, marginBottom: 0 }}>
          Exceeds available budget by{" "}
          <b>{formatInr(candidatePaise - remaining)}</b> — cannot approve more
          than {formatInr(remaining)} remaining.
        </p>
      )}
      {!overCandidate && overPending && (
        <p className="desk-warning" style={{ marginTop: 8, marginBottom: 0 }}>
          Pending total ({formatInr(pendingPaise)}) exceeds available{" "}
          {formatInr(remaining)} by <b>{formatInr(pendingPaise - remaining)}</b>{" "}
          — the backend blocks approvals once remaining funds run out.
        </p>
      )}
    </div>
  );
}

export function LiveAmountImpact({
  allocatedPaise,
  availablePaise,
  enteredRupees,
  mode,
}: {
  allocatedPaise: number;
  availablePaise: number;
  enteredRupees: number;
  mode: "claim" | "budget";
}) {
  const amountPaise =
    Number.isFinite(enteredRupees) && enteredRupees > 0
      ? Math.round(enteredRupees * 100)
      : 0;
  const spentPaise = Math.max(0, allocatedPaise - availablePaise);

  if (mode === "claim") {
    if (!amountPaise) {
      return (
        <p className="guide-hint" style={{ marginTop: 0 }}>
          Available in this event: <b><AnimatedMoney paise={availablePaise} /></b>{" "}
          of {formatInr(allocatedPaise)}. Enter an amount above for an instant
          balance preview.
        </p>
      );
    }
    const afterPaise = availablePaise - amountPaise;
    return (
      <div className={`live-calc-box ${afterPaise < 0 ? "is-over" : "is-ok"}`}>
        <div className="live-calc-row">
          <span>Available now: <AnimatedMoney paise={availablePaise} /></span>
          <span>This claim: <AnimatedMoney paise={amountPaise} /></span>
          <span>
            {afterPaise < 0 ? (
              <>Short by <AnimatedMoney paise={-afterPaise} /></>
            ) : (
              <>Would leave <AnimatedMoney paise={afterPaise} /></>
            )}
          </span>
        </div>
        <BudgetProgressBar
          allocatedPaise={allocatedPaise}
          approvedPaise={spentPaise}
          candidatePaise={amountPaise}
          label="Live claim budget impact"
        />
      </div>
    );
  }

  const newRemaining = amountPaise - spentPaise;
  return (
    <div
      className={`live-calc-box ${amountPaise > 0 && newRemaining < 0 ? "is-over" : "is-ok"}`}
    >
      <div className="live-calc-row">
        <span>Already approved spent: <AnimatedMoney paise={spentPaise} /></span>
        <span>Revised allocation: <AnimatedMoney paise={amountPaise} /></span>
        <span>
          {amountPaise === 0 ? (
            "Enter revised budget"
          ) : newRemaining < 0 ? (
            <>Below spent by <AnimatedMoney paise={-newRemaining} /> (blocked)</>
          ) : (
            <>New available: <AnimatedMoney paise={newRemaining} /></>
          )}
        </span>
      </div>
    </div>
  );
}
