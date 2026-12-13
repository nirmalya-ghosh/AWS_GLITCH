import type {
  AiReceiptExtraction,
  AuditEntry,
  ClaimRecord,
  ClubConfig,
  EventBudget,
  NotificationEvent,
  PayoutDetailsPlaintext,
  PayoutVaultMasked,
  SpendReport,
  UserPersona,
} from '@club-treasury/shared';

export interface EventWithMetrics extends EventBudget {
  metrics: {
    allocatedBudget: number;
    pendingAmount: number;
    approvedAmount: number;
    reimbursedAmount: number;
    committedTotal: number;
    remainingBudget: number;
    utilizationPct: number;
    approvedPct: number;
    pendingPct: number;
    burnAlertLevel: 0 | 75 | 90 | 100;
  };
}

export interface AuditIntegrity {
  valid: boolean;
  checkedCount: number;
  headHash: string;
  brokenAtSeq?: number;
  reason?: string;
}

export interface OverviewResponse {
  mode: 'local' | 'aws';
  actor: UserPersona;
  club: ClubConfig;
  events: EventWithMetrics[];
  claims: ClaimRecord[];
  reports: SpendReport[];
  auditIntegrity: AuditIntegrity;
  recentAudits: AuditEntry[];
  notifications: NotificationEvent[];
  myPayoutProfile: PayoutVaultMasked;
}

export interface AthenaResponse {
  preset:
    | 'SPEND_BY_CATEGORY'
    | 'APPROVAL_TURNAROUND'
    | 'SEMESTER_BURN_RATE'
    | 'TOP_VENDORS'
    | 'EVENT_VARIANCE';
  sql: string;
  executionEngine: 'AWS_ATHENA_GLUE' | 'LOCAL_GLUE_PARTITION_SIM';
  scannedPartitions: number;
  executionTimeMs: number;
  columns: string[];
  rows: Record<string, string | number>[];
}

export interface RevealedPayoutDetails extends PayoutDetailsPlaintext {
  userId: string;
  claimId: string;
  expiresInSeconds: number;
  revealedAt: string;
  auditEntryHash: string;
}

export const API_BASE =
  process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';
export const APP_MODE =
  (process.env.NEXT_PUBLIC_APP_MODE as 'local' | 'aws' | undefined) ?? 'local';

export class ApiClientError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly code?: string
  ) {
    super(message);
  }
}

export async function apiRequest<T>(
  path: string,
  options: {
    method?: string;
    userId?: string;
    jwtToken?: string | null;
    body?: unknown;
  } = {}
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (APP_MODE === 'aws' && options.jwtToken) {
    headers['Authorization'] = `Bearer ${options.jwtToken}`;
  } else if (options.userId) {
    headers['x-demo-user'] = options.userId;
  }

  const res = await fetch(`${API_BASE}${path}`, {
    method: options.method ?? 'GET',
    headers,
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  });

  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new ApiClientError(
      res.status,
      String(data.error ?? `Request failed (${res.status})`),
      data.code ? String(data.code) : undefined
    );
  }
  return data as T;
}

export async function computeFileSha256(file: File | Blob): Promise<string> {
  const buffer = await file.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function formatInr(value: number): string {
  return `₹${Math.round(value).toLocaleString('en-IN')}`;
}

export function formatDateTime(iso?: string): string {
  if (!iso) return '—';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return dt.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export type {
  AiReceiptExtraction,
  AuditEntry,
  ClaimRecord,
  NotificationEvent,
  PayoutVaultMasked,
  SpendReport,
  UserPersona,
};
