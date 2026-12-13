'use client';

import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  ShieldAlert,
} from 'lucide-react';
import {
  apiRequest,
  formatInr,
  type ClaimRecord,
  type PayoutVaultMasked,
  type RevealedPayoutDetails,
  type UserPersona,
} from '@/lib/api-client';
import { ClaimStatusBadge } from './StatusBadge';

interface Props {
  actor: UserPersona;
  claims: ClaimRecord[];
  myPayoutProfile: PayoutVaultMasked;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, type?: 'ok' | 'err') => void;
}

export function PayoutVaultView({
  actor,
  claims,
  myPayoutProfile,
  onRefresh,
  onNotify,
}: Props) {
  const [holderName, setHolderName] = useState(actor.name);
  const [bankName, setBankName] = useState('HDFC Bank');
  const [accountNumber, setAccountNumber] = useState('');
  const [ifscCode, setIfscCode] = useState('HDFC0001234');
  const [upiId, setUpiId] = useState('');
  const [savingVault, setSavingVault] = useState(false);

  const [revealed, setRevealed] = useState<RevealedPayoutDetails | null>(null);
  const [countdown, setCountdown] = useState(0);

  const [settlingClaim, setSettlingClaim] = useState<ClaimRecord | null>(null);
  const [payoutRef, setPayoutRef] = useState('');
  const [payoutMethod, setPayoutMethod] = useState<'UPI_OFFLINE' | 'BANK_NEFT_OFFLINE' | 'CASH_VOUCHER'>('UPI_OFFLINE');
  const [settledAt, setSettledAt] = useState(new Date().toISOString().slice(0, 10));
  const [settleRemark, setSettleRemark] = useState('Offline settlement completed via club account');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (countdown <= 0) {
      if (revealed) setRevealed(null);
      return;
    }
    const t = setTimeout(() => setCountdown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [countdown, revealed]);

  const approvedUnpaid = claims.filter((c) => c.status === 'APPROVED');
  const reimbursedClaims = claims.filter((c) => c.status === 'REIMBURSED');

  async function handleSaveMyVault(e: React.FormEvent) {
    e.preventDefault();
    setSavingVault(true);
    try {
      await apiRequest('/payout-details/me', {
        method: 'PUT',
        userId: actor.userId,
        body: {
          accountHolderName: holderName,
          bankName,
          accountNumber: accountNumber.trim(),
          ifscCode: ifscCode.trim().toUpperCase(),
          upiId: upiId.trim(),
        },
      });
      onNotify('Bank/UPI details encrypted with AWS KMS envelope encryption & masked in ledger.');
      setAccountNumber('');
      setUpiId('');
      await onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save payout vault', 'err');
    } finally {
      setSavingVault(false);
    }
  }

  async function handleReveal(claim: ClaimRecord) {
    setBusy(true);
    try {
      const data = await apiRequest<RevealedPayoutDetails>('/payout-details/reveal', {
        method: 'POST',
        userId: actor.userId,
        body: {
          targetUserId: claim.submitterId,
          claimId: claim.claimId,
          reason: `Offline payout verification for ${claim.claimId}`,
        },
      });
      setRevealed(data);
      setCountdown(data.expiresInSeconds);
      onNotify(`Unmasked for 30s — PAYOUT_DETAILS_REVEALED logged (${data.auditEntryHash.slice(0, 12)}…).`);
      await onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to reveal payout details', 'err');
    } finally {
      setBusy(false);
    }
  }

  async function handleRecordPayout(e: React.FormEvent) {
    e.preventDefault();
    if (!settlingClaim) return;
    setBusy(true);
    try {
      await apiRequest(`/claims/${settlingClaim.claimId}/payout-record`, {
        method: 'POST',
        userId: actor.userId,
        body: {
          payoutReference: payoutRef.trim(),
          payoutMethod,
          settledAt,
          remark: settleRemark,
        },
      });
      onNotify(`Offline settlement recorded for ${settlingClaim.claimId}.`);
      setSettlingClaim(null);
      setPayoutRef('');
      await onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to record payout', 'err');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Compliance Banner */}
      <div className="flex items-start gap-3 rounded-xl border border-teal-800/70 bg-teal-950/30 p-4 text-xs text-teal-100">
        <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-teal-400" />
        <div>
          <div className="font-semibold uppercase tracking-wider text-teal-300">
            Compliance Invariant: Record Money, Never Move It • Strict PII Isolation
          </div>
          <p className="mt-1 text-teal-100/80">
            Club Treasury integrates ZERO payment or bank-transfer SDKs. Payout details are encrypted in an isolated{' '}
            <code className="font-mono text-teal-200">PAYOUT_VAULT#</code> partition via AWS KMS envelope encryption. Only{' '}
            <strong>Treasurer</strong> can trigger an audited 30-second reveal before executing manual offline UPI/NEFT settlement.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left: Personal KMS-Encrypted Payout Profile */}
        <form
          onSubmit={handleSaveMyVault}
          className="space-y-4 rounded-xl border border-slate-800 bg-[#0d121b] p-5 lg:col-span-5"
        >
          <div className="flex items-center justify-between border-b border-slate-800 pb-3">
            <div>
              <h3 className="text-sm font-semibold text-white">My KMS-Encrypted Payout Vault</h3>
              <p className="text-[11px] text-slate-400">
                Plaintext is never stored in claims or logs.
              </p>
            </div>
            <KeyRound className="h-4 w-4 text-emerald-400" />
          </div>

          <div className="rounded-lg border border-slate-800 bg-[#080c12] p-3 text-xs space-y-1">
            <div className="flex justify-between">
              <span className="text-slate-400">Stored Masked Account</span>
              <span className="font-mono text-emerald-300">{myPayoutProfile.maskedAccount}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">Stored Masked IFSC</span>
              <span className="font-mono text-slate-200">{myPayoutProfile.maskedIfsc}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">Stored Masked UPI</span>
              <span className="font-mono text-slate-200">{myPayoutProfile.maskedUpi}</span>
            </div>
          </div>

          <div className="space-y-3 text-xs">
            <div>
              <label className="mb-1 block text-slate-400">Account Holder Name</label>
              <input
                required
                value={holderName}
                onChange={(e) => setHolderName(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-[#070a0f] px-3 py-2 text-white outline-none focus:border-emerald-500"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-slate-400">Bank Name</label>
                <input
                  required
                  value={bankName}
                  onChange={(e) => setBankName(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-[#070a0f] px-3 py-2 text-white outline-none focus:border-emerald-500"
                />
              </div>
              <div>
                <label className="mb-1 block text-slate-400">IFSC Code</label>
                <input
                  required
                  value={ifscCode}
                  onChange={(e) => setIfscCode(e.target.value)}
                  placeholder="HDFC0001234"
                  className="w-full rounded-lg border border-slate-700 bg-[#070a0f] px-3 py-2 font-mono text-white outline-none focus:border-emerald-500"
                />
              </div>
            </div>
            <div>
              <label className="mb-1 block text-slate-400">Bank Account Number (9-18 digits)</label>
              <input
                required
                value={accountNumber}
                onChange={(e) => setAccountNumber(e.target.value)}
                placeholder="50100492814821"
                className="w-full rounded-lg border border-slate-700 bg-[#070a0f] px-3 py-2 font-mono text-white outline-none focus:border-emerald-500"
              />
            </div>
            <div>
              <label className="mb-1 block text-slate-400">UPI ID</label>
              <input
                required
                value={upiId}
                onChange={(e) => setUpiId(e.target.value)}
                placeholder="name@okhdfcbank"
                className="w-full rounded-lg border border-slate-700 bg-[#070a0f] px-3 py-2 font-mono text-white outline-none focus:border-emerald-500"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={savingVault}
            className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
          >
            <Lock className="h-3.5 w-3.5" />
            {savingVault ? 'Encrypting with KMS…' : 'Encrypt & Save to KMS Vault'}
          </button>
        </form>

        {/* Right: Treasurer Payout Recording & 30s Reveal */}
        <div className="space-y-4 lg:col-span-7">
          {revealed && (
            <div className="rounded-xl border border-amber-600/80 bg-amber-950/30 p-4 text-xs">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 font-semibold text-amber-300">
                  <Eye className="h-4 w-4" /> Ephemeral KMS Unmask Active ({revealed.claimId})
                </span>
                <div className="flex items-center gap-2">
                  <span className="rounded bg-amber-500 px-2 py-0.5 font-mono text-[11px] font-bold text-slate-950">
                    Auto-mask in {countdown}s
                  </span>
                  <button
                    onClick={() => {
                      setRevealed(null);
                      setCountdown(0);
                    }}
                    className="rounded border border-amber-700 px-2 py-0.5 text-amber-200 hover:bg-amber-900/50"
                  >
                    <EyeOff className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
              <div className="mt-3 grid grid-cols-2 gap-3 rounded-lg border border-amber-800/50 bg-[#070a0f] p-3 font-mono">
                <div>
                  <div className="text-[10px] text-slate-500">ACCOUNT HOLDER</div>
                  <div className="text-slate-100">{revealed.accountHolderName}</div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-500">BANK / IFSC</div>
                  <div className="text-slate-100">
                    {revealed.bankName} • {revealed.ifscCode}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-500">ACCOUNT NUMBER</div>
                  <div className="text-emerald-300">{revealed.accountNumber}</div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-500">UPI ID</div>
                  <div className="text-emerald-300">{revealed.upiId}</div>
                </div>
              </div>
              <div className="mt-2 font-mono text-[10px] text-amber-300/80">
                Audited Hash: {revealed.auditEntryHash}
              </div>
            </div>
          )}

          <div className="rounded-xl border border-slate-800 bg-[#0d121b] p-5">
            <h3 className="text-sm font-semibold text-white">
              Approved Claims Awaiting Offline Settlement ({approvedUnpaid.length})
            </h3>
            <p className="mt-0.5 text-xs text-slate-400">
              {actor.role === 'Treasurer'
                ? 'Reveal masked payout details (audited) to pay offline, then record the UTR/reference ID.'
                : 'Only the Treasurer role can unmask payout details or record offline reimbursements.'}
            </p>

            <div className="mt-4 space-y-3">
              {approvedUnpaid.length === 0 && (
                <div className="rounded-lg border border-slate-800 bg-[#080c12] p-4 text-center text-xs text-slate-500">
                  All approved claims have been settled and recorded.
                </div>
              )}
              {approvedUnpaid.map((c) => (
                <div
                  key={c.claimId}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-800 bg-[#080c12] p-3.5"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs text-slate-400">{c.claimId}</span>
                      <ClaimStatusBadge status={c.status} />
                    </div>
                    <div className="mt-1 text-xs font-medium text-white">
                      {c.title} — <span className="text-slate-300">{c.submitterName}</span>
                    </div>
                    <div className="mt-0.5 font-mono text-[11px] text-slate-400">
                      Masked Payout: {c.payoutMaskedPreview ?? '•••• ----'}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="mr-2 font-mono text-sm font-semibold text-emerald-300">
                      {formatInr(c.amount)}
                    </span>
                    {actor.role === 'Treasurer' && (
                      <>
                        <button
                          disabled={busy}
                          onClick={() => void handleReveal(c)}
                          className="inline-flex items-center gap-1 rounded-lg border border-amber-700/70 bg-amber-950/50 px-2.5 py-1.5 text-xs font-medium text-amber-200 hover:bg-amber-900/60"
                        >
                          <Eye className="h-3.5 w-3.5" /> Reveal 30s
                        </button>
                        <button
                          onClick={() => setSettlingClaim(c)}
                          className="inline-flex items-center gap-1 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" /> Record Payout
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>

            {reimbursedClaims.length > 0 && (
              <div className="mt-6 border-t border-slate-800 pt-4">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Settled Ledger History ({reimbursedClaims.length})
                </h4>
                <div className="mt-2 space-y-2">
                  {reimbursedClaims.map((c) => (
                    <div
                      key={c.claimId}
                      className="flex items-center justify-between rounded-lg border border-slate-800/70 bg-[#080c12] px-3 py-2 text-xs"
                    >
                      <div>
                        <span className="font-mono text-slate-400">{c.claimId}</span>{' '}
                        <span className="text-slate-200">{c.submitterName}</span>
                        <span className="ml-2 text-slate-500">({c.eventName})</span>
                      </div>
                      <div className="text-right font-mono">
                        <span className="text-teal-300">{c.payoutReference}</span>{' '}
                        <span className="ml-2 text-white">{formatInr(c.amount)}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Record Offline Reimbursement Modal */}
      {settlingClaim && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <form
            onSubmit={handleRecordPayout}
            className="w-full max-w-md space-y-4 rounded-2xl border border-slate-700 bg-[#0e141f] p-6 shadow-2xl"
          >
            <h3 className="text-base font-semibold text-white">
              Record Offline Reimbursement — {settlingClaim.claimId}
            </h3>
            <p className="text-xs text-slate-400">
              Confirm manual transfer of <strong className="text-white">{formatInr(settlingClaim.amount)}</strong> to{' '}
              <strong className="text-white">{settlingClaim.submitterName}</strong>.
            </p>
            <div className="space-y-3 text-xs">
              <div>
                <label className="mb-1 block text-slate-400">Offline Method</label>
                <select
                  value={payoutMethod}
                  onChange={(e) =>
                    setPayoutMethod(e.target.value as 'UPI_OFFLINE' | 'BANK_NEFT_OFFLINE' | 'CASH_VOUCHER')
                  }
                  className="w-full rounded-lg border border-slate-700 bg-[#070a0f] px-3 py-2 text-white"
                >
                  <option value="UPI_OFFLINE">UPI Offline Transfer</option>
                  <option value="BANK_NEFT_OFFLINE">Bank NEFT / IMPS Offline</option>
                  <option value="CASH_VOUCHER">Signed Cash Voucher</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-slate-400">External UTR / Reference ID (auto-masked)</label>
                <input
                  required
                  minLength={4}
                  value={payoutRef}
                  onChange={(e) => setPayoutRef(e.target.value)}
                  placeholder="UTR6349018824"
                  className="w-full rounded-lg border border-slate-700 bg-[#070a0f] px-3 py-2 font-mono text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-slate-400">Settlement Date</label>
                <input
                  type="date"
                  required
                  value={settledAt}
                  onChange={(e) => setSettledAt(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-[#070a0f] px-3 py-2 text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-slate-400">Remark</label>
                <input
                  value={settleRemark}
                  onChange={(e) => setSettleRemark(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-[#070a0f] px-3 py-2 text-white"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setSettlingClaim(null)}
                className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-300"
              >
                Cancel
              </button>
              <button
                disabled={busy}
                type="submit"
                className="rounded-lg bg-emerald-500 px-4 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
              >
                {busy ? 'Recording…' : 'Mark Reimbursed (Ledger Only)'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
