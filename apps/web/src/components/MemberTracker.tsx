'use client';

import { useState } from 'react';
import { Check, Clock, MessageSquareReply, Send } from 'lucide-react';
import {
  apiRequest,
  formatDateTime,
  formatInr,
  type ClaimRecord,
  type UserPersona,
} from '@/lib/api-client';
import { ClaimStatusBadge, TierBadge } from './StatusBadge';

interface Props {
  actor: UserPersona;
  claims: ClaimRecord[];
  eventFilter: string | null;
  onClearEventFilter: () => void;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, type?: 'ok' | 'err') => void;
}

const STEPS = [
  { key: 'SUBMITTED', label: 'Submitted' },
  { key: 'AI_AUDITED', label: 'AI Audited' },
  { key: 'TREASURER_REVIEW', label: 'Treasurer Review' },
  { key: 'FACULTY_APPROVAL', label: 'Faculty Sign-Off' },
  { key: 'REIMBURSED', label: 'Reimbursed (Recorded)' },
] as const;

function getStepIndex(claim: ClaimRecord): number {
  if (claim.status === 'REIMBURSED') return 4;
  if (claim.status === 'APPROVED') return claim.tier === 'TIER_1' && !claim.overBudgetFlag ? 3 : 4;
  if (claim.status === 'FACULTY_APPROVAL') return 3;
  if (claim.status === 'TREASURER_REVIEW' || claim.status === 'CLARIFICATION_REQUIRED') return 2;
  if (claim.status === 'AI_AUDITED') return 1;
  return 0;
}

function formatSlaCountdown(deadlineIso?: string): string {
  if (!deadlineIso) return '—';
  const diffMs = new Date(deadlineIso).getTime() - Date.now();
  if (diffMs <= 0) return 'SLA Overdue';
  const hrs = Math.floor(diffMs / 3_600_000);
  const mins = Math.floor((diffMs % 3_600_000) / 60_000);
  return `${hrs}h ${mins}m left`;
}

export function MemberTracker({
  actor,
  claims,
  eventFilter,
  onClearEventFilter,
  onRefresh,
  onNotify,
}: Props) {
  const [replyText, setReplyText] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);

  const visibleClaims = eventFilter
    ? claims.filter((c) => c.eventId === eventFilter)
    : claims;

  async function handleClarifySubmit(claimId: string) {
    const message = (replyText[claimId] ?? '').trim();
    if (message.length < 2) return;
    setBusyId(claimId);
    try {
      await apiRequest(`/claims/${claimId}/clarify`, {
        method: 'POST',
        userId: actor.userId,
        body: { message },
      });
      onNotify(`Clarification sent for ${claimId}. Returned to Treasurer queue.`);
      setReplyText((prev) => ({ ...prev, [claimId]: '' }));
      await onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to send reply', 'err');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold text-white">Reimbursement Status Tracker</h2>
          <p className="text-xs text-slate-400">
            Live Step Functions approval stepper, reviewer remarks, and 48-hour SLA countdown.
          </p>
        </div>
        {eventFilter && (
          <button
            onClick={onClearEventFilter}
            className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-300 hover:text-white"
          >
            Clear Event Filter ({eventFilter}) ×
          </button>
        )}
      </div>

      {visibleClaims.length === 0 && (
        <div className="rounded-xl border border-slate-800 bg-[#0d121b] p-8 text-center text-sm text-slate-400">
          No reimbursement claims match this filter yet.
        </div>
      )}

      <div className="space-y-4">
        {visibleClaims.map((claim) => {
          const activeStep = getStepIndex(claim);
          const isRejected = claim.status === 'REJECTED';
          const isTier1Only = claim.tier === 'TIER_1' && !claim.overBudgetFlag;

          return (
            <div
              key={claim.claimId}
              className="rounded-xl border border-slate-800 bg-[#0d121b] p-5"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs text-slate-400">{claim.claimId}</span>
                    <ClaimStatusBadge status={claim.status} />
                    <TierBadge tier={claim.tier} overBudget={claim.overBudgetFlag} />
                  </div>
                  <h3 className="mt-1.5 text-base font-semibold text-white">{claim.title}</h3>
                  <div className="mt-1 text-xs text-slate-400">
                    {claim.eventName} • {claim.vendorName} • {claim.category} •{' '}
                    <span className="text-slate-300">{claim.submitterName}</span>
                  </div>
                </div>

                <div className="text-right">
                  <div className="font-mono text-xl font-semibold text-white">
                    {formatInr(claim.amount)}
                  </div>
                  {['TREASURER_REVIEW', 'FACULTY_APPROVAL', 'CLARIFICATION_REQUIRED'].includes(
                    claim.status
                  ) ? (
                    <div className="mt-1 inline-flex items-center gap-1 font-mono text-[11px] text-amber-300">
                      <Clock className="h-3 w-3" /> {formatSlaCountdown(claim.slaDeadlineAt)}
                    </div>
                  ) : claim.settledAt ? (
                    <div className="mt-1 font-mono text-[11px] text-teal-300">
                      Ref: {claim.payoutReference} • {claim.settledAt.slice(0, 10)}
                    </div>
                  ) : (
                    <div className="mt-1 font-mono text-[11px] text-slate-500">
                      Submitted {formatDateTime(claim.createdAt)}
                    </div>
                  )}
                </div>
              </div>

              {/* 5-Stage Visual Stepper */}
              <div className="mt-5 grid grid-cols-5 gap-2">
                {STEPS.map((step, idx) => {
                  const skipped = isTier1Only && step.key === 'FACULTY_APPROVAL';
                  const completed = !isRejected && (idx < activeStep || claim.status === 'REIMBURSED' || (claim.status === 'APPROVED' && idx <= 3));
                  const current = !isRejected && idx === activeStep && claim.status !== 'REIMBURSED';

                  return (
                    <div key={step.key} className="flex flex-col gap-1.5">
                      <div className="flex items-center gap-1.5">
                        <div
                          className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-[11px] font-semibold ${
                            isRejected && idx === activeStep
                              ? 'border-rose-500 bg-rose-950 text-rose-300'
                              : skipped
                                ? 'border-slate-700 bg-slate-900 text-slate-600'
                                : completed
                                  ? 'border-emerald-500 bg-emerald-500 text-slate-950'
                                  : current
                                    ? 'border-amber-400 bg-amber-950/70 text-amber-300'
                                    : 'border-slate-700 bg-slate-900 text-slate-500'
                          }`}
                        >
                          {completed ? <Check className="h-3.5 w-3.5" /> : idx + 1}
                        </div>
                        <div
                          className={`h-0.5 flex-1 ${
                            completed ? 'bg-emerald-500/70' : 'bg-slate-800'
                          }`}
                        />
                      </div>
                      <span
                        className={`text-[11px] ${
                          skipped
                            ? 'text-slate-600 line-through'
                            : completed
                              ? 'text-emerald-300'
                              : current
                                ? 'font-medium text-amber-300'
                                : 'text-slate-500'
                        }`}
                      >
                        {skipped ? 'Faculty (N/A)' : step.label}
                      </span>
                    </div>
                  );
                })}
              </div>

              {/* Remarks Timeline */}
              {claim.remarks.length > 0 && (
                <div className="mt-4 space-y-2 rounded-lg border border-slate-800/80 bg-[#080c12] p-3">
                  {claim.remarks.map((r) => (
                    <div key={r.id} className="text-xs">
                      <span className="font-semibold text-slate-200">{r.authorName}</span>{' '}
                      <span className="font-mono text-[10px] text-slate-500">
                        [{r.authorRole} • {formatDateTime(r.createdAt)}]
                      </span>
                      <p className="mt-0.5 text-slate-300">{r.message}</p>
                    </div>
                  ))}
                </div>
              )}

              {/* Clarification Reply Box */}
              {claim.status === 'CLARIFICATION_REQUIRED' &&
                claim.submitterId === actor.userId && (
                  <div className="mt-4 rounded-xl border border-orange-800/70 bg-orange-950/30 p-3.5">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-orange-300">
                      <MessageSquareReply className="h-4 w-4" />
                      Reviewer requested clarification — respond to resume approval workflow
                    </div>
                    <div className="mt-2 flex gap-2">
                      <input
                        value={replyText[claim.claimId] ?? ''}
                        onChange={(e) =>
                          setReplyText((p) => ({ ...p, [claim.claimId]: e.target.value }))
                        }
                        placeholder="Enter explanation or invoice clarification…"
                        className="flex-1 rounded-lg border border-orange-800/60 bg-[#070a0f] px-3 py-1.5 text-xs text-white outline-none focus:border-orange-500"
                      />
                      <button
                        disabled={busyId === claim.claimId}
                        onClick={() => void handleClarifySubmit(claim.claimId)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-orange-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-orange-400 disabled:opacity-50"
                      >
                        <Send className="h-3.5 w-3.5" />
                        Send Reply
                      </button>
                    </div>
                  </div>
                )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
