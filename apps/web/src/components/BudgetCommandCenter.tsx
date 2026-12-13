'use client';

import { useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Calendar,
  MapPin,
  Pencil,
  Plus,
  ShieldCheck,
  Wallet,
} from 'lucide-react';
import {
  apiRequest,
  formatInr,
  type AuditIntegrity,
  type ClaimRecord,
  type EventWithMetrics,
  type UserPersona,
} from '@/lib/api-client';

interface Props {
  actor: UserPersona;
  events: EventWithMetrics[];
  claims: ClaimRecord[];
  auditIntegrity: AuditIntegrity;
  onRefresh: () => Promise<void>;
  onDrilldownEvent: (eventId: string) => void;
  onNotify: (msg: string, type?: 'ok' | 'err') => void;
}

export function BudgetCommandCenter({
  actor,
  events,
  claims,
  auditIntegrity,
  onRefresh,
  onDrilldownEvent,
  onNotify,
}: Props) {
  const [showCreate, setShowCreate] = useState(false);
  const [editingEvent, setEditingEvent] = useState<EventWithMetrics | null>(null);
  const [busy, setBusy] = useState(false);

  const [newName, setNewName] = useState('');
  const [newVenue, setNewVenue] = useState('Main Auditorium');
  const [newStart, setNewStart] = useState('2026-12-22');
  const [newEnd, setNewEnd] = useState('2026-12-23');
  const [newBudget, setNewBudget] = useState('25000');
  const [newDesc, setNewDesc] = useState('');

  const [editBudgetVal, setEditBudgetVal] = useState('');
  const [editReason, setEditReason] = useState('');

  const canManageBudgets = actor.role === 'Treasurer' || actor.role === 'FacultyApprover';

  const totalAllocated = events.reduce((s, e) => s + e.allocatedBudget, 0);
  const totalApproved = events.reduce((s, e) => s + e.approvedAmount, 0);
  const totalPending = events.reduce((s, e) => s + e.pendingAmount, 0);
  const totalReimbursed = events.reduce((s, e) => s + e.reimbursedAmount, 0);
  const totalRemaining = totalAllocated - totalApproved - totalPending;

  async function handleCreateEvent(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await apiRequest('/events', {
        method: 'POST',
        userId: actor.userId,
        body: {
          name: newName,
          venue: newVenue,
          startDate: newStart,
          endDate: newEnd,
          allocatedBudget: Number(newBudget),
          description: newDesc,
        },
      });
      onNotify(`Event "${newName}" created with ₹${Number(newBudget).toLocaleString('en-IN')} budget.`);
      setShowCreate(false);
      setNewName('');
      setNewDesc('');
      await onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to create event', 'err');
    } finally {
      setBusy(false);
    }
  }

  async function handleUpdateBudget(e: React.FormEvent) {
    e.preventDefault();
    if (!editingEvent) return;
    setBusy(true);
    try {
      await apiRequest(`/events/${editingEvent.eventId}/budget`, {
        method: 'PATCH',
        userId: actor.userId,
        body: {
          allocatedBudget: Number(editBudgetVal),
          reason: editReason,
        },
      });
      onNotify(`Budget for ${editingEvent.name} updated and logged to immutable audit ledger.`);
      setEditingEvent(null);
      setEditReason('');
      await onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update budget', 'err');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* KPI Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <div className="rounded-xl border border-slate-800 bg-[#0d121b] p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Total Allocated</span>
            <Wallet className="h-4 w-4 text-slate-500" />
          </div>
          <div className="mt-2 font-mono text-2xl font-semibold text-white">
            {formatInr(totalAllocated)}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">{events.length} active campus events</div>
        </div>

        <div className="rounded-xl border border-emerald-900/50 bg-[#0d121b] p-4">
          <div className="flex items-center justify-between text-xs text-emerald-400">
            <span>Approved / Spent</span>
            <span className="h-2 w-2 rounded-full bg-emerald-400" />
          </div>
          <div className="mt-2 font-mono text-2xl font-semibold text-emerald-300">
            {formatInr(totalApproved)}
          </div>
          <div className="mt-1 text-[11px] text-slate-400">
            {formatInr(totalReimbursed)} offline settled
          </div>
        </div>

        <div className="rounded-xl border border-amber-900/50 bg-[#0d121b] p-4">
          <div className="flex items-center justify-between text-xs text-amber-400">
            <span>Pending / Committed</span>
            <span className="h-2 w-2 rounded-full bg-amber-400" />
          </div>
          <div className="mt-2 font-mono text-2xl font-semibold text-amber-300">
            {formatInr(totalPending)}
          </div>
          <div className="mt-1 text-[11px] text-slate-400">
            Reserved atomically via DynamoDB tx
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#0d121b] p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Remaining Headroom</span>
            <span className="h-2 w-2 rounded-full bg-slate-400" />
          </div>
          <div
            className={`mt-2 font-mono text-2xl font-semibold ${
              totalRemaining < 0 ? 'text-rose-400' : 'text-slate-100'
            }`}
          >
            {formatInr(totalRemaining)}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">Available across club events</div>
        </div>

        <div className="rounded-xl border border-teal-900/60 bg-[#0a1316] p-4">
          <div className="flex items-center justify-between text-xs text-teal-400">
            <span>Audit Hash Chain</span>
            <ShieldCheck className="h-4 w-4 text-teal-400" />
          </div>
          <div className="mt-2 text-lg font-semibold text-teal-200">
            {auditIntegrity.valid ? 'Verified Intact ✓' : 'Tamper Alert!'}
          </div>
          <div className="mt-1 truncate font-mono text-[11px] text-teal-500/90">
            {auditIntegrity.checkedCount} entries • {auditIntegrity.headHash.slice(0, 12)}…
          </div>
        </div>
      </div>

      {/* Section Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-white">
            Live Event Budget Command Center
          </h2>
          <p className="text-xs text-slate-400">
            Real-time segmented utilization: Approved (Emerald) + Pending/Committed (Amber) vs. Remaining Headroom.
          </p>
        </div>
        {canManageBudgets && (
          <button
            onClick={() => setShowCreate(true)}
            className="inline-flex items-center gap-2 rounded-lg bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400"
          >
            <Plus className="h-4 w-4" />
            New Club Event
          </button>
        )}
      </div>

      {/* Event Cards Grid */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        {events.map((ev) => {
          const { metrics } = ev;
          const eventClaims = claims.filter((c) => c.eventId === ev.eventId);
          const pendingCount = eventClaims.filter((c) =>
            ['SUBMITTED', 'AI_AUDITED', 'TREASURER_REVIEW', 'CLARIFICATION_REQUIRED', 'FACULTY_APPROVAL'].includes(
              c.status
            )
          ).length;

          return (
            <div
              key={ev.eventId}
              className="flex flex-col justify-between rounded-xl border border-slate-800/90 bg-[#0d121b] p-5 transition hover:border-slate-700"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-base font-semibold text-white">{ev.name}</h3>
                    <div className="mt-1 flex flex-wrap items-center gap-3 text-[11px] text-slate-400">
                      <span className="inline-flex items-center gap-1">
                        <Calendar className="h-3 w-3" /> {ev.startDate} → {ev.endDate}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="h-3 w-3" /> {ev.venue}
                      </span>
                    </div>
                  </div>
                  {metrics.burnAlertLevel >= 75 && (
                    <span
                      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold ${
                        metrics.burnAlertLevel >= 90
                          ? 'border-rose-700/70 bg-rose-950/70 text-rose-300'
                          : 'border-amber-700/70 bg-amber-950/60 text-amber-300'
                      }`}
                    >
                      <AlertTriangle className="h-3 w-3" />
                      {metrics.utilizationPct}% Burn
                    </span>
                  )}
                </div>

                {ev.description && (
                  <p className="mt-2.5 line-clamp-2 text-xs text-slate-400">{ev.description}</p>
                )}

                {/* Segmented Progress Bar */}
                <div className="mt-4">
                  <div className="mb-1.5 flex items-center justify-between text-xs">
                    <span className="text-slate-400">
                      Committed: <strong className="font-mono text-slate-200">{formatInr(metrics.committedTotal)}</strong>
                    </span>
                    <span className="font-mono text-slate-400">
                      Cap: {formatInr(ev.allocatedBudget)}
                    </span>
                  </div>
                  <div className="flex h-3 w-full overflow-hidden rounded-full bg-slate-800/90 p-0.5">
                    <div
                      className="h-full rounded-l-full bg-emerald-500 transition-all"
                      style={{ width: `${metrics.approvedPct}%` }}
                      title={`Approved: ${formatInr(ev.approvedAmount)}`}
                    />
                    <div
                      className="h-full bg-amber-400 transition-all"
                      style={{ width: `${metrics.pendingPct}%` }}
                      title={`Pending/Committed: ${formatInr(ev.pendingAmount)}`}
                    />
                  </div>
                  <div className="mt-2 grid grid-cols-3 gap-2 text-[11px]">
                    <div className="rounded-lg border border-slate-800/80 bg-[#090d14] px-2.5 py-1.5">
                      <div className="text-emerald-400">Approved</div>
                      <div className="font-mono font-semibold text-slate-100">
                        {formatInr(ev.approvedAmount)}
                      </div>
                    </div>
                    <div className="rounded-lg border border-slate-800/80 bg-[#090d14] px-2.5 py-1.5">
                      <div className="text-amber-400">Pending</div>
                      <div className="font-mono font-semibold text-slate-100">
                        {formatInr(ev.pendingAmount)}
                      </div>
                    </div>
                    <div className="rounded-lg border border-slate-800/80 bg-[#090d14] px-2.5 py-1.5">
                      <div className="text-slate-400">Remaining</div>
                      <div
                        className={`font-mono font-semibold ${
                          metrics.remainingBudget < 0 ? 'text-rose-400' : 'text-slate-100'
                        }`}
                      >
                        {formatInr(metrics.remainingBudget)}
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <div className="mt-4 flex items-center justify-between border-t border-slate-800/80 pt-3">
                <span className="text-[11px] text-slate-400">
                  {eventClaims.length} claims ({pendingCount} active)
                </span>
                <div className="flex items-center gap-2">
                  {canManageBudgets && (
                    <button
                      onClick={() => {
                        setEditingEvent(ev);
                        setEditBudgetVal(String(ev.allocatedBudget));
                      }}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-slate-300 hover:border-slate-600 hover:text-white"
                    >
                      <Pencil className="h-3 w-3" /> Budget
                    </button>
                  )}
                  <button
                    onClick={() => onDrilldownEvent(ev.eventId)}
                    className="inline-flex items-center gap-1 rounded-md bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-slate-700"
                  >
                    Drilldown <ArrowUpRight className="h-3 w-3" />
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Create Event Modal */}
      {showCreate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <form
            onSubmit={handleCreateEvent}
            className="w-full max-w-md space-y-4 rounded-2xl border border-slate-700 bg-[#0e141f] p-6 shadow-2xl"
          >
            <h3 className="text-base font-semibold text-white">Create Club Event Budget</h3>
            <div className="space-y-3 text-xs">
              <div>
                <label className="mb-1 block text-slate-400">Event Name</label>
                <input
                  required
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="e.g. Robotics Buildathon 2027"
                  className="w-full rounded-lg border border-slate-700 bg-[#070a0f] px-3 py-2 text-sm text-white outline-none focus:border-emerald-500"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-slate-400">Start Date</label>
                  <input
                    type="date"
                    required
                    value={newStart}
                    onChange={(e) => setNewStart(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-[#070a0f] px-3 py-2 text-sm text-white outline-none focus:border-emerald-500"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-slate-400">End Date</label>
                  <input
                    type="date"
                    required
                    value={newEnd}
                    onChange={(e) => setNewEnd(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-[#070a0f] px-3 py-2 text-sm text-white outline-none focus:border-emerald-500"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-slate-400">Allocated Budget (INR)</label>
                  <input
                    type="number"
                    min={500}
                    required
                    value={newBudget}
                    onChange={(e) => setNewBudget(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-[#070a0f] px-3 py-2 font-mono text-sm text-white outline-none focus:border-emerald-500"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-slate-400">Venue</label>
                  <input
                    required
                    value={newVenue}
                    onChange={(e) => setNewVenue(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-[#070a0f] px-3 py-2 text-sm text-white outline-none focus:border-emerald-500"
                  />
                </div>
              </div>
              <div>
                <label className="mb-1 block text-slate-400">Description</label>
                <textarea
                  rows={2}
                  value={newDesc}
                  onChange={(e) => setNewDesc(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-[#070a0f] px-3 py-2 text-sm text-white outline-none focus:border-emerald-500"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                disabled={busy}
                type="submit"
                className="rounded-lg bg-emerald-500 px-4 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
              >
                {busy ? 'Creating…' : 'Create Event'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Edit Budget Modal */}
      {editingEvent && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <form
            onSubmit={handleUpdateBudget}
            className="w-full max-w-md space-y-4 rounded-2xl border border-slate-700 bg-[#0e141f] p-6 shadow-2xl"
          >
            <h3 className="text-base font-semibold text-white">
              Edit Budget — {editingEvent.name}
            </h3>
            <p className="text-xs text-slate-400">
              All budget adjustments are recorded in the hash-chained audit trail.
            </p>
            <div className="space-y-3 text-xs">
              <div>
                <label className="mb-1 block text-slate-400">New Allocated Budget (INR)</label>
                <input
                  type="number"
                  min={100}
                  required
                  value={editBudgetVal}
                  onChange={(e) => setEditBudgetVal(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-[#070a0f] px-3 py-2 font-mono text-sm text-white outline-none focus:border-emerald-500"
                />
              </div>
              <div>
                <label className="mb-1 block text-slate-400">Audit Justification</label>
                <input
                  required
                  minLength={5}
                  value={editReason}
                  onChange={(e) => setEditReason(e.target.value)}
                  placeholder="e.g. Sponsorship grant approved by Dean"
                  className="w-full rounded-lg border border-slate-700 bg-[#070a0f] px-3 py-2 text-sm text-white outline-none focus:border-emerald-500"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingEvent(null)}
                className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                disabled={busy}
                type="submit"
                className="rounded-lg bg-emerald-500 px-4 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
              >
                {busy ? 'Saving…' : 'Commit Budget Change'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
