import { createHash } from 'node:crypto';
import {
  GENESIS_HASH,
  createAuditEntry,
  createLocalKmsAdapter,
  encryptPayoutEnvelope,
  type AuditEntry,
  type ClaimRecord,
  type ClubConfig,
  type EventBudget,
  type NotificationEvent,
  type PayoutVaultEncryptedRecord,
  type SpendReport,
} from '@club-treasury/shared';

export interface LocalDbSnapshot {
  clubConfig: ClubConfig;
  events: Record<string, EventBudget>;
  claims: Record<string, ClaimRecord>;
  receiptHashes: Record<string, { claimId: string; uploadedBy: string; uploadedAt: string }>;
  payoutVaults: Record<string, PayoutVaultEncryptedRecord>;
  audits: AuditEntry[];
  reports: Record<string, SpendReport>;
  notifications: NotificationEvent[];
}

export function buildSampleReceiptSvg(params: {
  vendor: string;
  invoiceNumber: string;
  date: string;
  items: { desc: string; qty: number; price: number }[];
  tax: number;
  total: number;
}): Buffer {
  const rows = params.items
    .map(
      (it, idx) =>
        `<text x="36" y="${210 + idx * 28}" fill="#1e293b" font-family="monospace" font-size="14">${it.qty}x ${it.desc.slice(0, 32).padEnd(32, ' ')} INR ${it.price.toFixed(2)}</text>`
    )
    .join('\n');

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="520" height="440" viewBox="0 0 520 440">
  <rect width="520" height="440" fill="#f8fafc" rx="10" />
  <rect x="16" y="16" width="488" height="408" fill="#ffffff" stroke="#cbd5e1" stroke-width="2" rx="8" />
  <text x="36" y="56" fill="#0f172a" font-family="sans-serif" font-size="22" font-weight="bold">${params.vendor}</text>
  <text x="36" y="82" fill="#475569" font-family="monospace" font-size="13">TAX INVOICE • ${params.invoiceNumber}</text>
  <text x="36" y="104" fill="#475569" font-family="monospace" font-size="13">DATE: ${params.date}   GSTIN: 27AABCU9603R1ZM</text>
  <line x1="36" y1="124" x2="484" y2="124" stroke="#cbd5e1" stroke-dasharray="4 4" />
  <text x="36" y="156" fill="#0f172a" font-family="sans-serif" font-size="14" font-weight="bold">LINE ITEMS</text>
  <line x1="36" y1="170" x2="484" y2="170" stroke="#e2e8f0" />
  ${rows}
  <line x1="36" y1="310" x2="484" y2="310" stroke="#cbd5e1" stroke-dasharray="4 4" />
  <text x="36" y="340" fill="#475569" font-family="monospace" font-size="14">GST (18% Included):               INR ${params.tax.toFixed(2)}</text>
  <text x="36" y="372" fill="#0f172a" font-family="monospace" font-size="18" font-weight="bold">TOTAL:                            INR ${params.total.toFixed(2)}</text>
  <text x="36" y="404" fill="#16a34a" font-family="monospace" font-size="12">PAID BY CLUB MEMBER • VERIFIED DIGITAL RECEIPT</text>
</svg>`;
  return Buffer.from(svg, 'utf8');
}

export async function buildSeedSnapshot(): Promise<{
  snapshot: LocalDbSnapshot;
  receiptBlobs: Record<string, { bytes: Buffer; mimeType: string }>;
}> {
  const clubId = 'club-acm-01';
  const kms = createLocalKmsAdapter();

  const events: Record<string, EventBudget> = {
    'evt-hackcampus': {
      clubId,
      eventId: 'evt-hackcampus',
      name: 'HackCampus 2026',
      description: '24-hour flagship inter-college AI & Cloud hackathon with 240 builders.',
      venue: 'Main Auditorium & Innovation Lab',
      startDate: '2026-12-08',
      endDate: '2026-12-10',
      allocatedBudget: 32000,
      pendingAmount: 10020,
      approvedAmount: 15800,
      reimbursedAmount: 1450,
      status: 'ACTIVE',
      lastBurnAlertPct: 75,
      version: 6,
      createdBy: 'u-treasurer-1',
      createdAt: '2026-11-20T09:00:00.000Z',
      updatedAt: '2026-12-11T11:30:00.000Z',
    },
    'evt-aiworkshop': {
      clubId,
      eventId: 'evt-aiworkshop',
      name: 'GenAI & Cloud Bootcamp',
      description: 'Hands-on Bedrock & Serverless hands-on workshop for 90 students.',
      venue: 'CS Seminar Hall 2',
      startDate: '2026-12-04',
      endDate: '2026-12-05',
      allocatedBudget: 18000,
      pendingAmount: 4250,
      approvedAmount: 1850,
      reimbursedAmount: 0,
      status: 'ACTIVE',
      lastBurnAlertPct: 0,
      version: 3,
      createdBy: 'u-treasurer-1',
      createdAt: '2026-11-25T10:00:00.000Z',
      updatedAt: '2026-12-09T14:20:00.000Z',
    },
    'evt-techfest': {
      clubId,
      eventId: 'evt-techfest',
      name: 'Annual TechSymposium',
      description: 'Keynote speaker summit, hardware showcase, and alumni networking.',
      venue: 'Convention Center',
      startDate: '2026-12-18',
      endDate: '2026-12-19',
      allocatedBudget: 50000,
      pendingAmount: 0,
      approvedAmount: 0,
      reimbursedAmount: 0,
      status: 'ACTIVE',
      lastBurnAlertPct: 0,
      version: 1,
      createdBy: 'u-treasurer-1',
      createdAt: '2026-12-01T08:30:00.000Z',
      updatedAt: '2026-12-01T08:30:00.000Z',
    },
  };

  const aaravVault = await encryptPayoutEnvelope(
    'u-member-1',
    {
      accountHolderName: 'Aarav Mehta',
      bankName: 'HDFC Bank',
      accountNumber: '50100492814821',
      ifscCode: 'HDFC0001234',
      upiId: 'aarav.mehta@okhdfcbank',
    },
    kms,
    '2026-12-01T09:00:00.000Z'
  );

  const snehaVault = await encryptPayoutEnvelope(
    'u-member-2',
    {
      accountHolderName: 'Sneha Iyer',
      bankName: 'ICICI Bank',
      accountNumber: '00420155993317',
      ifscCode: 'ICIC0000042',
      upiId: 'sneha.iyer@okicici',
    },
    kms,
    '2026-12-02T10:00:00.000Z'
  );

  const receiptBlobs: Record<string, { bytes: Buffer; mimeType: string }> = {};
  const receiptHashes: Record<string, { claimId: string; uploadedBy: string; uploadedAt: string }> = {};

  function registerReceipt(
    claimId: string,
    key: string,
    uploadedBy: string,
    uploadedAt: string,
    svgParams: Parameters<typeof buildSampleReceiptSvg>[0]
  ): string {
    const buf = buildSampleReceiptSvg(svgParams);
    const sha256 = createHash('sha256').update(buf).digest('hex');
    receiptBlobs[key] = { bytes: buf, mimeType: 'image/png' };
    receiptHashes[sha256] = { claimId, uploadedBy, uploadedAt };
    return sha256;
  }

  const sha1 = registerReceipt(
    'clm-1001',
    'receipts/club-acm-01/clm-1001-banners.png',
    'u-member-1',
    '2026-12-08T10:00:00.000Z',
    {
      vendor: 'PrintCraft Digital Solutions',
      invoiceNumber: 'INV-2026-4410',
      date: '2026-12-08',
      items: [
        { desc: 'Main Stage Backdrop Vinyl 12x8', qty: 1, price: 950 },
        { desc: 'Direction Standees & Posters', qty: 4, price: 500 },
      ],
      tax: 221.19,
      total: 1450,
    }
  );

  const sha2 = registerReceipt(
    'clm-1002',
    'receipts/club-acm-01/clm-1002-refreshments.png',
    'u-member-1',
    '2026-12-05T17:15:00.000Z',
    {
      vendor: 'Campus Feast Catering Co.',
      invoiceNumber: 'INV-2026-8812',
      date: '2026-12-05',
      items: [
        { desc: 'Workshop Tea & Sandwich Boxes', qty: 50, price: 1500 },
        { desc: 'Bottled Water Crates', qty: 5, price: 350 },
      ],
      tax: 282.2,
      total: 1850,
    }
  );

  const sha3 = registerReceipt(
    'clm-1003',
    'receipts/club-acm-01/clm-1003-iot-kits.png',
    'u-member-2',
    '2026-12-09T11:20:00.000Z',
    {
      vendor: 'Robu.in Robotics Components',
      invoiceNumber: 'RB-2026-11904',
      date: '2026-12-09',
      items: [
        { desc: 'ESP32-S3 DevKits (Hackathon Track)', qty: 12, price: 6200 },
        { desc: 'Ultrasonic & IMU Sensor Packs', qty: 10, price: 2200 },
      ],
      tax: 1281.36,
      total: 8400,
    }
  );

  const sha4 = registerReceipt(
    'clm-1004',
    'receipts/club-acm-01/clm-1004-lanyards.png',
    'u-member-1',
    '2026-12-10T09:10:00.000Z',
    {
      vendor: 'PrintCraft Digital Solutions',
      invoiceNumber: 'INV-2026-4498',
      date: '2026-12-10',
      items: [
        { desc: 'Printed Participant ID Lanyards', qty: 150, price: 1450 },
      ],
      tax: 221.19,
      total: 1450,
    }
  );

  const sha5 = registerReceipt(
    'clm-1005',
    'receipts/club-acm-01/clm-1005-sound.png',
    'u-member-1',
    '2026-12-05T19:00:00.000Z',
    {
      vendor: 'Apex Event Sound & Stage',
      invoiceNumber: 'APX-774',
      date: '2026-12-05',
      items: [
        { desc: 'PA Speaker Pair + Wireless Mics', qty: 1, price: 4250 },
      ],
      tax: 648.3,
      total: 4250,
    }
  );

  const sha6 = registerReceipt(
    'clm-1006',
    'receipts/club-acm-01/clm-1006-prizes.png',
    'u-member-2',
    '2026-12-10T16:40:00.000Z',
    {
      vendor: 'Crest Trophies & Mementos',
      invoiceNumber: 'CTM-2026-309',
      date: '2026-12-10',
      items: [
        { desc: 'Winner & Runner-up Acrylic Trophies', qty: 6, price: 7800 },
        { desc: 'Judge Plaques & Gift Hampers', qty: 5, price: 6550 },
      ],
      tax: 2188.98,
      total: 14350,
    }
  );

  const claims: Record<string, ClaimRecord> = {
    'clm-1001': {
      clubId,
      claimId: 'clm-1001',
      eventId: 'evt-hackcampus',
      eventName: 'HackCampus 2026',
      submitterId: 'u-member-1',
      submitterName: 'Aarav Mehta',
      submitterEmail: 'aarav.mehta@campus.edu',
      title: 'Hackathon Stage Backdrop & Direction Standees',
      description: 'Printed flex backdrop and 4 directional standees for registration desk.',
      category: 'Printing & Stationery',
      amount: 1450,
      expenseDate: '2026-12-08',
      vendorName: 'PrintCraft Digital Solutions',
      invoiceNumber: 'INV-2026-4410',
      receiptKey: 'receipts/club-acm-01/clm-1001-banners.png',
      receiptFileName: 'printcraft-banners-1450.png',
      receiptMimeType: 'image/png',
      receiptSizeBytes: receiptBlobs['receipts/club-acm-01/clm-1001-banners.png'].bytes.length,
      receiptSha256: sha1,
      status: 'REIMBURSED',
      tier: 'TIER_1',
      overBudgetFlag: false,
      budgetReservedAmount: 0,
      slaRemindedCount: 0,
      aiAudit: {
        vendorName: 'PrintCraft Digital Solutions',
        invoiceDate: '2026-12-08',
        invoiceNumber: 'INV-2026-4410',
        lineItems: [
          { description: 'Main Stage Backdrop Vinyl 12x8', quantity: 1, unitPrice: 950, totalPrice: 950 },
          { description: 'Direction Standees & Posters', quantity: 4, unitPrice: 125, totalPrice: 500 },
        ],
        taxAmount: 221.19,
        totalAmount: 1450,
        category: 'Printing & Stationery',
        confidenceScore: 0.98,
        anomalies: [],
        summaryNote: 'Exact match between invoice total INR 1,450 and claimed amount.',
        modelUsed: 'anthropic.claude-3-5-sonnet-20241022-v2:0',
        analyzedAt: '2026-12-08T10:01:00.000Z',
      },
      remarks: [
        {
          id: 'rem-1',
          authorId: 'u-treasurer-1',
          authorName: 'Priya Nair',
          authorRole: 'Treasurer',
          type: 'DECISION',
          message: 'Tier-1 bill verified against PrintCraft GST invoice. Approved.',
          createdAt: '2026-12-08T12:15:00.000Z',
        },
      ],
      treasurerReviewerId: 'u-treasurer-1',
      treasurerReviewedAt: '2026-12-08T12:15:00.000Z',
      payoutReference: 'UTR••••8912',
      payoutMethod: 'UPI_OFFLINE',
      settledAt: '2026-12-08T18:30:00.000Z',
      settledBy: 'u-treasurer-1',
      payoutMaskedPreview: aaravVault.maskedUpi,
      createdAt: '2026-12-08T10:00:00.000Z',
      updatedAt: '2026-12-08T18:30:00.000Z',
    },
    'clm-1002': {
      clubId,
      claimId: 'clm-1002',
      eventId: 'evt-aiworkshop',
      eventName: 'GenAI & Cloud Bootcamp',
      submitterId: 'u-member-1',
      submitterName: 'Aarav Mehta',
      submitterEmail: 'aarav.mehta@campus.edu',
      title: 'Bootcamp Tea & Sandwich Refreshments',
      description: 'Evening tea and snack boxes for 50 workshop participants.',
      category: 'Food & Refreshments',
      amount: 1850,
      expenseDate: '2026-12-05',
      vendorName: 'Campus Feast Catering Co.',
      invoiceNumber: 'INV-2026-8812',
      receiptKey: 'receipts/club-acm-01/clm-1002-refreshments.png',
      receiptFileName: 'campus-feast-1850.png',
      receiptMimeType: 'image/png',
      receiptSizeBytes: receiptBlobs['receipts/club-acm-01/clm-1002-refreshments.png'].bytes.length,
      receiptSha256: sha2,
      status: 'APPROVED',
      tier: 'TIER_1',
      overBudgetFlag: false,
      budgetReservedAmount: 0,
      slaRemindedCount: 0,
      aiAudit: {
        vendorName: 'Campus Feast Catering Co.',
        invoiceDate: '2026-12-05',
        invoiceNumber: 'INV-2026-8812',
        lineItems: [
          { description: 'Workshop Tea & Sandwich Boxes', quantity: 50, unitPrice: 30, totalPrice: 1500 },
          { description: 'Bottled Water Crates', quantity: 5, unitPrice: 70, totalPrice: 350 },
        ],
        taxAmount: 282.2,
        totalAmount: 1850,
        category: 'Food & Refreshments',
        confidenceScore: 0.97,
        anomalies: [],
        summaryNote: 'Clean Tier-1 catering receipt matching bootcamp event dates.',
        modelUsed: 'anthropic.claude-3-5-sonnet-20241022-v2:0',
        analyzedAt: '2026-12-05T17:16:00.000Z',
      },
      remarks: [
        {
          id: 'rem-2',
          authorId: 'u-treasurer-1',
          authorName: 'Priya Nair',
          authorRole: 'Treasurer',
          type: 'DECISION',
          message: 'Approved Tier-1 claim. Pending offline UPI payout recording.',
          createdAt: '2026-12-06T09:40:00.000Z',
        },
      ],
      treasurerReviewerId: 'u-treasurer-1',
      treasurerReviewedAt: '2026-12-06T09:40:00.000Z',
      payoutMaskedPreview: aaravVault.maskedAccount,
      createdAt: '2026-12-05T17:15:00.000Z',
      updatedAt: '2026-12-06T09:40:00.000Z',
    },
    'clm-1003': {
      clubId,
      claimId: 'clm-1003',
      eventId: 'evt-hackcampus',
      eventName: 'HackCampus 2026',
      submitterId: 'u-member-2',
      submitterName: 'Sneha Iyer',
      submitterEmail: 'sneha.iyer@campus.edu',
      title: 'ESP32-S3 DevKits & Hardware Track Sensors',
      description: 'IoT hardware loaner kits for the Smart Campus hackathon problem track.',
      category: 'Equipment & Hardware',
      amount: 8400,
      expenseDate: '2026-12-09',
      vendorName: 'Robu.in Robotics Components',
      invoiceNumber: 'RB-2026-11904',
      receiptKey: 'receipts/club-acm-01/clm-1003-iot-kits.png',
      receiptFileName: 'robu-iot-kits-8400.png',
      receiptMimeType: 'image/png',
      receiptSizeBytes: receiptBlobs['receipts/club-acm-01/clm-1003-iot-kits.png'].bytes.length,
      receiptSha256: sha3,
      status: 'FACULTY_APPROVAL',
      tier: 'TIER_2',
      overBudgetFlag: false,
      budgetReservedAmount: 8400,
      slaRemindedCount: 0,
      aiAudit: {
        vendorName: 'Robu.in Robotics Components',
        invoiceDate: '2026-12-09',
        invoiceNumber: 'RB-2026-11904',
        lineItems: [
          { description: 'ESP32-S3 DevKits', quantity: 12, unitPrice: 516.67, totalPrice: 6200 },
          { description: 'Ultrasonic & IMU Sensor Packs', quantity: 10, unitPrice: 220, totalPrice: 2200 },
        ],
        taxAmount: 1281.36,
        totalAmount: 8400,
        category: 'Equipment & Hardware',
        confidenceScore: 0.96,
        anomalies: [],
        summaryNote: 'Tier-2 hardware purchase verified; exceeds INR 2,000 limit so Faculty sign-off required.',
        modelUsed: 'anthropic.claude-3-5-sonnet-20241022-v2:0',
        analyzedAt: '2026-12-09T11:21:00.000Z',
      },
      remarks: [
        {
          id: 'rem-3',
          authorId: 'u-treasurer-1',
          authorName: 'Priya Nair',
          authorRole: 'Treasurer',
          type: 'DECISION',
          message: 'Hardware kits logged in club inventory register. Escalated for Faculty Tier-2 approval.',
          createdAt: '2026-12-09T14:00:00.000Z',
        },
      ],
      taskToken: 'local-tok-clm-1003',
      executionArn: 'arn:aws:states:ap-south-1:000000000000:execution:claim-approval:clm-1003',
      slaDeadlineAt: '2026-12-15T14:00:00.000Z',
      treasurerReviewerId: 'u-treasurer-1',
      treasurerReviewedAt: '2026-12-09T14:00:00.000Z',
      payoutMaskedPreview: snehaVault.maskedAccount,
      createdAt: '2026-12-09T11:20:00.000Z',
      updatedAt: '2026-12-09T14:00:00.000Z',
    },
    'clm-1004': {
      clubId,
      claimId: 'clm-1004',
      eventId: 'evt-hackcampus',
      eventName: 'HackCampus 2026',
      submitterId: 'u-member-1',
      submitterName: 'Aarav Mehta',
      submitterEmail: 'aarav.mehta@campus.edu',
      title: 'Participant ID Badges & Lanyards (150x)',
      description: 'Claimed INR 1,620 including auto delivery tip; invoice shows INR 1,450.',
      category: 'Printing & Stationery',
      amount: 1620,
      expenseDate: '2026-12-10',
      vendorName: 'PrintCraft Digital Solutions',
      invoiceNumber: 'INV-2026-4498',
      receiptKey: 'receipts/club-acm-01/clm-1004-lanyards.png',
      receiptFileName: 'printcraft-lanyards-mismatch.png',
      receiptMimeType: 'image/png',
      receiptSizeBytes: receiptBlobs['receipts/club-acm-01/clm-1004-lanyards.png'].bytes.length,
      receiptSha256: sha4,
      status: 'TREASURER_REVIEW',
      tier: 'TIER_1',
      overBudgetFlag: false,
      budgetReservedAmount: 1620,
      slaRemindedCount: 0,
      aiAudit: {
        vendorName: 'PrintCraft Digital Solutions',
        invoiceDate: '2026-12-10',
        invoiceNumber: 'INV-2026-4498',
        lineItems: [
          { description: 'Printed Participant ID Lanyards', quantity: 150, unitPrice: 9.67, totalPrice: 1450 },
        ],
        taxAmount: 221.19,
        totalAmount: 1450,
        category: 'Printing & Stationery',
        confidenceScore: 0.95,
        anomalies: [
          {
            code: 'AMOUNT_MISMATCH',
            severity: 'CRITICAL',
            message: 'Receipt total is INR 1,450.00, while claimed amount is INR 1,620.00 (+INR 170 discrepancy).',
          },
        ],
        summaryNote: 'Bedrock detected a INR 170 discrepancy between invoice total and claimed amount.',
        modelUsed: 'anthropic.claude-3-5-sonnet-20241022-v2:0',
        analyzedAt: '2026-12-10T09:11:00.000Z',
      },
      remarks: [],
      taskToken: 'local-tok-clm-1004',
      executionArn: 'arn:aws:states:ap-south-1:000000000000:execution:claim-approval:clm-1004',
      slaDeadlineAt: '2026-12-15T09:11:00.000Z',
      payoutMaskedPreview: aaravVault.maskedAccount,
      createdAt: '2026-12-10T09:10:00.000Z',
      updatedAt: '2026-12-10T09:11:00.000Z',
    },
    'clm-1005': {
      clubId,
      claimId: 'clm-1005',
      eventId: 'evt-aiworkshop',
      eventName: 'GenAI & Cloud Bootcamp',
      submitterId: 'u-member-1',
      submitterName: 'Aarav Mehta',
      submitterEmail: 'aarav.mehta@campus.edu',
      title: 'PA Speaker & Wireless Mic Rental',
      description: 'Rented portable PA system for Seminar Hall 2 keynote session.',
      category: 'Venue & Logistics',
      amount: 4250,
      expenseDate: '2026-12-05',
      vendorName: 'Apex Event Sound & Stage',
      invoiceNumber: 'APX-774',
      receiptKey: 'receipts/club-acm-01/clm-1005-sound.png',
      receiptFileName: 'apex-sound-4250.png',
      receiptMimeType: 'image/png',
      receiptSizeBytes: receiptBlobs['receipts/club-acm-01/clm-1005-sound.png'].bytes.length,
      receiptSha256: sha5,
      status: 'CLARIFICATION_REQUIRED',
      tier: 'TIER_2',
      overBudgetFlag: false,
      budgetReservedAmount: 4250,
      slaRemindedCount: 0,
      aiAudit: {
        vendorName: 'Apex Event Sound & Stage',
        invoiceDate: '2026-12-05',
        invoiceNumber: 'APX-774',
        lineItems: [
          { description: 'PA Speaker Pair + Wireless Mics', quantity: 1, unitPrice: 4250, totalPrice: 4250 },
        ],
        taxAmount: 648.3,
        totalAmount: 4250,
        category: 'Venue & Logistics',
        confidenceScore: 0.91,
        anomalies: [],
        summaryNote: 'Vendor invoice verified for INR 4,250.',
        modelUsed: 'anthropic.claude-3-5-sonnet-20241022-v2:0',
        analyzedAt: '2026-12-05T19:01:00.000Z',
      },
      remarks: [
        {
          id: 'rem-4',
          authorId: 'u-treasurer-1',
          authorName: 'Priya Nair',
          authorRole: 'Treasurer',
          type: 'CLARIFICATION_REQUEST',
          message: 'Please confirm why campus AV room mics were unavailable on Dec 5 before we escalate to Faculty.',
          createdAt: '2026-12-09T14:20:00.000Z',
        },
      ],
      taskToken: 'local-tok-clm-1005',
      executionArn: 'arn:aws:states:ap-south-1:000000000000:execution:claim-approval:clm-1005',
      slaDeadlineAt: '2026-12-16T14:20:00.000Z',
      payoutMaskedPreview: aaravVault.maskedAccount,
      createdAt: '2026-12-05T19:00:00.000Z',
      updatedAt: '2026-12-09T14:20:00.000Z',
    },
    'clm-1006': {
      clubId,
      claimId: 'clm-1006',
      eventId: 'evt-hackcampus',
      eventName: 'HackCampus 2026',
      submitterId: 'u-member-2',
      submitterName: 'Sneha Iyer',
      submitterEmail: 'sneha.iyer@campus.edu',
      title: 'HackCampus Trophies & Judge Mementos',
      description: 'Official trophies for top 3 teams and plaques for 5 industry judges.',
      category: 'Speakers & Prizes',
      amount: 14350,
      expenseDate: '2026-12-10',
      vendorName: 'Crest Trophies & Mementos',
      invoiceNumber: 'CTM-2026-309',
      receiptKey: 'receipts/club-acm-01/clm-1006-prizes.png',
      receiptFileName: 'crest-trophies-14350.png',
      receiptMimeType: 'image/png',
      receiptSizeBytes: receiptBlobs['receipts/club-acm-01/clm-1006-prizes.png'].bytes.length,
      receiptSha256: sha6,
      status: 'APPROVED',
      tier: 'TIER_2',
      overBudgetFlag: false,
      budgetReservedAmount: 0,
      slaRemindedCount: 0,
      aiAudit: {
        vendorName: 'Crest Trophies & Mementos',
        invoiceDate: '2026-12-10',
        invoiceNumber: 'CTM-2026-309',
        lineItems: [
          { description: 'Winner & Runner-up Acrylic Trophies', quantity: 6, unitPrice: 1300, totalPrice: 7800 },
          { description: 'Judge Plaques & Gift Hampers', quantity: 5, unitPrice: 1310, totalPrice: 6550 },
        ],
        taxAmount: 2188.98,
        totalAmount: 14350,
        category: 'Speakers & Prizes',
        confidenceScore: 0.99,
        anomalies: [],
        summaryNote: 'Tier-2 expense fully verified by Bedrock & approved by Treasurer and Faculty.',
        modelUsed: 'anthropic.claude-3-5-sonnet-20241022-v2:0',
        analyzedAt: '2026-12-10T16:41:00.000Z',
      },
      remarks: [
        {
          id: 'rem-5',
          authorId: 'u-treasurer-1',
          authorName: 'Priya Nair',
          authorRole: 'Treasurer',
          type: 'DECISION',
          message: 'Verified invoice & prize distribution list. Forwarding to Faculty.',
          createdAt: '2026-12-10T18:00:00.000Z',
        },
        {
          id: 'rem-6',
          authorId: 'u-faculty-1',
          authorName: 'Dr. R. Krishnan',
          authorRole: 'FacultyApprover',
          type: 'DECISION',
          message: 'Final Tier-2 Faculty approval granted.',
          createdAt: '2026-12-11T11:30:00.000Z',
        },
      ],
      treasurerReviewerId: 'u-treasurer-1',
      treasurerReviewedAt: '2026-12-10T18:00:00.000Z',
      facultyReviewerId: 'u-faculty-1',
      facultyReviewedAt: '2026-12-11T11:30:00.000Z',
      payoutMaskedPreview: snehaVault.maskedAccount,
      createdAt: '2026-12-10T16:40:00.000Z',
      updatedAt: '2026-12-11T11:30:00.000Z',
    },
  };

  // Build tamper-evident hash chain across all seeded historical events
  const audits: AuditEntry[] = [];
  let prevHash = GENESIS_HASH;
  let seq = 0;

  function addAudit(input: Omit<Parameters<typeof createAuditEntry>[0], 'scopeId' | 'seq' | 'prevHash'>) {
    seq += 1;
    const entry = createAuditEntry({
      ...input,
      scopeId: clubId,
      seq,
      prevHash,
    });
    audits.push(entry);
    prevHash = entry.entryHash;
  }

  addAudit({
    timestamp: '2026-11-20T09:00:00.000Z',
    actorId: 'u-treasurer-1',
    actorName: 'Priya Nair',
    actorRole: 'Treasurer',
    action: 'EVENT_CREATED',
    entityType: 'EVENT',
    entityId: 'evt-hackcampus',
    eventId: 'evt-hackcampus',
    previousState: 'NONE',
    newState: 'ACTIVE',
    metadata: { name: 'HackCampus 2026', allocatedBudget: 32000 },
  });

  addAudit({
    timestamp: '2026-12-08T10:00:00.000Z',
    actorId: 'u-member-1',
    actorName: 'Aarav Mehta',
    actorRole: 'Member',
    action: 'CLAIM_SUBMITTED',
    entityType: 'CLAIM',
    entityId: 'clm-1001',
    eventId: 'evt-hackcampus',
    previousState: 'NEW',
    newState: 'SUBMITTED',
    receiptSha256: sha1,
    metadata: { amount: 1450, tier: 'TIER_1' },
  });

  addAudit({
    timestamp: '2026-12-08T12:15:00.000Z',
    actorId: 'u-treasurer-1',
    actorName: 'Priya Nair',
    actorRole: 'Treasurer',
    action: 'CLAIM_APPROVED',
    entityType: 'CLAIM',
    entityId: 'clm-1001',
    eventId: 'evt-hackcampus',
    previousState: 'TREASURER_REVIEW',
    newState: 'APPROVED',
    receiptSha256: sha1,
    metadata: { amount: 1450, tier: 'TIER_1' },
  });

  addAudit({
    timestamp: '2026-12-08T18:30:00.000Z',
    actorId: 'u-treasurer-1',
    actorName: 'Priya Nair',
    actorRole: 'Treasurer',
    action: 'PAYOUT_RECORDED',
    entityType: 'CLAIM',
    entityId: 'clm-1001',
    eventId: 'evt-hackcampus',
    previousState: 'APPROVED',
    newState: 'REIMBURSED',
    receiptSha256: sha1,
    metadata: { payoutReference: 'UTR••••8912', payoutMethod: 'UPI_OFFLINE' },
  });

  addAudit({
    timestamp: '2026-12-06T09:40:00.000Z',
    actorId: 'u-treasurer-1',
    actorName: 'Priya Nair',
    actorRole: 'Treasurer',
    action: 'CLAIM_APPROVED',
    entityType: 'CLAIM',
    entityId: 'clm-1002',
    eventId: 'evt-aiworkshop',
    previousState: 'TREASURER_REVIEW',
    newState: 'APPROVED',
    receiptSha256: sha2,
    metadata: { amount: 1850, tier: 'TIER_1' },
  });

  addAudit({
    timestamp: '2026-12-09T14:00:00.000Z',
    actorId: 'u-treasurer-1',
    actorName: 'Priya Nair',
    actorRole: 'Treasurer',
    action: 'CLAIM_FORWARDED_TO_FACULTY',
    entityType: 'CLAIM',
    entityId: 'clm-1003',
    eventId: 'evt-hackcampus',
    previousState: 'TREASURER_REVIEW',
    newState: 'FACULTY_APPROVAL',
    receiptSha256: sha3,
    metadata: { amount: 8400, tier: 'TIER_2' },
  });

  addAudit({
    timestamp: '2026-12-10T09:11:00.000Z',
    actorId: 'SYSTEM',
    actorName: 'Bedrock Receipt Auditor',
    actorRole: 'SYSTEM',
    action: 'AI_RECEIPT_AUDITED',
    entityType: 'CLAIM',
    entityId: 'clm-1004',
    eventId: 'evt-hackcampus',
    previousState: 'SUBMITTED',
    newState: 'TREASURER_REVIEW',
    receiptSha256: sha4,
    metadata: { anomaly: 'AMOUNT_MISMATCH', claimed: 1620, extracted: 1450 },
  });

  addAudit({
    timestamp: '2026-12-09T14:20:00.000Z',
    actorId: 'u-treasurer-1',
    actorName: 'Priya Nair',
    actorRole: 'Treasurer',
    action: 'CLARIFICATION_REQUESTED',
    entityType: 'CLAIM',
    entityId: 'clm-1005',
    eventId: 'evt-aiworkshop',
    previousState: 'TREASURER_REVIEW',
    newState: 'CLARIFICATION_REQUIRED',
    receiptSha256: sha5,
    metadata: { reason: 'Campus AV unavailability confirmation' },
  });

  addAudit({
    timestamp: '2026-12-11T11:30:00.000Z',
    actorId: 'u-faculty-1',
    actorName: 'Dr. R. Krishnan',
    actorRole: 'FacultyApprover',
    action: 'CLAIM_APPROVED',
    entityType: 'CLAIM',
    entityId: 'clm-1006',
    eventId: 'evt-hackcampus',
    previousState: 'FACULTY_APPROVAL',
    newState: 'APPROVED',
    receiptSha256: sha6,
    metadata: { amount: 14350, tier: 'TIER_2' },
  });

  const notifications: NotificationEvent[] = [
    {
      id: 'notif-1',
      channel: 'SNS_ALERT',
      topicOrRecipient: 'club-treasury-budget-burn-alerts',
      subject: 'Budget Burn Threshold Crossed (75%): HackCampus 2026',
      bodyPreview: 'HackCampus 2026 committed spend reached 80.7% (INR 25,820 / INR 32,000).',
      severity: 'WARNING',
      createdAt: '2026-12-11T11:30:05.000Z',
    },
    {
      id: 'notif-2',
      channel: 'SNS_ALERT',
      topicOrRecipient: 'club-treasury-sla-anomaly-alerts',
      subject: 'Bedrock AI Anomaly Flagged: clm-1004 (AMOUNT_MISMATCH)',
      bodyPreview: 'Receipt INR 1,450 differs from claimed INR 1,620 for Participant ID Badges.',
      severity: 'CRITICAL',
      createdAt: '2026-12-10T09:11:05.000Z',
    },
    {
      id: 'notif-3',
      channel: 'SES_EMAIL',
      topicOrRecipient: 'r.krishnan@campus.edu',
      subject: 'Tier-2 Faculty Sign-Off Requested: clm-1003 (INR 8,400)',
      bodyPreview: 'Priya Nair forwarded ESP32-S3 DevKits & Hardware Track Sensors for final approval.',
      severity: 'INFO',
      createdAt: '2026-12-09T14:00:05.000Z',
    },
  ];

  const snapshot: LocalDbSnapshot = {
    clubConfig: {
      clubId,
      name: 'ACM & Robotics Student Chapter',
      academicTerm: 'Fall 2026',
      currency: 'INR',
      tier1LimitInr: 2000,
      slaHours: 48,
      auditHeadHash: prevHash,
      auditSeq: seq,
    },
    events,
    claims,
    receiptHashes,
    payoutVaults: {
      'u-member-1': aaravVault,
      'u-member-2': snehaVault,
    },
    audits,
    reports: {},
    notifications,
  };

  return { snapshot, receiptBlobs };
}
