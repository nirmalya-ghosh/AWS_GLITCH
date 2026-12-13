'use client';

import type { AiAnomaly, ClaimStatus, ClaimTier } from '@club-treasury/shared';

const STATUS_STYLES: Record<ClaimStatus, { label: string; cls: string }> = {
  SUBMITTED: {
    label: 'Submitted',
    cls: 'bg-slate-800/80 text-slate-200 border-slate-700',
  },
  AI_AUDITED: {
    label: 'AI Audited',
    cls: 'bg-sky-950/70 text-sky-300 border-sky-800/80',
  },
  TREASURER_REVIEW: {
    label: 'Treasurer Review',
    cls: 'bg-amber-950/60 text-amber-300 border-amber-700/70',
  },
  CLARIFICATION_REQUIRED: {
    label: 'Info Requested',
    cls: 'bg-orange-950/70 text-orange-300 border-orange-700/70',
  },
  FACULTY_APPROVAL: {
    label: 'Faculty Sign-Off',
    cls: 'bg-violet-950/70 text-violet-300 border-violet-700/70',
  },
  APPROVED: {
    label: 'Approved (Unpaid)',
    cls: 'bg-emerald-950/70 text-emerald-300 border-emerald-700/70',
  },
  REJECTED: {
    label: 'Rejected',
    cls: 'bg-rose-950/70 text-rose-300 border-rose-700/70',
  },
  REIMBURSED: {
    label: 'Reimbursed (Recorded)',
    cls: 'bg-teal-950/70 text-teal-300 border-teal-700/70',
  },
};

export function ClaimStatusBadge({ status }: { status: ClaimStatus }) {
  const s = STATUS_STYLES[status] ?? STATUS_STYLES.SUBMITTED;
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium tracking-tight ${s.cls}`}
    >
      <span className="h-1.5 w-1.5 rounded-full bg-current" />
      {s.label}
    </span>
  );
}

export function TierBadge({
  tier,
  overBudget,
}: {
  tier: ClaimTier;
  overBudget?: boolean;
}) {
  return (
    <span className="inline-flex items-center gap-1">
      <span
        className={`inline-flex items-center rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider ${
          tier === 'TIER_2'
            ? 'border-violet-700/60 bg-violet-950/60 text-violet-300'
            : 'border-slate-700 bg-slate-800/70 text-slate-300'
        }`}
      >
        {tier === 'TIER_2' ? 'Tier-2 (>₹2k)' : 'Tier-1'}
      </span>
      {overBudget && (
        <span className="inline-flex items-center rounded border border-rose-700/70 bg-rose-950/70 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-rose-300">
          Override Req
        </span>
      )}
    </span>
  );
}

export function AnomalyBadge({ anomaly }: { anomaly: AiAnomaly }) {
  const cls =
    anomaly.severity === 'CRITICAL'
      ? 'border-rose-700/70 bg-rose-950/60 text-rose-200'
      : anomaly.severity === 'WARNING'
        ? 'border-amber-700/70 bg-amber-950/50 text-amber-200'
        : 'border-sky-700/70 bg-sky-950/50 text-sky-200';
  return (
    <div className={`rounded-lg border px-3 py-2 text-xs ${cls}`}>
      <div className="flex items-center justify-between font-mono text-[10px] font-bold uppercase tracking-wider">
        <span>{anomaly.code.replace(/_/g, ' ')}</span>
        <span>{anomaly.severity}</span>
      </div>
      <p className="mt-1 leading-relaxed opacity-90">{anomaly.message}</p>
    </div>
  );
}
