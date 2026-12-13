import { z } from 'zod';

export const UserRoleSchema = z.enum(['Member', 'Treasurer', 'FacultyApprover']);
export type UserRole = z.infer<typeof UserRoleSchema>;

export const ClaimStatusSchema = z.enum([
  'SUBMITTED',
  'AI_AUDITED',
  'TREASURER_REVIEW',
  'CLARIFICATION_REQUIRED',
  'FACULTY_APPROVAL',
  'APPROVED',
  'REJECTED',
  'REIMBURSED',
]);
export type ClaimStatus = z.infer<typeof ClaimStatusSchema>;

export const ClaimTierSchema = z.enum(['TIER_1', 'TIER_2']);
export type ClaimTier = z.infer<typeof ClaimTierSchema>;

export const ExpenseCategorySchema = z.enum([
  'Food & Refreshments',
  'Printing & Stationery',
  'Equipment & Hardware',
  'Venue & Logistics',
  'Speakers & Prizes',
  'Software & Cloud',
  'Travel & Transport',
  'Other',
]);
export type ExpenseCategory = z.infer<typeof ExpenseCategorySchema>;

export const AnomalySeveritySchema = z.enum(['INFO', 'WARNING', 'CRITICAL']);
export type AnomalySeverity = z.infer<typeof AnomalySeveritySchema>;

export const AiAnomalySchema = z.object({
  code: z.enum([
    'AMOUNT_MISMATCH',
    'OUT_OF_EVENT_WINDOW',
    'SUSPICIOUS_ITEM',
    'LOW_LEGIBILITY',
    'DUPLICATE_RECEIPT',
    'OVER_BUDGET',
    'MISSING_INVOICE_NO',
  ]),
  severity: AnomalySeveritySchema,
  message: z.string().min(1),
});
export type AiAnomaly = z.infer<typeof AiAnomalySchema>;

export const ReceiptLineItemSchema = z.object({
  description: z.string().min(1),
  quantity: z.number().nonnegative().default(1),
  unitPrice: z.number().nonnegative(),
  totalPrice: z.number().nonnegative(),
});
export type ReceiptLineItem = z.infer<typeof ReceiptLineItemSchema>;

export const AiReceiptExtractionSchema = z.object({
  vendorName: z.string().min(1),
  invoiceDate: z.string().min(4),
  invoiceNumber: z.string().default('N/A'),
  lineItems: z.array(ReceiptLineItemSchema).default([]),
  taxAmount: z.number().nonnegative().default(0),
  totalAmount: z.number().nonnegative(),
  category: ExpenseCategorySchema,
  confidenceScore: z.number().min(0).max(1),
  anomalies: z.array(AiAnomalySchema).default([]),
  summaryNote: z.string().default(''),
  modelUsed: z.string().default('amazon.nova-pro-v1:0'),
  analyzedAt: z.string(),
});
export type AiReceiptExtraction = z.infer<typeof AiReceiptExtractionSchema>;

export const UserPersonaSchema = z.object({
  userId: z.string().min(1),
  name: z.string().min(1),
  email: z.string().email(),
  role: UserRoleSchema,
  department: z.string().default('Computer Science'),
  clubId: z.string().default('club-acm-01'),
});
export type UserPersona = z.infer<typeof UserPersonaSchema>;

export const ClubConfigSchema = z.object({
  clubId: z.string().min(1),
  name: z.string().min(1),
  academicTerm: z.string().min(1),
  currency: z.literal('INR').default('INR'),
  tier1LimitInr: z.number().positive().default(2000),
  slaHours: z.number().positive().default(48),
  auditHeadHash: z.string().length(64),
  auditSeq: z.number().int().nonnegative(),
});
export type ClubConfig = z.infer<typeof ClubConfigSchema>;

export const EventStatusSchema = z.enum(['ACTIVE', 'COMPLETED', 'ARCHIVED']);
export type EventStatus = z.infer<typeof EventStatusSchema>;

export const EventBudgetSchema = z.object({
  clubId: z.string().min(1),
  eventId: z.string().min(1),
  name: z.string().min(2).max(120),
  description: z.string().max(600).default(''),
  venue: z.string().max(120).default('Main Auditorium'),
  startDate: z.string(),
  endDate: z.string(),
  allocatedBudget: z.number().positive(),
  pendingAmount: z.number().nonnegative().default(0),
  approvedAmount: z.number().nonnegative().default(0),
  reimbursedAmount: z.number().nonnegative().default(0),
  status: EventStatusSchema.default('ACTIVE'),
  lastBurnAlertPct: z.number().nonnegative().default(0),
  version: z.number().int().nonnegative().default(1),
  createdBy: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type EventBudget = z.infer<typeof EventBudgetSchema>;

export const ClaimRemarkSchema = z.object({
  id: z.string(),
  authorId: z.string(),
  authorName: z.string(),
  authorRole: UserRoleSchema,
  type: z.enum(['COMMENT', 'CLARIFICATION_REQUEST', 'CLARIFICATION_RESPONSE', 'DECISION']),
  message: z.string().min(1),
  createdAt: z.string(),
});
export type ClaimRemark = z.infer<typeof ClaimRemarkSchema>;

export const ClaimRecordSchema = z.object({
  clubId: z.string().min(1),
  claimId: z.string().min(1),
  eventId: z.string().min(1),
  eventName: z.string().min(1),
  submitterId: z.string().min(1),
  submitterName: z.string().min(1),
  submitterEmail: z.string().email(),
  title: z.string().min(3).max(140),
  description: z.string().max(1000).default(''),
  category: ExpenseCategorySchema,
  amount: z.number().positive(),
  expenseDate: z.string(),
  vendorName: z.string().min(1),
  invoiceNumber: z.string().default('N/A'),
  receiptKey: z.string().min(1),
  receiptFileName: z.string().min(1),
  receiptMimeType: z.enum(['image/jpeg', 'image/png', 'application/pdf']),
  receiptSizeBytes: z.number().int().positive().max(10 * 1024 * 1024),
  receiptSha256: z.string().regex(/^[a-f0-9]{64}$/),
  status: ClaimStatusSchema,
  tier: ClaimTierSchema,
  overBudgetFlag: z.boolean().default(false),
  budgetReservedAmount: z.number().nonnegative().default(0),
  aiAudit: AiReceiptExtractionSchema.optional(),
  remarks: z.array(ClaimRemarkSchema).default([]),
  taskToken: z.string().optional(),
  executionArn: z.string().optional(),
  slaDeadlineAt: z.string().optional(),
  slaRemindedCount: z.number().int().nonnegative().default(0),
  treasurerReviewerId: z.string().optional(),
  treasurerReviewedAt: z.string().optional(),
  facultyReviewerId: z.string().optional(),
  facultyReviewedAt: z.string().optional(),
  payoutReference: z.string().optional(),
  payoutMethod: z.enum(['UPI_OFFLINE', 'BANK_NEFT_OFFLINE', 'CASH_VOUCHER']).optional(),
  settledAt: z.string().optional(),
  settledBy: z.string().optional(),
  payoutMaskedPreview: z.string().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type ClaimRecord = z.infer<typeof ClaimRecordSchema>;

export const AuditActionSchema = z.enum([
  'EVENT_CREATED',
  'EVENT_BUDGET_UPDATED',
  'CLAIM_SUBMITTED',
  'AI_RECEIPT_AUDITED',
  'DUPLICATE_RECEIPT_BLOCKED',
  'CLARIFICATION_REQUESTED',
  'CLARIFICATION_SUBMITTED',
  'CLAIM_FORWARDED_TO_FACULTY',
  'CLAIM_APPROVED',
  'CLAIM_REJECTED',
  'SLA_REMINDER_TRIGGERED',
  'PAYOUT_PROFILE_SAVED',
  'PAYOUT_DETAILS_REVEALED',
  'PAYOUT_RECORDED',
  'SPEND_REPORT_GENERATED',
]);
export type AuditAction = z.infer<typeof AuditActionSchema>;

export const AuditEntrySchema = z.object({
  scopeId: z.string().min(1),
  seq: z.number().int().positive(),
  timestamp: z.string(),
  actorId: z.string().min(1),
  actorName: z.string().min(1),
  actorRole: z.union([UserRoleSchema, z.literal('SYSTEM')]),
  action: AuditActionSchema,
  entityType: z.enum(['EVENT', 'CLAIM', 'PAYOUT_VAULT', 'REPORT']),
  entityId: z.string().min(1),
  eventId: z.string().optional(),
  previousState: z.string(),
  newState: z.string(),
  receiptSha256: z.string().default('NONE'),
  metadata: z.record(z.unknown()).default({}),
  prevHash: z.string().length(64),
  entryHash: z.string().length(64),
});
export type AuditEntry = z.infer<typeof AuditEntrySchema>;

export const PayoutDetailsPlaintextSchema = z.object({
  accountHolderName: z.string().min(2).max(100),
  bankName: z.string().min(2).max(80),
  accountNumber: z.string().regex(/^[0-9]{9,18}$/, 'Account number must be 9-18 digits'),
  ifscCode: z.string().regex(/^[A-Z]{4}0[A-Z0-9]{6}$/, 'Invalid IFSC format (e.g. HDFC0001234)'),
  upiId: z.string().regex(/^[a-zA-Z0-9._-]{2,64}@[a-zA-Z]{2,32}$/, 'Invalid UPI ID format'),
});
export type PayoutDetailsPlaintext = z.infer<typeof PayoutDetailsPlaintextSchema>;

export const PayoutVaultMaskedSchema = z.object({
  userId: z.string().min(1),
  accountHolderName: z.string(),
  bankName: z.string(),
  maskedAccount: z.string(),
  maskedIfsc: z.string(),
  maskedUpi: z.string(),
  hasPayoutProfile: z.boolean(),
  updatedAt: z.string(),
});
export type PayoutVaultMasked = z.infer<typeof PayoutVaultMaskedSchema>;

export const PayoutVaultEncryptedRecordSchema = PayoutVaultMaskedSchema.extend({
  encryptedPayload: z.string(),
  encryptedDataKey: z.string(),
  iv: z.string(),
  authTag: z.string(),
  kmsKeyId: z.string(),
});
export type PayoutVaultEncryptedRecord = z.infer<typeof PayoutVaultEncryptedRecordSchema>;

export const SpendReportSchema = z.object({
  reportId: z.string(),
  clubId: z.string(),
  eventId: z.string(),
  eventName: z.string(),
  generatedAt: z.string(),
  generatedBy: z.string(),
  generatedByRole: UserRoleSchema,
  allocatedBudget: z.number(),
  totalApprovedAmount: z.number(),
  totalReimbursedAmount: z.number(),
  budgetVariance: z.number(),
  utilizationPct: z.number(),
  approvedClaimCount: z.number().int().nonnegative(),
  categoryBreakdown: z.array(
    z.object({
      category: ExpenseCategorySchema,
      amount: z.number(),
      claimCount: z.number().int(),
      sharePct: z.number(),
    })
  ),
  approvedClaims: z.array(
    z.object({
      claimId: z.string(),
      title: z.string(),
      submitterName: z.string(),
      vendorName: z.string(),
      category: ExpenseCategorySchema,
      expenseDate: z.string(),
      amount: z.number(),
      status: ClaimStatusSchema,
      receiptSha256: z.string(),
      payoutReference: z.string().optional(),
      settledAt: z.string().optional(),
    })
  ),
  executiveSummary: z.string(),
  auditHeadHash: z.string().length(64),
  s3Key: z.string(),
});
export type SpendReport = z.infer<typeof SpendReportSchema>;

export const NotificationEventSchema = z.object({
  id: z.string(),
  channel: z.enum(['SES_EMAIL', 'SNS_ALERT']),
  topicOrRecipient: z.string(),
  subject: z.string(),
  bodyPreview: z.string(),
  severity: z.enum(['INFO', 'WARNING', 'CRITICAL']).default('INFO'),
  createdAt: z.string(),
});
export type NotificationEvent = z.infer<typeof NotificationEventSchema>;

// --- API Input Schemas ---

export const PresignUploadInputSchema = z.object({
  fileName: z.string().min(1).max(160),
  mimeType: z.enum(['image/jpeg', 'image/png', 'application/pdf']),
  sizeBytes: z.number().int().positive().max(10 * 1024 * 1024),
  sha256: z.string().regex(/^[a-f0-9]{64}$/, 'Valid 64-char hex SHA-256 hash required'),
});
export type PresignUploadInput = z.infer<typeof PresignUploadInputSchema>;

export const CreateEventInputSchema = z.object({
  name: z.string().min(3).max(120),
  description: z.string().max(600).default(''),
  venue: z.string().min(2).max(120),
  startDate: z.string().min(8),
  endDate: z.string().min(8),
  allocatedBudget: z.number().positive().max(10_000_000),
});
export type CreateEventInput = z.infer<typeof CreateEventInputSchema>;

export const UpdateEventBudgetInputSchema = z.object({
  allocatedBudget: z.number().positive().max(10_000_000),
  reason: z.string().min(5).max(300),
});
export type UpdateEventBudgetInput = z.infer<typeof UpdateEventBudgetInputSchema>;

export const CreateClaimInputSchema = z.object({
  eventId: z.string().min(1),
  title: z.string().min(3).max(140),
  description: z.string().max(1000).default(''),
  category: ExpenseCategorySchema,
  amount: z.number().positive().max(1_000_000),
  expenseDate: z.string().min(8),
  vendorName: z.string().min(1).max(120),
  invoiceNumber: z.string().max(80).default('N/A'),
  receiptKey: z.string().min(1),
  receiptFileName: z.string().min(1),
  receiptMimeType: z.enum(['image/jpeg', 'image/png', 'application/pdf']),
  receiptSizeBytes: z.number().int().positive().max(10 * 1024 * 1024),
  receiptSha256: z.string().regex(/^[a-f0-9]{64}$/),
  allowOverBudgetEscalation: z.boolean().default(false),
  aiExtractionOverride: AiReceiptExtractionSchema.optional(),
});
export type CreateClaimInput = z.infer<typeof CreateClaimInputSchema>;

export const ReviewDecisionInputSchema = z.object({
  action: z.enum(['APPROVE', 'REJECT', 'REQUEST_INFO']),
  remark: z.string().min(2).max(600),
  allowBudgetOverride: z.boolean().default(false),
});
export type ReviewDecisionInput = z.infer<typeof ReviewDecisionInputSchema>;

export const ClarificationReplyInputSchema = z.object({
  message: z.string().min(2).max(600),
});
export type ClarificationReplyInput = z.infer<typeof ClarificationReplyInputSchema>;

export const RevealPayoutInputSchema = z.object({
  targetUserId: z.string().min(1),
  claimId: z.string().min(1),
  reason: z.string().min(4).max(200),
});
export type RevealPayoutInput = z.infer<typeof RevealPayoutInputSchema>;

export const RecordPayoutInputSchema = z.object({
  payoutReference: z.string().min(4).max(64),
  payoutMethod: z.enum(['UPI_OFFLINE', 'BANK_NEFT_OFFLINE', 'CASH_VOUCHER']),
  settledAt: z.string().min(8),
  remark: z.string().max(300).default('Offline reimbursement recorded'),
});
export type RecordPayoutInput = z.infer<typeof RecordPayoutInputSchema>;

export const GenerateReportInputSchema = z.object({
  eventId: z.string().min(1),
});
export type GenerateReportInput = z.infer<typeof GenerateReportInputSchema>;

export const AthenaQueryInputSchema = z.object({
  preset: z
    .enum([
      'SPEND_BY_CATEGORY',
      'APPROVAL_TURNAROUND',
      'SEMESTER_BURN_RATE',
      'TOP_VENDORS',
      'EVENT_VARIANCE',
    ])
    .default('SPEND_BY_CATEGORY'),
  eventId: z.string().optional(),
});
export type AthenaQueryInput = z.infer<typeof AthenaQueryInputSchema>;
