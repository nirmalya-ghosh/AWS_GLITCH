'use client';

import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  HelpCircle,
  Maximize2,
  ShieldCheck,
  Sparkles,
  XCircle,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  apiRequest,
  formatDateTime,
  formatInr,
  type AuditEntry,
  type ClaimRecord,
  type EventWithMetrics,
  type UserPersona,
} from '@/lib/api-client';
import { AnomalyBadge, ClaimStatusBadge, TierBadge } from './StatusBadge';

interface Props {
  actor: UserPersona;
  claims: ClaimRecord[];
  events: EventWithMetrics[];
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, type?: 'ok' | 'err') => void;
}

export function ApprovalWorkbench({
  actor,
  claims,
  events,
  onRefresh,
  onNotify,
}: Props) {
  const actionableQueue = claims.filter((c) => {
    if (actor.role === 'Treasurer') return c.status === 'TREASURER_REVIEW';
    if (actor.role === 'FacultyApprover') return c.status === 'FACULTY_APPROVAL';
    return false;
  });

  const allReviewable = claims.filter((c) =>
    ['TREASURER_REVIEW', 'FACULTY_APPROVAL', 'CLARIFICATION_REQUIRED', 'APPROVED', 'REJECTED'].includes(
      c.status
    )
  );

  const [queueMode, setQueueMode] = useState<'actionable' | 'all'>('actionable');
  const displayedList = queueMode === 'actionable' && actionableQueue.length > 0 ? actionableQueue : allReviewable;

  const [selectedId, setSelectedId] = useState<string>(displayedList[0]?.claimId ?? '');
  const [zoom, setZoom] = useState(1);
  const [remark, setRemark] = useState('');
  const [allowBudgetOverride, setAllowBudgetOverride] = useState(false);
  const [busy, setBusy] = useState(false);

  const [receiptUrl, setReceiptUrl] = useState<string | null>(null);
  const [claimAudits, setClaimAudits] = useState<AuditEntry[]>([]);

  const selectedClaim =
    claims.find((c) => c.claimId === selectedId) ?? displayedList[0] ?? null;
  const selectedEvent = events.find((e) => e.eventId === selectedClaim?.eventId) ?? null;

  useEffect(() => {
    if (!selectedClaim) {
      setReceiptUrl(null);
      setClaimAudits([]);
      return;
    }
    let cancelled = false;
    setZoom(1);
    apiRequest<{
      receiptUrl: string;
      auditTrail: AuditEntry[];
    }>(`/claims/${selectedClaim.claimId}`, {
      userId: actor.userId,
    })
      .then((res) => {
        if (!cancelled) {
          setReceiptUrl(res.receiptUrl);
          setClaimAudits(res.auditTrail.slice(0, 8));
        }
      })
      .catch(() => {
        if (!cancelled) setReceiptUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedClaim?.claimId, actor.userId]);

  const canActOnSelected =
    selectedClaim &&
    ((actor.role === 'Treasurer' && selectedClaim.status === 'TREASURER_REVIEW') ||
      (actor.role === 'FacultyApprover' && selectedClaim.status === 'FACULTY_APPROVAL'));

  async function handleDecision(action: 'APPROVE' | 'REQUEST_INFO' | 'REJECT') {
    if (!selectedClaim) return;
    if (remark.trim().length < 2) {
      onNotify('Please enter a reviewer remark before submitting a decision.', 'err');
      return;
    }
    setBusy(true);
    try {
      await apiRequest(`/claims/${selectedClaim.claimId}/decision`, {
        method: 'POST',
        userId: actor.userId,
        body: {
          action,
          remark: remark.trim(),
          allowBudgetOverride,
        },
      });
      onNotify(`Decision "${action}" recorded for ${selectedClaim.claimId} via Step Functions callback.`);
      setRemark('');
      setAllowBudgetOverride(false);
      await onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Decision failed', 'err');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      {/* Queue Filter Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-white">Split-Screen Approval Workbench</h2>
          <p className="text-xs text-slate-400">
            Inspect private S3 presigned receipts (60s TTL), Bedrock AI flags, budget impact, and execute Step Functions decisions.
          </p>
        </div>
        <div className="flex items-center gap-2 rounded-lg border border-slate-800 bg-[#0d121b] p-1 text-xs">
          <button
            onClick={() => setQueueMode('actionable')}
            className={`rounded-md px-3 py-1 font-medium ${
              queueMode === 'actionable'
                ? 'bg-emerald-500 text-slate-950'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            My Queue ({actionableQueue.length})
          </button>
          <button
            onClick={() => setQueueMode('all')}
            className={`rounded-md px-3 py-1 font-medium ${
              queueMode === 'all' ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            All Claims ({allReviewable.length})
          </button>
        </div>
      </div>

      {/* Horizontal Claim Selector Strip */}
      <div className="flex gap-2.5 overflow-x-auto pb-1">
        {displayedList.map((c) => {
          const active = c.claimId === selectedClaim?.claimId;
          return (
            <button
              key={c.claimId}
              onClick={() => setSelectedId(c.claimId)}
              className={`min-w-[230px] shrink-0 rounded-xl border p-3 text-left transition ${
                active
                  ? 'border-emerald-500/80 bg-emerald-950/20'
                  : 'border-slate-800 bg-[#0d121b] hover:border-slate-700'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[11px] text-slate-400">{c.claimId}</span>
                <span className="font-mono text-xs font-semibold text-white">
                  {formatInr(c.amount)}
                </span>
              </div>
              <div className="mt-1 truncate text-xs font-medium text-slate-100">{c.title}</div>
              <div className="mt-2 flex items-center justify-between gap-2">
                <ClaimStatusBadge status={c.status} />
                {(c.aiAudit?.anomalies.length ?? 0) > 0 && (
                  <span className="rounded bg-rose-950/80 px-1.5 py-0.5 font-mono text-[10px] text-rose-300">
                    {c.aiAudit?.anomalies.length} Flag
                  </span>
                )}
              </div>
            </button>
          );
        })}
      </div>

      {!selectedClaim ? (
        <div className="rounded-xl border border-slate-800 bg-[#0d121b] p-10 text-center text-sm text-slate-400">
          No claims available in this view.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* LEFT PANE: Zoomable Receipt + Bedrock AI Audit */}
          <div className="space-y-4 lg:col-span-6">
            <div className="rounded-xl border border-slate-800 bg-[#0d121b] p-4">
              <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                <div>
                  <div className="text-xs font-semibold text-white">
                    Receipt Evidence ({selectedClaim.receiptFileName})
                  </div>
                  <div className="font-mono text-[10px] text-slate-500">
                    SHA-256: {selectedClaim.receiptSha256.slice(0, 24)}… • 60s Presigned GET
                  </div>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    onClick={() => setZoom((z) => Math.max(0.6, z - 0.2))}
                    className="rounded border border-slate-700 p-1.5 text-slate-300 hover:bg-slate-800"
                    title="Zoom out"
                  >
                    <ZoomOut className="h-3.5 w-3.5" />
                  </button>
                  <button
                    onClick={() => setZoom(1)}
                    className="rounded border border-slate-700 p-1.5 text-slate-300 hover:bg-slate-800"
                    title="Reset zoom"
                  >
                    <Maximize2 className="h-3.5 w-3.5" />
                  </button>
                  <button
                    onClick={() => setZoom((z) => Math.min(2.2, z + 0.2))}
                    className="rounded border border-slate-700 p-1.5 text-slate-300 hover:bg-slate-800"
                    title="Zoom in"
                  >
                    <ZoomIn className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              <div className="mt-3 flex h-[340px] items-center justify-center overflow-auto rounded-lg border border-slate-800 bg-[#070a0f] p-3">
                {receiptUrl ? (
                  selectedClaim.receiptMimeType === 'application/pdf' ? (
                    <iframe
                      src={receiptUrl}
                      title="Receipt PDF"
                      className="h-full w-full rounded bg-white"
                    />
                  ) : (
                    <img
                      src={receiptUrl}
                      alt={selectedClaim.receiptFileName}
                      style={{ transform: `scale(${zoom})`, transformOrigin: 'center' }}
                      className="max-h-full rounded shadow-lg transition-transform"
                    />
                  )
                ) : (
                  <div className="text-xs text-slate-500">Loading presigned receipt…</div>
                )}
              </div>
            </div>

            {/* Bedrock AI Extraction & Anomaly Flags */}
            {selectedClaim.aiAudit && (
              <div className="rounded-xl border border-sky-900/60 bg-[#0b121c] p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-sky-300">
                    <Sparkles className="h-4 w-4" /> Bedrock AI Audit Report
                  </span>
                  <span className="font-mono text-[11px] text-sky-300">
                    Confidence: {(selectedClaim.aiAudit.confidenceScore * 100).toFixed(0)}%
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-2 rounded-lg border border-slate-800 bg-[#070a0f] p-3 text-xs">
                  <div>
                    <div className="text-[10px] uppercase text-slate-500">AI Extracted Total</div>
                    <div
                      className={`font-mono font-semibold ${
                        Math.abs(selectedClaim.aiAudit.totalAmount - selectedClaim.amount) > 1
                          ? 'text-rose-400'
                          : 'text-emerald-300'
                      }`}
                    >
                      {formatInr(selectedClaim.aiAudit.totalAmount)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase text-slate-500">Claimed Amount</div>
                    <div className="font-mono font-semibold text-white">
                      {formatInr(selectedClaim.amount)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase text-slate-500">Invoice #</div>
                    <div className="font-mono text-slate-300">
                      {selectedClaim.aiAudit.invoiceNumber}
                    </div>
                  </div>
                </div>

                {selectedClaim.aiAudit.anomalies.length === 0 ? (
                  <div className="rounded-lg border border-emerald-800/60 bg-emerald-950/30 px-3 py-2 text-xs text-emerald-300">
                    ✓ Zero anomalies detected — vendor, date window, and invoice total match cleanly.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {selectedClaim.aiAudit.anomalies.map((a, idx) => (
                      <AnomalyBadge key={idx} anomaly={a} />
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* RIGHT PANE: Budget Impact, Audit Trail & Step Functions Decision */}
          <div className="space-y-4 lg:col-span-6">
            <div className="rounded-xl border border-slate-800 bg-[#0d121b] p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-800 pb-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs text-slate-400">{selectedClaim.claimId}</span>
                    <ClaimStatusBadge status={selectedClaim.status} />
                    <TierBadge
                      tier={selectedClaim.tier}
                      overBudget={selectedClaim.overBudgetFlag}
                    />
                  </div>
                  <h3 className="mt-1 text-base font-semibold text-white">{selectedClaim.title}</h3>
                  <p className="text-xs text-slate-400">
                    Submitter: <span className="text-slate-200">{selectedClaim.submitterName}</span> •
                    Masked Payout: <span className="font-mono text-slate-300">{selectedClaim.payoutMaskedPreview ?? '•••• ----'}</span>
                  </p>
                </div>
                <div className="text-right font-mono text-2xl font-semibold text-white">
                  {formatInr(selectedClaim.amount)}
                </div>
              </div>

              {/* Event Budget Impact Preview */}
              {selectedEvent && (
                <div className="rounded-lg border border-slate-800 bg-[#080c12] p-3.5 text-xs">
                  <div className="flex items-center justify-between font-medium text-slate-200">
                    <span>Budget Impact: {selectedEvent.name}</span>
                    <span className="font-mono text-slate-400">
                      Remaining: {formatInr(selectedEvent.metrics.remainingBudget)}
                    </span>
                  </div>
                  <div className="mt-2 flex h-2.5 overflow-hidden rounded-full bg-slate-800">
                    <div
                      className="bg-emerald-500"
                      style={{ width: `${selectedEvent.metrics.approvedPct}%` }}
                    />
                    <div
                      className="bg-amber-400"
                      style={{ width: `${selectedEvent.metrics.pendingPct}%` }}
                    />
                  </div>
                  <div className="mt-2 flex justify-between text-[11px] text-slate-400">
                    <span>Approved: {formatInr(selectedEvent.approvedAmount)}</span>
                    <span>Pending: {formatInr(selectedEvent.pendingAmount)}</span>
                    <span>Cap: {formatInr(selectedEvent.allocatedBudget)}</span>
                  </div>
                </div>
              )}

              {/* Step Functions Action Controls */}
              {canActOnSelected ? (
                <div className="space-y-3 rounded-xl border border-emerald-800/50 bg-[#0a1314] p-4">
                  <div className="text-xs font-semibold text-emerald-300">
                    Step Functions Human-in-the-Loop Decision ({actor.role})
                  </div>
                  <textarea
                    rows={2}
                    value={remark}
                    onChange={(e) => setRemark(e.target.value)}
                    placeholder="Enter mandatory review remark for the immutable audit ledger…"
                    className="w-full rounded-lg border border-slate-700 bg-[#070a0f] px-3 py-2 text-xs text-white outline-none focus:border-emerald-500"
                  />
                  {selectedClaim.overBudgetFlag && actor.role === 'FacultyApprover' && (
                    <label className="flex items-center gap-2 text-xs text-amber-200">
                      <input
                        type="checkbox"
                        checked={allowBudgetOverride}
                        onChange={(e) => setAllowBudgetOverride(e.target.checked)}
                      />
                      Grant Faculty Over-Budget Override Sign-Off
                    </label>
                  )}
                  <div className="flex flex-wrap gap-2">
                    <button
                      disabled={busy}
                      onClick={() => void handleDecision('APPROVE')}
                      className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      {actor.role === 'Treasurer' &&
                      (selectedClaim.tier === 'TIER_2' || selectedClaim.overBudgetFlag)
                        ? 'Verify & Forward to Faculty'
                        : 'Approve Claim'}
                    </button>
                    <button
                      disabled={busy}
                      onClick={() => void handleDecision('REQUEST_INFO')}
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-amber-600/70 bg-amber-950/50 px-3 py-2 text-xs font-semibold text-amber-200 hover:bg-amber-900/60 disabled:opacity-50"
                    >
                      <HelpCircle className="h-4 w-4" /> Request Info
                    </button>
                    <button
                      disabled={busy}
                      onClick={() => void handleDecision('REJECT')}
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-rose-700/70 bg-rose-950/60 px-3 py-2 text-xs font-semibold text-rose-200 hover:bg-rose-900/60 disabled:opacity-50"
                    >
                      <XCircle className="h-4 w-4" /> Reject
                    </button>
                  </div>
                </div>
              ) : (
                <div className="rounded-lg border border-slate-800 bg-[#080c12] p-3 text-xs text-slate-400">
                  {actor.role === 'Member'
                    ? 'Switch role to Treasurer or FacultyApprover to execute approval decisions.'
                    : `Claim is in status "${selectedClaim.status}" — currently ${
                        selectedClaim.status === 'FACULTY_APPROVAL'
                          ? 'awaiting FacultyApprover'
                          : selectedClaim.status === 'TREASURER_REVIEW'
                            ? 'awaiting Treasurer'
                            : 'closed / awaiting member'
                      }.`}
                </div>
              )}

              {/* Claim Immutable Audit Snippet */}
              <div>
                <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-slate-300">
                  <ShieldCheck className="h-4 w-4 text-teal-400" />
                  Immutable Event & Claim Hash-Chain History
                </div>
                <div className="max-h-52 space-y-1.5 overflow-y-auto pr-1">
                  {claimAudits.map((a) => (
                    <div
                      key={a.seq}
                      className="flex items-center justify-between rounded-lg border border-slate-800/80 bg-[#080c12] px-3 py-2 text-[11px]"
                    >
                      <div>
                        <span className="font-mono font-semibold text-teal-300">#{a.seq}</span>{' '}
                        <span className="font-medium text-slate-200">{a.action}</span>
                        <div className="text-[10px] text-slate-500">
                          {a.actorName} ({a.actorRole}) • {a.previousState} → {a.newState}
                        </div>
                      </div>
                      <div className="text-right font-mono text-[10px] text-slate-500">
                        <div>{formatDateTime(a.timestamp)}</div>
                        <div>{a.entryHash.slice(0, 10)}…</div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
