'use client';

import { useState } from 'react';
import {
  BarChart3,
  Database,
  Download,
  FileSpreadsheet,
  Printer,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import {
  apiRequest,
  formatDateTime,
  formatInr,
  type AthenaResponse,
  type EventWithMetrics,
  type SpendReport,
  type UserPersona,
} from '@/lib/api-client';

interface Props {
  actor: UserPersona;
  events: EventWithMetrics[];
  reports: SpendReport[];
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, type?: 'ok' | 'err') => void;
}

const PRESETS: { id: AthenaResponse['preset']; label: string }[] = [
  { id: 'SPEND_BY_CATEGORY', label: 'Spend by Category' },
  { id: 'APPROVAL_TURNAROUND', label: 'Approval Turnaround (Hrs)' },
  { id: 'SEMESTER_BURN_RATE', label: 'Semester Burn Rate' },
  { id: 'TOP_VENDORS', label: 'Top Vendors' },
  { id: 'EVENT_VARIANCE', label: 'Event × Category Matrix' },
];

export function ReportsAthenaStudio({
  actor,
  events,
  reports,
  onRefresh,
  onNotify,
}: Props) {
  const [selectedEventId, setSelectedEventId] = useState(events[0]?.eventId ?? '');
  const [generating, setGenerating] = useState(false);
  const [activeReport, setActiveReport] = useState<SpendReport | null>(reports[0] ?? null);

  const [preset, setPreset] = useState<AthenaResponse['preset']>('SPEND_BY_CATEGORY');
  const [athenaEventFilter, setAthenaEventFilter] = useState<string>('');
  const [athenaRes, setAthenaRes] = useState<AthenaResponse | null>(null);
  const [runningSql, setRunningSql] = useState(false);

  const canGenerate = actor.role === 'Treasurer' || actor.role === 'FacultyApprover';

  async function handleGenerateReport() {
    if (!selectedEventId) return;
    setGenerating(true);
    try {
      const res = await apiRequest<{ report: SpendReport }>('/reports/generate', {
        method: 'POST',
        userId: actor.userId,
        body: { eventId: selectedEventId },
      });
      setActiveReport(res.report);
      onNotify(`Official Post-Event Spend Report generated for ${res.report.eventName}.`);
      await onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Report generation failed', 'err');
    } finally {
      setGenerating(false);
    }
  }

  async function handleRunAthena(nextPreset?: AthenaResponse['preset']) {
    const chosen = nextPreset ?? preset;
    if (nextPreset) setPreset(nextPreset);
    setRunningSql(true);
    try {
      const data = await apiRequest<AthenaResponse>('/analytics/athena', {
        method: 'POST',
        userId: actor.userId,
        body: {
          preset: chosen,
          ...(athenaEventFilter ? { eventId: athenaEventFilter } : {}),
        },
      });
      setAthenaRes(data);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Athena query failed', 'err');
    } finally {
      setRunningSql(false);
    }
  }

  function downloadCsv(report: SpendReport) {
    const header =
      'claimId,title,submitterName,vendorName,category,expenseDate,amountINR,status,receiptSha256,payoutReference,settledAt';
    const rows = report.approvedClaims.map((c) =>
      [
        c.claimId,
        `"${c.title.replace(/"/g, '""')}"`,
        `"${c.submitterName}"`,
        `"${c.vendorName.replace(/"/g, '""')}"`,
        `"${c.category}"`,
        c.expenseDate,
        c.amount,
        c.status,
        c.receiptSha256,
        c.payoutReference ?? '',
        c.settledAt ?? '',
      ].join(',')
    );
    const blob = new Blob([[header, ...rows].join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${report.eventId}-spend-report-${report.reportId}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function downloadJson(report: SpendReport) {
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${report.eventId}-spend-report-${report.reportId}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const shownReport = activeReport ?? reports[0] ?? null;

  return (
    <div className="space-y-8">
      {/* Post-Event Spend Report Generator */}
      <div className="space-y-4">
        <div className="no-print flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-white">
              Official Post-Event Spend Reports
            </h2>
            <p className="text-xs text-slate-400">
              Compiled strictly from <strong>APPROVED</strong> and <strong>REIMBURSED</strong> bills — never pending or rejected claims.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={selectedEventId}
              onChange={(e) => setSelectedEventId(e.target.value)}
              className="rounded-lg border border-slate-700 bg-[#0d121b] px-3 py-2 text-xs text-white"
            >
              {events.map((ev) => (
                <option key={ev.eventId} value={ev.eventId}>
                  {ev.name}
                </option>
              ))}
            </select>
            {canGenerate && (
              <button
                disabled={generating}
                onClick={() => void handleGenerateReport()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
              >
                <Sparkles className="h-3.5 w-3.5" />
                {generating ? 'Generating…' : 'Generate Official Report'}
              </button>
            )}
          </div>
        </div>

        {/* Saved Reports Pills */}
        {reports.length > 0 && (
          <div className="no-print flex flex-wrap gap-2">
            {reports.map((r) => (
              <button
                key={r.reportId}
                onClick={() => setActiveReport(r)}
                className={`rounded-lg border px-3 py-1.5 text-xs transition ${
                  shownReport?.reportId === r.reportId
                    ? 'border-emerald-500 bg-emerald-950/30 text-emerald-200'
                    : 'border-slate-800 bg-[#0d121b] text-slate-400 hover:text-white'
                }`}
              >
                {r.eventName} • {formatInr(r.totalApprovedAmount)} ({r.reportId})
              </button>
            ))}
          </div>
        )}

        {shownReport ? (
          <div className="print-only-card space-y-5 rounded-xl border border-slate-800 bg-[#0d121b] p-6">
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-800 pb-4">
              <div>
                <div className="font-mono text-[11px] uppercase tracking-wider text-emerald-400">
                  Official Verified Post-Event Spend Report • {shownReport.reportId}
                </div>
                <h3 className="mt-1 text-xl font-semibold text-white">
                  {shownReport.eventName}
                </h3>
                <div className="mt-1 text-xs text-slate-400">
                  Generated by {shownReport.generatedBy} ({shownReport.generatedByRole}) on{' '}
                  {formatDateTime(shownReport.generatedAt)}
                </div>
              </div>
              <div className="no-print flex flex-wrap gap-2">
                <button
                  onClick={() => downloadCsv(shownReport)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-200 hover:border-slate-500"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5" /> CSV
                </button>
                <button
                  onClick={() => downloadJson(shownReport)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-200 hover:border-slate-500"
                >
                  <Download className="h-3.5 w-3.5" /> JSON
                </button>
                <button
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-white"
                >
                  <Printer className="h-3.5 w-3.5" /> Print / PDF
                </button>
              </div>
            </div>

            {/* Summary KPIs */}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-lg border border-slate-800 bg-[#080c12] p-3">
                <div className="text-[11px] text-slate-400">Allocated Budget</div>
                <div className="mt-1 font-mono text-lg font-semibold text-white">
                  {formatInr(shownReport.allocatedBudget)}
                </div>
              </div>
              <div className="rounded-lg border border-slate-800 bg-[#080c12] p-3">
                <div className="text-[11px] text-emerald-400">Strictly Approved Spend</div>
                <div className="mt-1 font-mono text-lg font-semibold text-emerald-300">
                  {formatInr(shownReport.totalApprovedAmount)}
                </div>
              </div>
              <div className="rounded-lg border border-slate-800 bg-[#080c12] p-3">
                <div className="text-[11px] text-slate-400">Budget Variance</div>
                <div className="mt-1 font-mono text-lg font-semibold text-slate-100">
                  {formatInr(shownReport.budgetVariance)} ({shownReport.utilizationPct}%)
                </div>
              </div>
              <div className="rounded-lg border border-slate-800 bg-[#080c12] p-3">
                <div className="text-[11px] text-teal-400">Offline Reimbursed</div>
                <div className="mt-1 font-mono text-lg font-semibold text-teal-300">
                  {formatInr(shownReport.totalReimbursedAmount)}
                </div>
              </div>
            </div>

            {/* Bedrock AI Executive Summary */}
            <div className="rounded-xl border border-sky-900/60 bg-[#09121c] p-4">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-sky-300">
                <Sparkles className="h-4 w-4" /> Executive Financial Narrative (Bedrock)
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-200">
                {shownReport.executiveSummary}
              </p>
            </div>

            {/* Category Breakdown Bars */}
            <div className="space-y-2">
              <div className="text-xs font-semibold text-slate-300">Category Spend Distribution</div>
              {shownReport.categoryBreakdown.map((cat) => (
                <div key={cat.category} className="space-y-1 text-xs">
                  <div className="flex justify-between">
                    <span className="text-slate-300">
                      {cat.category} ({cat.claimCount} bills)
                    </span>
                    <span className="font-mono text-slate-200">
                      {formatInr(cat.amount)} ({cat.sharePct}%)
                    </span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-slate-800">
                    <div
                      className="h-full rounded-full bg-emerald-500"
                      style={{ width: `${Math.min(100, cat.sharePct)}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>

            {/* Approved Bills Table */}
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-800 text-[11px] uppercase text-slate-400">
                  <tr>
                    <th className="py-2 pr-3">Claim</th>
                    <th className="py-2 pr-3">Vendor</th>
                    <th className="py-2 pr-3">Category</th>
                    <th className="py-2 pr-3">Submitter</th>
                    <th className="py-2 pr-3">Receipt SHA-256</th>
                    <th className="py-2 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {shownReport.approvedClaims.map((c) => (
                    <tr key={c.claimId}>
                      <td className="py-2 pr-3 font-medium text-slate-200">{c.title}</td>
                      <td className="py-2 pr-3 text-slate-400">{c.vendorName}</td>
                      <td className="py-2 pr-3 text-slate-400">{c.category}</td>
                      <td className="py-2 pr-3 text-slate-300">{c.submitterName}</td>
                      <td className="py-2 pr-3 font-mono text-[10px] text-slate-500">
                        {c.receiptSha256.slice(0, 14)}…
                      </td>
                      <td className="py-2 text-right font-mono font-semibold text-white">
                        {formatInr(c.amount)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 pt-3 font-mono text-[11px] text-teal-400">
              <span className="inline-flex items-center gap-1.5">
                <ShieldCheck className="h-4 w-4" /> Verifiable Audit Head Hash: {shownReport.auditHeadHash}
              </span>
              <span className="text-slate-500">S3 Partition: {shownReport.s3Key}</span>
            </div>
          </div>
        ) : (
          <div className="no-print rounded-xl border border-slate-800 bg-[#0d121b] p-8 text-center text-xs text-slate-400">
            Select an event and click <strong>Generate Official Report</strong> to compile verified approved spend, Bedrock summary, and CSV/PDF export.
          </div>
        )}
      </div>

      {/* Amazon Athena + Glue SQL Analytics Studio */}
      <div className="no-print rounded-xl border border-slate-800 bg-[#0d121b] p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="inline-flex items-center gap-2 text-base font-semibold text-white">
              <Database className="h-4 w-4 text-sky-400" />
              Amazon Athena + AWS Glue Analytics Studio
            </h3>
            <p className="text-xs text-slate-400">
              Queries partitioned S3 JSON records (<code className="font-mono">year=.../event_id=.../</code>) in{' '}
              <code className="font-mono">club_treasury_analytics.approved_claims</code>.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <select
              value={athenaEventFilter}
              onChange={(e) => setAthenaEventFilter(e.target.value)}
              className="rounded-lg border border-slate-700 bg-[#070a0f] px-3 py-1.5 text-xs text-white"
            >
              <option value="">All Club Events</option>
              {events.map((e) => (
                <option key={e.eventId} value={e.eventId}>
                  {e.name}
                </option>
              ))}
            </select>
            <button
              disabled={runningSql}
              onClick={() => void handleRunAthena()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-50"
            >
              <BarChart3 className="h-3.5 w-3.5" />
              {runningSql ? 'Running Query…' : 'Execute Athena SQL'}
            </button>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          {PRESETS.map((p) => (
            <button
              key={p.id}
              onClick={() => void handleRunAthena(p.id)}
              className={`rounded-lg border px-3 py-1.5 text-xs transition ${
                preset === p.id
                  ? 'border-sky-500 bg-sky-950/40 text-sky-200'
                  : 'border-slate-800 bg-[#080c12] text-slate-400 hover:text-white'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>

        {athenaRes && (
          <div className="space-y-3">
            <div className="rounded-lg border border-slate-800 bg-[#06090e] p-3 font-mono text-[11px] text-sky-200">
              <div className="mb-1.5 flex items-center justify-between text-[10px] text-slate-500">
                <span>ENGINE: {athenaRes.executionEngine}</span>
                <span>
                  {athenaRes.scannedPartitions} S3 partitions scanned • {athenaRes.executionTimeMs}ms
                </span>
              </div>
              <pre className="overflow-x-auto whitespace-pre-wrap">{athenaRes.sql}</pre>
            </div>

            <div className="overflow-x-auto rounded-lg border border-slate-800">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#080c12] font-mono text-[11px] uppercase text-slate-400">
                  <tr>
                    {athenaRes.columns.map((col) => (
                      <th key={col} className="px-3 py-2">
                        {col}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {athenaRes.rows.map((row, i) => (
                    <tr key={i} className="hover:bg-slate-900/40">
                      {athenaRes.columns.map((col) => (
                        <td key={col} className="px-3 py-2 font-mono text-slate-200">
                          {String(row[col] ?? '')}
                        </td>
                      ))}
                    </tr>
                  ))}
                  {athenaRes.rows.length === 0 && (
                    <tr>
                      <td
                        colSpan={athenaRes.columns.length || 1}
                        className="px-3 py-6 text-center text-slate-500"
                      >
                        No approved claim partitions matched this filter.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
