import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GENESIS_HASH,
  createAuditEntry,
  verifyAuditChain,
  createLocalKmsAdapter,
  encryptPayoutEnvelope,
  decryptPayoutEnvelope,
  maskBankAccount,
  maskIfsc,
  maskUpiId,
  redactSensitiveFields,
  evaluateClaimPolicy,
} from '../dist/index.js';

test('hash-chain detects tampering and verifies intact chains', () => {
  const e1 = createAuditEntry({
    scopeId: 'club-acm-01',
    seq: 1,
    timestamp: '2026-12-01T10:00:00.000Z',
    actorId: 'u-member-1',
    actorName: 'Aarav Mehta',
    actorRole: 'Member',
    action: 'CLAIM_SUBMITTED',
    entityType: 'CLAIM',
    entityId: 'claim-101',
    eventId: 'evt-1',
    previousState: 'NEW',
    newState: 'SUBMITTED',
    receiptSha256: 'a'.repeat(64),
    metadata: { amount: 1200 },
    prevHash: GENESIS_HASH,
  });

  const e2 = createAuditEntry({
    scopeId: 'club-acm-01',
    seq: 2,
    timestamp: '2026-12-01T10:05:00.000Z',
    actorId: 'u-treasurer-1',
    actorName: 'Priya Nair',
    actorRole: 'Treasurer',
    action: 'CLAIM_APPROVED',
    entityType: 'CLAIM',
    entityId: 'claim-101',
    eventId: 'evt-1',
    previousState: 'TREASURER_REVIEW',
    newState: 'APPROVED',
    receiptSha256: 'a'.repeat(64),
    metadata: { tier: 'TIER_1' },
    prevHash: e1.entryHash,
  });

  const validRes = verifyAuditChain([e2, e1]);
  assert.equal(validRes.valid, true);
  assert.equal(validRes.checkedCount, 2);
  assert.equal(validRes.headHash, e2.entryHash);

  // Tamper with e1 metadata
  const tampered = { ...e1, metadata: { amount: 99999 } };
  const invalidRes = verifyAuditChain([tampered, e2]);
  assert.equal(invalidRes.valid, false);
  assert.equal(invalidRes.brokenAtSeq, 1);
});

test('KMS envelope encryption isolates PII and masks displays', async () => {
  const kms = createLocalKmsAdapter('test-secret');
  const encrypted = await encryptPayoutEnvelope(
    'u-member-1',
    {
      accountHolderName: 'Aarav Mehta',
      bankName: 'HDFC Bank',
      accountNumber: '50100492814821',
      ifscCode: 'HDFC0001234',
      upiId: 'aarav.mehta@okhdfcbank',
    },
    kms
  );

  assert.equal(encrypted.maskedAccount, '•••• 4821');
  assert.equal(encrypted.maskedIfsc, 'HDFC••••34');
  assert.equal(encrypted.maskedUpi, 'aa••••@okhdfcbank');
  assert.equal(encrypted.encryptedPayload.includes('50100492814821'), false);

  const decrypted = await decryptPayoutEnvelope(encrypted, kms);
  assert.equal(decrypted.accountNumber, '50100492814821');
  assert.equal(decrypted.ifscCode, 'HDFC0001234');
  assert.equal(decrypted.upiId, 'aarav.mehta@okhdfcbank');

  const redacted = redactSensitiveFields({
    userId: 'u-1',
    accountNumber: '50100492814821',
    nested: { upiId: 'a@ok', ok: 'yes' },
  });
  assert.equal(redacted.accountNumber, '[REDACTED]');
  assert.equal(redacted.nested.upiId, '[REDACTED]');
  assert.equal(redacted.nested.ok, 'yes');

  assert.equal(maskBankAccount('1234567890'), '•••• 7890');
  assert.equal(maskIfsc('ICIC0000123'), 'ICIC••••23');
  assert.equal(maskUpiId('priya@oksbi'), 'pr••••@oksbi');
});

test('policy engine enforces duplicate block, tier thresholds, and budget overrides', () => {
  const event = {
    clubId: 'club-acm-01',
    eventId: 'evt-hack',
    name: 'HackCampus 2026',
    description: '',
    venue: 'Auditorium',
    startDate: '2026-12-10',
    endDate: '2026-12-12',
    allocatedBudget: 10000,
    pendingAmount: 2000,
    approvedAmount: 6000,
    reimbursedAmount: 4000,
    status: 'ACTIVE',
    lastBurnAlertPct: 75,
    version: 1,
    createdBy: 'u-treasurer-1',
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
  };

  // Duplicate receipt is hard blocked
  const dup = evaluateClaimPolicy({
    amount: 500,
    expenseDate: '2026-12-10',
    event,
    tier1LimitInr: 2000,
    isDuplicateReceipt: true,
    allowOverBudgetEscalation: false,
  });
  assert.equal(dup.hardBlocked, true);

  // Within remaining budget (2000) and <= 2000 => TIER_1
  const t1 = evaluateClaimPolicy({
    amount: 1500,
    expenseDate: '2026-12-10',
    event,
    tier1LimitInr: 2000,
    isDuplicateReceipt: false,
    allowOverBudgetEscalation: false,
  });
  assert.equal(t1.hardBlocked, false);
  assert.equal(t1.tier, 'TIER_1');

  // Over remaining budget without escalation => hard blocked
  const overBlocked = evaluateClaimPolicy({
    amount: 2500,
    expenseDate: '2026-12-10',
    event,
    tier1LimitInr: 2000,
    isDuplicateReceipt: false,
    allowOverBudgetEscalation: false,
  });
  assert.equal(overBlocked.hardBlocked, true);

  // Over remaining budget WITH escalation => TIER_2 + requiresFacultyOverride
  const overEscalate = evaluateClaimPolicy({
    amount: 2500,
    expenseDate: '2026-12-10',
    event,
    tier1LimitInr: 2000,
    isDuplicateReceipt: false,
    allowOverBudgetEscalation: true,
  });
  assert.equal(overEscalate.hardBlocked, false);
  assert.equal(overEscalate.tier, 'TIER_2');
  assert.equal(overEscalate.requiresFacultyOverride, true);
});
