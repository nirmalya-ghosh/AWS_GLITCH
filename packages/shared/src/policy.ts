import type {
  AiAnomaly,
  AiReceiptExtraction,
  ClaimTier,
  EventBudget,
} from './schemas.js';

export interface EventBudgetMetrics {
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
}

export function calculateEventBudgetMetrics(event: EventBudget): EventBudgetMetrics {
  const allocated = Math.max(event.allocatedBudget, 1);
  const committedTotal = event.approvedAmount + event.pendingAmount;
  const remainingBudget = event.allocatedBudget - committedTotal;
  const utilizationPct = Math.round((committedTotal / allocated) * 1000) / 10;
  const approvedPct = Math.min(100, Math.round((event.approvedAmount / allocated) * 1000) / 10);
  const pendingPct = Math.min(
    Math.max(0, 100 - approvedPct),
    Math.round((event.pendingAmount / allocated) * 1000) / 10
  );

  let burnAlertLevel: 0 | 75 | 90 | 100 = 0;
  if (utilizationPct >= 100) burnAlertLevel = 100;
  else if (utilizationPct >= 90) burnAlertLevel = 90;
  else if (utilizationPct >= 75) burnAlertLevel = 75;

  return {
    allocatedBudget: event.allocatedBudget,
    pendingAmount: event.pendingAmount,
    approvedAmount: event.approvedAmount,
    reimbursedAmount: event.reimbursedAmount,
    committedTotal,
    remainingBudget,
    utilizationPct,
    approvedPct,
    pendingPct,
    burnAlertLevel,
  };
}

export interface PolicyEvaluationResult {
  tier: ClaimTier;
  requiresFacultyOverride: boolean;
  hardBlocked: boolean;
  blockReason?: string;
  anomalies: AiAnomaly[];
}

export function evaluateClaimPolicy(params: {
  amount: number;
  expenseDate: string;
  event: EventBudget;
  tier1LimitInr: number;
  isDuplicateReceipt: boolean;
  allowOverBudgetEscalation: boolean;
  aiAudit?: AiReceiptExtraction;
}): PolicyEvaluationResult {
  const anomalies: AiAnomaly[] = [...(params.aiAudit?.anomalies ?? [])];

  if (params.isDuplicateReceipt) {
    anomalies.push({
      code: 'DUPLICATE_RECEIPT',
      severity: 'CRITICAL',
      message: 'Receipt SHA-256 already exists in club ledger.',
    });
    return {
      tier: 'TIER_2',
      requiresFacultyOverride: false,
      hardBlocked: true,
      blockReason: 'Duplicate receipt detected (SHA-256 collision with an existing claim).',
      anomalies,
    };
  }

  const metrics = calculateEventBudgetMetrics(params.event);
  const overBudget = params.amount > metrics.remainingBudget;

  if (overBudget && !params.allowOverBudgetEscalation) {
    return {
      tier: 'TIER_2',
      requiresFacultyOverride: true,
      hardBlocked: true,
      blockReason: `Claim INR ${params.amount} exceeds remaining event budget INR ${Math.max(0, metrics.remainingBudget)}. Flag for Faculty override to escalate.`,
      anomalies,
    };
  }

  if (overBudget) {
    anomalies.push({
      code: 'OVER_BUDGET',
      severity: 'WARNING',
      message: `Exceeds remaining event budget by INR ${(params.amount - Math.max(0, metrics.remainingBudget)).toFixed(2)}; Faculty override required.`,
    });
  }

  const eventStart = new Date(params.event.startDate);
  const eventEnd = new Date(params.event.endDate);
  // Allow +/- 14 days procurement window around event dates
  const windowStart = new Date(eventStart.getTime() - 14 * 86_400_000);
  const windowEnd = new Date(eventEnd.getTime() + 7 * 86_400_000);
  const expenseDt = new Date(params.expenseDate);

  if (
    !Number.isNaN(expenseDt.getTime()) &&
    (expenseDt < windowStart || expenseDt > windowEnd) &&
    !anomalies.some((a) => a.code === 'OUT_OF_EVENT_WINDOW')
  ) {
    anomalies.push({
      code: 'OUT_OF_EVENT_WINDOW',
      severity: 'WARNING',
      message: `Expense date ${params.expenseDate} falls outside the event procurement window (${params.event.startDate} to ${params.event.endDate}).`,
    });
  }

  if (
    params.aiAudit &&
    Math.abs(params.aiAudit.totalAmount - params.amount) > 1 &&
    !anomalies.some((a) => a.code === 'AMOUNT_MISMATCH')
  ) {
    anomalies.push({
      code: 'AMOUNT_MISMATCH',
      severity: 'CRITICAL',
      message: `Entered amount INR ${params.amount} differs from AI-extracted receipt total INR ${params.aiAudit.totalAmount}.`,
    });
  }

  const tier: ClaimTier =
    params.amount > params.tier1LimitInr || overBudget ? 'TIER_2' : 'TIER_1';

  return {
    tier,
    requiresFacultyOverride: overBudget,
    hardBlocked: false,
    anomalies,
  };
}

export function computeSlaDeadline(fromIso: string, slaHours = 48): string {
  const base = new Date(fromIso).getTime();
  return new Date(base + slaHours * 3_600_000).toISOString();
}
