'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  Bell,
  FileCheck2,
  Landmark,
  LayoutDashboard,
  Lock,
  PlusCircle,
  ShieldCheck,
  Sparkles,
  UserCheck,
  WalletCards,
} from 'lucide-react';
import {
  APP_MODE,
  apiRequest,
  formatDateTime,
  type OverviewResponse,
  type UserPersona,
} from '@/lib/api-client';
import { ApprovalWorkbench } from '@/components/ApprovalWorkbench';
import { AuditLedgerView } from '@/components/AuditLedgerView';
import { BudgetCommandCenter } from '@/components/BudgetCommandCenter';
import { ClaimWizard } from '@/components/ClaimWizard';
import { MemberTracker } from '@/components/MemberTracker';
import { PayoutVaultView } from '@/components/PayoutVaultView';
import { ReportsAthenaStudio } from '@/components/ReportsAthenaStudio';

type TabKey =
  | 'overview'
  | 'submit'
  | 'tracker'
  | 'workbench'
  | 'vault'
  | 'reports'
  | 'audit';

const LOCAL_PERSONAS: UserPersona[] = [
  {
    userId: 'u-member-1',
    name: 'Aarav Mehta',
    email: 'aarav.mehta@campus.edu',
    role: 'Member',
    department: 'Computer Science & Robotics',
    clubId: 'club-acm-01',
  },
  {
    userId: 'u-treasurer-1',
    name: 'Priya Nair',
    email: 'priya.nair@campus.edu',
    role: 'Treasurer',
    department: 'Information Technology',
    clubId: 'club-acm-01',
  },
  {
    userId: 'u-faculty-1',
    name: 'Dr. R. Krishnan',
    email: 'r.krishnan@campus.edu',
    role: 'FacultyApprover',
    department: 'Faculty Advisor',
    clubId: 'club-acm-01',
  },
  {
    userId: 'u-member-2',
    name: 'Sneha Iyer',
    email: 'sneha.iyer@campus.edu',
    role: 'Member',
    department: 'Electronics Engineering',
    clubId: 'club-acm-01',
  },
];

import LiveLedger from '@/components/LiveLedger';
export default function TreasuryApp(){ return process.env.NEXT_PUBLIC_LIVE_LEDGER === '1' ? <LiveLedger/> : <ClubTreasuryPage/> }
function ClubTreasuryPage() {
  const [activeUserId, setActiveUserId] = useState<string>('u-member-1');
  const [activeTab, setActiveTab] = useState<TabKey>('overview');
  const [data, setData] = useState<OverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [toast, setToast] = useState<{ msg: string; type: 'ok' | 'err' } | null>(null);
  const [showNotifs, setShowNotifs] = useState(false);
  const [eventFilter, setEventFilter] = useState<string | null>(null);

  const notify = useCallback((msg: string, type: 'ok' | 'err' = 'ok') => {
    setToast({ msg, type });
    setTimeout(() => {
      setToast((curr) => (curr?.msg === msg ? null : curr));
    }, 5000);
  }, []);

  const fetchOverview = useCallback(async () => {
    try {
      setErrorMsg(null);
      const res = await apiRequest<OverviewResponse>('/overview', {
        userId: activeUserId,
      });
      setData(res);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Unable to reach Club Treasury API server.'
      );
    } finally {
      setLoading(false);
    }
  }, [activeUserId]);

  useEffect(() => {
    setLoading(true);
    void fetchOverview();
  }, [fetchOverview]);

  const actor =
    data?.actor ??
    LOCAL_PERSONAS.find((p) => p.userId === activeUserId) ??
    LOCAL_PERSONAS[0];

  const navItems: { key: TabKey; label: string; icon: React.ReactNode; badge?: number }[] = [
    { key: 'overview', label: 'Budget Center', icon: <LayoutDashboard className="h-4 w-4" /> },
    { key: 'submit', label: 'Submit Claim', icon: <PlusCircle className="h-4 w-4" /> },
    {
      key: 'tracker',
      label: 'Tracker',
      icon: <FileCheck2 className="h-4 w-4" />,
      badge: data?.claims.filter((c) => c.status === 'CLARIFICATION_REQUIRED').length,
    },
    {
      key: 'workbench',
      label: 'Workbench',
      icon: <Sparkles className="h-4 w-4" />,
      badge: data?.claims.filter((c) =>
        actor.role === 'Treasurer'
          ? c.status === 'TREASURER_REVIEW'
          : actor.role === 'FacultyApprover'
            ? c.status === 'FACULTY_APPROVAL'
            : false
      ).length,
    },
    {
      key: 'vault',
      label: 'Bank Vault',
      icon: <WalletCards className="h-4 w-4" />,
      badge:
        actor.role === 'Treasurer'
          ? data?.claims.filter((c) => c.status === 'APPROVED').length
          : undefined,
    },
    { key: 'reports', label: 'Reports & Athena', icon: <Landmark className="h-4 w-4" /> },
    { key: 'audit', label: 'Audit Chain', icon: <ShieldCheck className="h-4 w-4" /> },
  ];

  return (
    <div className="min-h-screen bg-[#070a0f] text-slate-100">
      {/* Top Navigation & Role Bar */}
      <header className="no-print sticky top-0 z-40 border-b border-slate-800/90 bg-[#090d14]/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-emerald-500/40 bg-emerald-950/50 text-emerald-400">
              <Landmark className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-sm font-bold tracking-tight text-white">Club Treasury</span>
                <span className="rounded-full border border-teal-800/80 bg-teal-950/60 px-2 py-0.5 font-mono text-[10px] font-medium text-teal-300">
                  LEDGER ONLY • ZERO PAYMENT MOVEMENT
                </span>
              </div>
              <div className="text-[11px] text-slate-400">
                {data?.club.name ?? 'ACM & Robotics Student Chapter'} •{' '}
                {data?.club.academicTerm ?? 'Fall 2026'}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {/* Dual Mode Indicator */}
            <span className="hidden items-center gap-1 rounded-lg border border-slate-800 bg-[#0d121b] px-2.5 py-1.5 font-mono text-[11px] text-slate-400 sm:inline-flex">
              <Lock className="h-3 w-3 text-emerald-400" />
              MODE: {APP_MODE.toUpperCase()}
            </span>

            {/* Persona Switcher in Local Mode */}
            {APP_MODE === 'local' && (
              <div className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-[#0d121b] px-2.5 py-1">
                <UserCheck className="h-3.5 w-3.5 text-emerald-400" />
                <select
                  aria-label="Switch Persona"
                  value={activeUserId}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setActiveUserId(nextId);
                    const nextPersona = LOCAL_PERSONAS.find((p) => p.userId === nextId);
                    if (nextPersona?.role === 'Treasurer') setActiveTab('workbench');
                    else if (nextPersona?.role === 'FacultyApprover') setActiveTab('workbench');
                    else setActiveTab('overview');
                  }}
                  className="bg-transparent text-xs font-medium text-slate-100 outline-none"
                >
                  {LOCAL_PERSONAS.map((p) => (
                    <option key={p.userId} value={p.userId} className="bg-[#0d121b]">
                      {p.name} ({p.role})
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Notifications Bell */}
            <div className="relative">
              <button
                onClick={() => setShowNotifs((v) => !v)}
                className="relative rounded-lg border border-slate-700 bg-[#0d121b] p-2 text-slate-300 hover:border-slate-500 hover:text-white"
                title="SES & SNS Alerts"
              >
                <Bell className="h-4 w-4" />
                {(data?.notifications.length ?? 0) > 0 && (
                  <span className="absolute -right-1 -top-1 flex h-4 w-4 items-center justify-center rounded-full bg-amber-500 font-mono text-[9px] font-bold text-slate-950">
                    {Math.min(9, data?.notifications.length ?? 0)}
                  </span>
                )}
              </button>

              {showNotifs && (
                <div className="absolute right-0 mt-2 w-80 rounded-xl border border-slate-700 bg-[#0d121b] p-3 shadow-2xl sm:w-96">
                  <div className="flex items-center justify-between border-b border-slate-800 pb-2 text-xs font-semibold text-white">
                    <span>Amazon SES & SNS Outbox</span>
                    <button
                      onClick={() => setShowNotifs(false)}
                      className="text-slate-400 hover:text-white"
                    >
                      Close
                    </button>
                  </div>
                  <div className="mt-2 max-h-80 space-y-2 overflow-y-auto">
                    {(data?.notifications ?? []).map((n) => (
                      <div
                        key={n.id}
                        className="rounded-lg border border-slate-800 bg-[#080c12] p-2.5 text-[11px]"
                      >
                        <div className="flex items-center justify-between font-mono text-[10px]">
                          <span
                            className={
                              n.channel === 'SNS_ALERT' ? 'text-amber-400' : 'text-sky-400'
                            }
                          >
                            {n.channel}
                          </span>
                          <span className="text-slate-500">{formatDateTime(n.createdAt)}</span>
                        </div>
                        <div className="mt-1 font-medium text-slate-100">{n.subject}</div>
                        <p className="mt-0.5 text-slate-400">{n.bodyPreview}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="mx-auto flex max-w-7xl gap-1 overflow-x-auto px-4 pb-2 sm:px-6">
          {navItems.map((item) => {
            const active = activeTab === item.key;
            return (
              <button
                key={item.key}
                onClick={() => setActiveTab(item.key)}
                className={`inline-flex shrink-0 items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                  active
                    ? 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/40'
                    : 'text-slate-400 hover:bg-slate-800/60 hover:text-slate-200'
                }`}
              >
                {item.icon}
                {item.label}
                {item.badge !== undefined && item.badge > 0 && (
                  <span className="rounded-full bg-amber-500/20 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-amber-300">
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </header>

      {/* Toast Notification */}
      {toast && (
        <div
          className={`no-print fixed bottom-5 right-5 z-50 max-w-md rounded-xl border px-4 py-3 text-xs font-medium shadow-2xl ${
            toast.type === 'err'
              ? 'border-rose-700 bg-rose-950/95 text-rose-100'
              : 'border-emerald-700 bg-emerald-950/95 text-emerald-100'
          }`}
        >
          {toast.msg}
        </div>
      )}

      {/* Main Content */}
      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        {loading && !data ? (
          <div className="rounded-xl border border-slate-800 bg-[#0d121b] p-12 text-center text-sm text-slate-400">
            Connecting to Club Treasury API…
          </div>
        ) : errorMsg ? (
          <div className="rounded-xl border border-rose-800 bg-rose-950/30 p-6 text-sm text-rose-200">
            <div className="font-semibold">API Connection Error</div>
            <p className="mt-1 text-xs opacity-90">{errorMsg}</p>
            <button
              onClick={() => void fetchOverview()}
              className="mt-3 rounded-lg bg-rose-500 px-3 py-1.5 text-xs font-semibold text-slate-950"
            >
              Retry
            </button>
          </div>
        ) : data ? (
          <>
            {activeTab === 'overview' && (
              <BudgetCommandCenter
                actor={actor}
                events={data.events}
                claims={data.claims}
                auditIntegrity={data.auditIntegrity}
                onRefresh={fetchOverview}
                onDrilldownEvent={(evId) => {
                  setEventFilter(evId);
                  setActiveTab('tracker');
                }}
                onNotify={notify}
              />
            )}

            {activeTab === 'submit' && (
              <ClaimWizard
                actor={actor}
                events={data.events}
                myPayoutProfile={data.myPayoutProfile}
                onClaimSubmitted={async () => {
                  await fetchOverview();
                  setActiveTab('tracker');
                }}
                onNotify={notify}
              />
            )}

            {activeTab === 'tracker' && (
              <MemberTracker
                actor={actor}
                claims={data.claims}
                eventFilter={eventFilter}
                onClearEventFilter={() => setEventFilter(null)}
                onRefresh={fetchOverview}
                onNotify={notify}
              />
            )}

            {activeTab === 'workbench' && (
              <ApprovalWorkbench
                actor={actor}
                claims={data.claims}
                events={data.events}
                onRefresh={fetchOverview}
                onNotify={notify}
              />
            )}

            {activeTab === 'vault' && (
              <PayoutVaultView
                actor={actor}
                claims={data.claims}
                myPayoutProfile={data.myPayoutProfile}
                onRefresh={fetchOverview}
                onNotify={notify}
              />
            )}

            {activeTab === 'reports' && (
              <ReportsAthenaStudio
                actor={actor}
                events={data.events}
                reports={data.reports}
                onRefresh={fetchOverview}
                onNotify={notify}
              />
            )}

            {activeTab === 'audit' && (
              <AuditLedgerView
                actor={actor}
                entries={data.recentAudits}
                integrity={data.auditIntegrity}
                mode={data.mode}
                onRefresh={fetchOverview}
                onNotify={notify}
              />
            )}
          </>
        ) : null}
      </main>
    </div>
  );
}
