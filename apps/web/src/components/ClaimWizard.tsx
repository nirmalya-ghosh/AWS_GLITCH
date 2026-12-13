'use client';

import { useState } from 'react';
import {
  AlertOctagon,
  CheckCircle2,
  FileText,
  Lock,
  Sparkles,
  UploadCloud,
} from 'lucide-react';
import { ExpenseCategorySchema, type ExpenseCategory } from '@club-treasury/shared/schemas';
import {
  apiRequest,
  computeFileSha256,
  formatInr,
  type AiReceiptExtraction,
  type EventWithMetrics,
  type PayoutVaultMasked,
  type UserPersona,
} from '@/lib/api-client';
import { AnomalyBadge } from './StatusBadge';

interface Props {
  actor: UserPersona;
  events: EventWithMetrics[];
  myPayoutProfile: PayoutVaultMasked;
  onClaimSubmitted: () => Promise<void>;
  onNotify: (msg: string, type?: 'ok' | 'err') => void;
}

const CATEGORIES = ExpenseCategorySchema.options;

export function ClaimWizard({
  actor,
  events,
  myPayoutProfile,
  onClaimSubmitted,
  onNotify,
}: Props) {
  const [eventId, setEventId] = useState(events[0]?.eventId ?? '');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState<ExpenseCategory>('Food & Refreshments');
  const [amount, setAmount] = useState('');
  const [expenseDate, setExpenseDate] = useState(events[0]?.startDate ?? '2026-12-10');
  const [vendorName, setVendorName] = useState('');
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [allowOverBudget, setAllowOverBudget] = useState(false);

  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [duplicateBlocked, setDuplicateBlocked] = useState<string | null>(null);
  const [uploadedReceipt, setUploadedReceipt] = useState<{
    receiptKey: string;
    fileName: string;
    mimeType: 'image/jpeg' | 'image/png' | 'application/pdf';
    sizeBytes: number;
    sha256: string;
    previewDataUrl?: string;
  } | null>(null);
  const [aiAudit, setAiAudit] = useState<AiReceiptExtraction | null>(null);

  const selectedEvent = events.find((e) => e.eventId === eventId) ?? events[0];
  const numericAmount = Number(amount) || 0;
  const remaining = selectedEvent?.metrics.remainingBudget ?? 0;
  const isOverBudget = numericAmount > remaining;

  async function processFileUpload(file: File) {
    setDuplicateBlocked(null);
    setAiAudit(null);

    const allowedTypes = ['image/jpeg', 'image/png', 'application/pdf'] as const;
    const mimeType = allowedTypes.includes(file.type as (typeof allowedTypes)[number])
      ? (file.type as 'image/jpeg' | 'image/png' | 'application/pdf')
      : 'image/png';

    if (file.size > 10 * 1024 * 1024) {
      onNotify('Receipt file exceeds 10MB limit.', 'err');
      return;
    }

    setUploading(true);
    try {
      const sha256 = await computeFileSha256(file);
      const presign = await apiRequest<{
        receiptKey: string;
        uploadUrl: string;
        expiresInSeconds: number;
      }>('/receipts/presign', {
        method: 'POST',
        userId: actor.userId,
        body: {
          fileName: file.name,
          mimeType,
          sizeBytes: file.size,
          sha256,
        },
      });

      const putRes = await fetch(presign.uploadUrl, {
        method: 'PUT',
        headers: { 'Content-Type': mimeType },
        body: file,
      });
      if (!putRes.ok) {
        throw new Error('Failed to upload receipt bytes to S3 presigned URL');
      }

      const previewDataUrl =
        mimeType !== 'application/pdf' ? URL.createObjectURL(file) : undefined;

      setUploadedReceipt({
        receiptKey: presign.receiptKey,
        fileName: file.name,
        mimeType,
        sizeBytes: file.size,
        sha256,
        previewDataUrl,
      });

      // Invoke Bedrock AI Receipt Autofill Preview
      const extraction = await apiRequest<AiReceiptExtraction>('/receipts/analyze-preview', {
        method: 'POST',
        userId: actor.userId,
        body: {
          receiptKey: presign.receiptKey,
          fileName: file.name,
          mimeType,
          eventId: selectedEvent?.eventId,
          claimedAmount: numericAmount > 0 ? numericAmount : undefined,
        },
      });

      setAiAudit(extraction);
      setVendorName(extraction.vendorName);
      setInvoiceNumber(extraction.invoiceNumber);
      setCategory(extraction.category);
      setExpenseDate(extraction.invoiceDate);
      if (!amount) {
        setAmount(String(extraction.totalAmount));
      }
      if (!title) {
        setTitle(`${extraction.vendorName} — ${extraction.category}`);
      }
      onNotify('Receipt uploaded via S3 Presigned URL & autofilled by Amazon Bedrock!');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Upload failed';
      if (msg.toLowerCase().includes('duplicate')) {
        setDuplicateBlocked(msg);
      }
      onNotify(msg, 'err');
    } finally {
      setUploading(false);
    }
  }

  async function handleGenerateDemoReceipt(variant: 'clean' | 'mismatch') {
    const total = variant === 'mismatch' ? 1280 : 1920;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="520" height="360">
      <rect width="520" height="360" fill="#ffffff" />
      <text x="28" y="48" font-family="sans-serif" font-size="20" font-weight="bold">Domino's Pizza Campus Plaza</text>
      <text x="28" y="80" font-family="monospace" font-size="13">TAX INVOICE • ${Date.now()}</text>
      <text x="28" y="130" font-family="monospace" font-size="14">4x Large Hackathon Pizzas     INR ${(total * 0.85).toFixed(2)}</text>
      <text x="28" y="160" font-family="monospace" font-size="14">GST (18% Included)            INR ${(total * 0.15).toFixed(2)}</text>
      <text x="28" y="210" font-family="monospace" font-size="18" font-weight="bold">TOTAL: INR ${total}.00</text>
    </svg>`;
    const blob = new Blob([svg], { type: 'image/png' });
    const fileName =
      variant === 'mismatch'
        ? `dominos-mismatch-${Date.now()}.png`
        : `dominos-pizza-${Date.now()}.png`;
    if (variant === 'mismatch') {
      setAmount('1680');
    }
    const file = new File([blob], fileName, { type: 'image/png' });
    await processFileUpload(file);
  }

  async function handleSubmitClaim(e: React.FormEvent) {
    e.preventDefault();
    if (!uploadedReceipt || !selectedEvent) {
      onNotify('Please upload a receipt bill first.', 'err');
      return;
    }

    setSubmitting(true);
    try {
      await apiRequest('/claims', {
        method: 'POST',
        userId: actor.userId,
        body: {
          eventId: selectedEvent.eventId,
          title,
          description,
          category,
          amount: numericAmount,
          expenseDate,
          vendorName,
          invoiceNumber: invoiceNumber || 'N/A',
          receiptKey: uploadedReceipt.receiptKey,
          receiptFileName: uploadedReceipt.fileName,
          receiptMimeType: uploadedReceipt.mimeType,
          receiptSizeBytes: uploadedReceipt.sizeBytes,
          receiptSha256: uploadedReceipt.sha256,
          allowOverBudgetEscalation: allowOverBudget,
          aiExtractionOverride: aiAudit ?? undefined,
        },
      });
      onNotify('Claim submitted! Step Functions HITL approval workflow initiated.');
      setTitle('');
      setDescription('');
      setAmount('');
      setVendorName('');
      setInvoiceNumber('');
      setUploadedReceipt(null);
      setAiAudit(null);
      setAllowOverBudget(false);
      await onClaimSubmitted();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Claim submission failed', 'err');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
      {/* Left Column: Upload + AI Autofill Preview */}
      <div className="space-y-4 lg:col-span-5">
        <div className="rounded-xl border border-slate-800 bg-[#0d121b] p-5">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-white">1. Upload Receipt (S3 Presigned PUT)</h2>
            <span className="font-mono text-[10px] text-slate-400">PDF/JPG/PNG ≤ 10MB</span>
          </div>

          <label className="mt-3 flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-700 bg-[#080c12] px-4 py-8 text-center transition hover:border-emerald-500/70">
            <UploadCloud className="h-8 w-8 text-emerald-400" />
            <span className="mt-2 text-xs font-medium text-slate-200">
              {uploading ? 'Computing SHA-256 & uploading to private S3…' : 'Drop receipt image/PDF or click to browse'}
            </span>
            <span className="mt-1 text-[11px] text-slate-500">
              SHA-256 fingerprint verified automatically to prevent duplicate claims
            </span>
            <input
              type="file"
              accept="image/png,image/jpeg,application/pdf"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void processFileUpload(file);
              }}
            />
          </label>

          {/* Demo Quick Generators */}
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              disabled={uploading}
              onClick={() => void handleGenerateDemoReceipt('clean')}
              className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-[11px] text-slate-200 hover:border-emerald-600 hover:text-emerald-300"
            >
              + Sample Domino&apos;s Receipt (Clean)
            </button>
            <button
              type="button"
              disabled={uploading}
              onClick={() => void handleGenerateDemoReceipt('mismatch')}
              className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-[11px] text-amber-300 hover:border-amber-600"
            >
              + Sample Receipt (Amount Mismatch)
            </button>
          </div>

          {duplicateBlocked && (
            <div className="mt-3 flex items-start gap-2.5 rounded-xl border border-rose-700/80 bg-rose-950/60 p-3 text-xs text-rose-200">
              <AlertOctagon className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
              <div>
                <div className="font-semibold">Duplicate Bill Blocked</div>
                <p className="mt-0.5 opacity-90">{duplicateBlocked}</p>
              </div>
            </div>
          )}

          {uploadedReceipt && (
            <div className="mt-4 rounded-xl border border-emerald-900/60 bg-[#091213] p-3 text-xs">
              <div className="flex items-center justify-between text-emerald-300">
                <span className="inline-flex items-center gap-1.5 font-medium">
                  <CheckCircle2 className="h-4 w-4" /> {uploadedReceipt.fileName}
                </span>
                <span className="font-mono text-[10px]">
                  {(uploadedReceipt.sizeBytes / 1024).toFixed(1)} KB
                </span>
              </div>
              <div className="mt-1.5 break-all font-mono text-[10px] text-slate-400">
                SHA-256: {uploadedReceipt.sha256}
              </div>
              {uploadedReceipt.previewDataUrl && (
                <img
                  src={uploadedReceipt.previewDataUrl}
                  alt="Receipt preview"
                  className="mt-3 max-h-48 w-full rounded-lg border border-slate-800 object-contain bg-white"
                />
              )}
            </div>
          )}
        </div>

        {/* Bedrock AI Extraction Card */}
        {aiAudit && (
          <div className="rounded-xl border border-sky-900/60 bg-[#0c131d] p-5">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-sky-300">
                <Sparkles className="h-4 w-4" /> Amazon Bedrock AI Extraction
              </span>
              <span className="rounded bg-sky-950 px-2 py-0.5 font-mono text-[10px] text-sky-300">
                {(aiAudit.confidenceScore * 100).toFixed(0)}% conf
              </span>
            </div>
            <p className="mt-2 text-xs text-slate-300">{aiAudit.summaryNote}</p>
            <div className="mt-3 space-y-1.5 rounded-lg border border-slate-800 bg-[#070a0f] p-3 text-xs">
              {aiAudit.lineItems.map((li, i) => (
                <div key={i} className="flex justify-between text-slate-300">
                  <span>
                    {li.quantity}× {li.description}
                  </span>
                  <span className="font-mono">{formatInr(li.totalPrice)}</span>
                </div>
              ))}
              <div className="flex justify-between border-t border-slate-800 pt-1.5 text-slate-400">
                <span>Tax / GST</span>
                <span className="font-mono">{formatInr(aiAudit.taxAmount)}</span>
              </div>
              <div className="flex justify-between font-semibold text-white">
                <span>Extracted Total</span>
                <span className="font-mono">{formatInr(aiAudit.totalAmount)}</span>
              </div>
            </div>
            {aiAudit.anomalies.length > 0 && (
              <div className="mt-3 space-y-2">
                {aiAudit.anomalies.map((a, idx) => (
                  <AnomalyBadge key={idx} anomaly={a} />
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Right Column: Claim Details Form */}
      <form
        onSubmit={handleSubmitClaim}
        className="space-y-4 rounded-xl border border-slate-800 bg-[#0d121b] p-6 lg:col-span-7"
      >
        <div className="flex items-center justify-between border-b border-slate-800 pb-3">
          <div>
            <h2 className="text-base font-semibold text-white">2. Reimbursement Claim Details</h2>
            <p className="text-xs text-slate-400">
              Funds are reserved atomically upon submission; payouts happen offline after approval.
            </p>
          </div>
          <span className="inline-flex items-center gap-1 rounded-full border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] text-slate-300">
            <Lock className="h-3 w-3 text-emerald-400" />
            Payout: {myPayoutProfile.maskedAccount}
          </span>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label className="mb-1 block text-xs text-slate-400">Campus Event</label>
            <select
              value={eventId}
              onChange={(e) => setEventId(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-[#070a0f] px-3 py-2 text-sm text-white outline-none focus:border-emerald-500"
            >
              {events.map((ev) => (
                <option key={ev.eventId} value={ev.eventId}>
                  {ev.name} — Remaining: {formatInr(ev.metrics.remainingBudget)}
                </option>
              ))}
            </select>
          </div>

          <div className="sm:col-span-2">
            <label className="mb-1 block text-xs text-slate-400">Claim Title</label>
            <input
              required
              minLength={3}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Volunteer Lunch & Snacks"
              className="w-full rounded-lg border border-slate-700 bg-[#070a0f] px-3 py-2 text-sm text-white outline-none focus:border-emerald-500"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs text-slate-400">Amount (INR)</label>
            <input
              type="number"
              required
              min={1}
              step="0.01"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="1550"
              className="w-full rounded-lg border border-slate-700 bg-[#070a0f] px-3 py-2 font-mono text-sm text-white outline-none focus:border-emerald-500"
            />
            <div className="mt-1 text-[11px] text-slate-400">
              {numericAmount > 2000
                ? 'Tier-2 (>₹2,000): Treasurer + Faculty Sign-Off'
                : 'Tier-1 (≤₹2,000): Treasurer Fast-Track'}
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs text-slate-400">Category</label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as ExpenseCategory)}
              className="w-full rounded-lg border border-slate-700 bg-[#070a0f] px-3 py-2 text-sm text-white outline-none focus:border-emerald-500"
            >
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs text-slate-400">Vendor Name</label>
            <input
              required
              value={vendorName}
              onChange={(e) => setVendorName(e.target.value)}
              placeholder="Vendor on tax invoice"
              className="w-full rounded-lg border border-slate-700 bg-[#070a0f] px-3 py-2 text-sm text-white outline-none focus:border-emerald-500"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs text-slate-400">Expense Date</label>
            <input
              type="date"
              required
              value={expenseDate}
              onChange={(e) => setExpenseDate(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-[#070a0f] px-3 py-2 text-sm text-white outline-none focus:border-emerald-500"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs text-slate-400">Invoice / Bill Number</label>
            <input
              value={invoiceNumber}
              onChange={(e) => setInvoiceNumber(e.target.value)}
              placeholder="INV-2026-001"
              className="w-full rounded-lg border border-slate-700 bg-[#070a0f] px-3 py-2 font-mono text-sm text-white outline-none focus:border-emerald-500"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs text-slate-400">Notes / Justification</label>
            <input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Optional context for reviewers"
              className="w-full rounded-lg border border-slate-700 bg-[#070a0f] px-3 py-2 text-sm text-white outline-none focus:border-emerald-500"
            />
          </div>
        </div>

        {isOverBudget && selectedEvent && (
          <div className="rounded-xl border border-amber-700/70 bg-amber-950/40 p-3.5 text-xs text-amber-200">
            <div className="font-semibold">
              Exceeds Remaining Budget ({formatInr(Math.max(0, remaining))} left)
            </div>
            <p className="mt-1 opacity-90">
              Standard claims cannot exceed remaining event budget. Check below to flag for Faculty Budget Override.
            </p>
            <label className="mt-2 inline-flex cursor-pointer items-center gap-2 font-medium text-amber-100">
              <input
                type="checkbox"
                checked={allowOverBudget}
                onChange={(e) => setAllowOverBudget(e.target.checked)}
                className="rounded border-amber-600 bg-slate-900"
              />
              Flag for Faculty Budget Override Escalation
            </label>
          </div>
        )}

        <div className="flex items-center justify-between border-t border-slate-800 pt-4">
          <div className="inline-flex items-center gap-2 text-xs text-slate-400">
            <FileText className="h-4 w-4 text-slate-500" />
            {uploadedReceipt ? 'Receipt attached & hashed' : 'Upload receipt to enable submission'}
          </div>
          <button
            type="submit"
            disabled={submitting || !uploadedReceipt || (isOverBudget && !allowOverBudget)}
            className="rounded-lg bg-emerald-500 px-5 py-2.5 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {submitting ? 'Starting Workflow…' : 'Submit Reimbursement Claim'}
          </button>
        </div>
      </form>
    </div>
  );
}
