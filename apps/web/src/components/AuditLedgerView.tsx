'use client';

import { useState } from 'react';
import { Clock, Download, RefreshCw, RotateCcw, ShieldCheck } from 'lucide-react';
import {
  apiRequest,
  formatDateTime,
  type AuditEntry,
  type AuditIntegrity,
  type UserPersona,
} from '@/lib/api-client';

interface Props {
  actor: UserPersona;
  entries: AuditEntry[];
  integrity: AuditIntegrity;
  mode: 'local' | 'aws';
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, type?: 'ok' | 'err') => void;
}

export function AuditLedgerView({
  actor,
  entries,
  integrity,
  mode,
  onRefresh,
  onNotify,
}: Props) {
  const [actionFilter, setActionFilter] = useState('ALL');
  const [busy, setBusy] = useState(false);

  const actions = ['ALL', ...Array.from(new Set(entries.map((e) => e.action)))];
  const filtered =
    actionFilter === 'ALL' ? entries : entries.filter((e) => e.action === actionFilter);

  async function handleSlaScan() {
    setBusy(true);
    try {
      const res = await apiRequest<{ remindedCount: number }>('/sla/scan', {
        method: 'POST',
        userId: actor.userId,
      });
      onNotify(`48h Step Functions SLA scan triggered (${res.remindedCount} reminder alerts sent).`);
      await onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'SLA scan failed', 'err');
    } finally {
      setBusy(false);
    }
  }

  async function handleResetDemo() {
    setBusy(true);
    try {
      await apiRequest('/demo/reset', { method: 'POST', userId: actor.userId });
      onNotify('Demo workspace reset to clean seeded state.');
      await onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Reset failed', 'err');
    } finally {
      setBusy(false);
    }
  }

  function exportAuditJson() {
    const blob = new Blob([JSON.stringify({ integrity, entries }, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `club-treasury-immutable-audit-chain.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-teal-800/60 bg-[#091316] p-5">
        <div className="flex items-start gap-3">
          <ShieldCheck className="mt-0.5 h-6 w-6 text-teal-400" />
          <div>
            <div className="text-sm font-semibold text-teal-200">
              {integrity.valid
                ? `Cryptographic Hash Chain Verified (${integrity.checkedCount} Append-Only Records)`
                : `Hash Chain Broken at Seq #${integrity.brokenAtSeq}`}
            </div>
            <div className="mt-1 font-mono text-[11px] text-teal-400/80">
              Head SHA-256: {integrity.headHash}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {(actor.role === 'Treasurer' || actor.role === 'FacultyApprover') && (
            <button
              disabled={busy}
              onClick={() => void handleSlaScan()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-700/70 bg-amber-950/50 px-3 py-1.5 text-xs font-medium text-amber-200 hover:bg-amber-900/60"
            >
              <Clock className="h-3.5 w-3.5" /> Trigger 48h SLA Scan
            </button>
          )}
          <button
            onClick={() => void onRefresh()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-200 hover:border-slate-500"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Re-Verify Chain
          </button>
          <button
            onClick={exportAuditJson}
            className="inline-flex items-center gap-1.5 rounded-lg bg-teal-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-teal-400"
          >
            <Download className="h-3.5 w-3.5" /> Export Audit JSON
          </button>
          {mode === 'local' && (
            <button
              disabled={busy}
              onClick={() => void handleResetDemo()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-300 hover:text-white"
            >
              <RotateCcw className="h-3.5 w-3.5" /> Reset Demo
            </button>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold text-white">Append-Only DynamoDB Audit Ledger</h2>
        <select
          value={actionFilter}
          onChange={(e) => setActionFilter(e.target.value)}
          className="rounded-lg border border-slate-700 bg-[#0d121b] px-3 py-1.5 text-xs text-white"
        >
          {actions.map((a) => (
            <option key={a} value={a}>
              Action: {a}
            </option>
          ))}
        </select>
      </div>

      <div className="overflow-x-auto rounded-xl border border-slate-800 bg-[#0d121b]">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-800 bg-[#080c12] font-mono text-[11px] uppercase text-slate-400">
            <tr>
              <th className="px-3 py-2.5">Seq</th>
              <th className="px-3 py-2.5">Timestamp</th>
              <th className="px-3 py-2.5">Actor</th>
              <th className="px-3 py-2.5">Action</th>
              <th className="px-3 py-2.5">Transition</th>
              <th className="px-3 py-2.5">Receipt SHA-256</th>
              <th className="px-3 py-2.5">Chain (prev → entry)</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/70">
            {filtered.map((entry) => (
              <tr key={entry.seq} className="hover:bg-slate-900/40">
                <td className="px-3 py-2.5 font-mono font-semibold text-teal-300">#{entry.seq}</td>
                <td className="px-3 py-2.5 font-mono text-[11px] text-slate-400">
                  {formatDateTime(entry.timestamp)}
                </td>
                <td className="px-3 py-2.5">
                  <div className="font-medium text-slate-200">{entry.actorName}</div>
                  <div className="font-mono text-[10px] text-slate-500">{entry.actorRole}</div>
                </td>
                <td className="px-3 py-2.5">
                  <span
                    className={`rounded border px-2 py-0.5 font-mono text-[10px] font-semibold ${
                      entry.action === 'PAYOUT_DETAILS_REVEALED'
                        ? 'border-amber-700/70 bg-amber-950/60 text-amber-300'
                        : entry.action === 'DUPLICATE_RECEIPT_BLOCKED' ||
                            entry.action === 'CLAIM_REJECTED'
                          ? 'border-rose-700/70 bg-rose-950/60 text-rose-300'
                          : 'border-slate-700 bg-slate-900 text-slate-200'
                    }`}
                  >
                    {entry.action}
                  </span>
                </td>
                <td className="px-3 py-2.5 font-mono text-[11px] text-slate-300">
                  {entry.entityId}: {entry.previousState} → {entry.newState}
                </td>
                <td className="px-3 py-2.5 font-mono text-[10px] text-slate-500">
                  {entry.receiptSha256 === 'NONE' ? '—' : `${entry.receiptSha256.slice(0, 12)}…`}
                </td>
                <td className="px-3 py-2.5 font-mono text-[10px] text-slate-400">
                  {entry.prevHash.slice(0, 8)}… →{' '}
                  <span className="text-teal-300">{entry.entryHash.slice(0, 8)}…</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
