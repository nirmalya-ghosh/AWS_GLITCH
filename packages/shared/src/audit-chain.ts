import { createHash } from 'node:crypto';
import type { AuditAction, AuditEntry, UserRole } from './schemas.js';

export const GENESIS_HASH = '0'.repeat(64);

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }
  if (value !== null && typeof value === 'object') {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const v = (value as Record<string, unknown>)[key];
      if (v !== undefined) {
        sorted[key] = canonicalize(v);
      }
    }
    return sorted;
  }
  return value;
}

export function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalize(value));
}

export interface AuditHashPayload {
  scopeId: string;
  seq: number;
  timestamp: string;
  actorId: string;
  actorName: string;
  actorRole: UserRole | 'SYSTEM';
  action: AuditAction;
  entityType: 'EVENT' | 'CLAIM' | 'PAYOUT_VAULT' | 'REPORT';
  entityId: string;
  eventId?: string;
  previousState: string;
  newState: string;
  receiptSha256: string;
  metadata: Record<string, unknown>;
  prevHash: string;
}

export function computeEntryHash(payload: AuditHashPayload): string {
  const serialized = canonicalJson(payload);
  return createHash('sha256').update(serialized, 'utf8').digest('hex');
}

export function createAuditEntry(input: Omit<AuditHashPayload, 'receiptSha256' | 'metadata'> & {
  receiptSha256?: string;
  metadata?: Record<string, unknown>;
}): AuditEntry {
  const normalized: AuditHashPayload = {
    scopeId: input.scopeId,
    seq: input.seq,
    timestamp: input.timestamp,
    actorId: input.actorId,
    actorName: input.actorName,
    actorRole: input.actorRole,
    action: input.action,
    entityType: input.entityType,
    entityId: input.entityId,
    ...(input.eventId ? { eventId: input.eventId } : {}),
    previousState: input.previousState,
    newState: input.newState,
    receiptSha256: input.receiptSha256 ?? 'NONE',
    metadata: input.metadata ?? {},
    prevHash: input.prevHash,
  };
  const entryHash = computeEntryHash(normalized);
  return {
    ...normalized,
    entryHash,
  };
}

export interface ChainVerificationResult {
  valid: boolean;
  checkedCount: number;
  headHash: string;
  brokenAtSeq?: number;
  reason?: string;
}

export function verifyAuditChain(entries: AuditEntry[]): ChainVerificationResult {
  if (entries.length === 0) {
    return { valid: true, checkedCount: 0, headHash: GENESIS_HASH };
  }

  const ordered = [...entries].sort((a, b) => a.seq - b.seq);
  let expectedPrevHash = GENESIS_HASH;

  for (let i = 0; i < ordered.length; i++) {
    const entry = ordered[i];
    if (entry.prevHash !== expectedPrevHash) {
      return {
        valid: false,
        checkedCount: i,
        headHash: expectedPrevHash,
        brokenAtSeq: entry.seq,
        reason: `prevHash mismatch at seq ${entry.seq}: expected ${expectedPrevHash}, got ${entry.prevHash}`,
      };
    }

    const recomputed = computeEntryHash({
      scopeId: entry.scopeId,
      seq: entry.seq,
      timestamp: entry.timestamp,
      actorId: entry.actorId,
      actorName: entry.actorName,
      actorRole: entry.actorRole,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId,
      ...(entry.eventId ? { eventId: entry.eventId } : {}),
      previousState: entry.previousState,
      newState: entry.newState,
      receiptSha256: entry.receiptSha256 ?? 'NONE',
      metadata: entry.metadata ?? {},
      prevHash: entry.prevHash,
    });

    if (recomputed !== entry.entryHash) {
      return {
        valid: false,
        checkedCount: i,
        headHash: expectedPrevHash,
        brokenAtSeq: entry.seq,
        reason: `entryHash tamper detected at seq ${entry.seq}`,
      };
    }

    expectedPrevHash = entry.entryHash;
  }

  return {
    valid: true,
    checkedCount: ordered.length,
    headHash: expectedPrevHash,
  };
}
