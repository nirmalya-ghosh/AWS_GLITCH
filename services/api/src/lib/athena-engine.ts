import {
  AthenaClient,
  GetQueryExecutionCommand,
  GetQueryResultsCommand,
  StartQueryExecutionCommand,
} from '@aws-sdk/client-athena';
import type { AthenaQueryInput, ClaimRecord, EventBudget } from '@club-treasury/shared';

export interface AthenaAnalyticsResponse {
  preset: AthenaQueryInput['preset'];
  sql: string;
  executionEngine: 'AWS_ATHENA_GLUE' | 'LOCAL_GLUE_PARTITION_SIM';
  scannedPartitions: number;
  executionTimeMs: number;
  columns: string[];
  rows: Record<string, string | number>[];
}

const ATHENA_SQL_MAP: Record<AthenaQueryInput['preset'], string> = {
  SPEND_BY_CATEGORY: `SELECT category, COUNT(*) AS claim_count, ROUND(SUM(amount_inr), 2) AS total_spend_inr, ROUND(AVG(amount_inr), 2) AS avg_claim_inr
FROM club_treasury_analytics.approved_claims
GROUP BY category
ORDER BY total_spend_inr DESC;`,
  APPROVAL_TURNAROUND: `SELECT tier, COUNT(*) AS claim_count, ROUND(AVG(turnaround_hours), 2) AS avg_turnaround_hours, ROUND(MIN(turnaround_hours), 2) AS fastest_hours, ROUND(MAX(turnaround_hours), 2) AS slowest_hours
FROM club_treasury_analytics.approved_claims
GROUP BY tier
ORDER BY tier ASC;`,
  SEMESTER_BURN_RATE: `SELECT event_id, event_name, COUNT(*) AS approved_claims, ROUND(SUM(amount_inr), 2) AS approved_spend_inr
FROM club_treasury_analytics.approved_claims
GROUP BY event_id, event_name
ORDER BY approved_spend_inr DESC;`,
  TOP_VENDORS: `SELECT vendor_name, COUNT(*) AS invoice_count, ROUND(SUM(amount_inr), 2) AS total_paid_inr
FROM club_treasury_analytics.approved_claims
GROUP BY vendor_name
ORDER BY total_paid_inr DESC
LIMIT 10;`,
  EVENT_VARIANCE: `SELECT event_id, event_name, category, ROUND(SUM(amount_inr), 2) AS category_spend_inr
FROM club_treasury_analytics.approved_claims
GROUP BY event_id, event_name, category
ORDER BY event_name ASC, category_spend_inr DESC;`,
};

export async function executeAthenaAnalytics(params: {
  input: AthenaQueryInput;
  approvedClaims: ClaimRecord[];
  events: EventBudget[];
}): Promise<AthenaAnalyticsResponse> {
  const started = Date.now();
  let sql = ATHENA_SQL_MAP[params.input.preset];
  if (params.input.eventId) {
    sql = sql.replace(
      'GROUP BY',
      `WHERE event_id = '${params.input.eventId.replace(/'/g, "''")}'\nGROUP BY`
    );
  }

  if (process.env.APP_MODE === 'aws') {
    const client = new AthenaClient({ region: process.env.AWS_REGION ?? 'ap-south-1' });
    const database = process.env.ATHENA_DATABASE ?? 'club_treasury_analytics';
    const workgroup = process.env.ATHENA_WORKGROUP ?? 'club_treasury_wg';

    const startRes = await client.send(
      new StartQueryExecutionCommand({
        QueryString: sql,
        QueryExecutionContext: { Database: database },
        WorkGroup: workgroup,
      })
    );
    const queryExecutionId = startRes.QueryExecutionId!;

    for (let attempt = 0; attempt < 30; attempt++) {
      const statusRes = await client.send(
        new GetQueryExecutionCommand({ QueryExecutionId: queryExecutionId })
      );
      const state = statusRes.QueryExecution?.Status?.State;
      if (state === 'SUCCEEDED') break;
      if (state === 'FAILED' || state === 'CANCELLED') {
        throw new Error(
          `Athena query ${state}: ${statusRes.QueryExecution?.Status?.StateChangeReason ?? 'Unknown'}`
        );
      }
      await new Promise((r) => setTimeout(r, 600));
    }

    const resultsRes = await client.send(
      new GetQueryResultsCommand({ QueryExecutionId: queryExecutionId })
    );
    const resultRows = resultsRes.ResultSet?.Rows ?? [];
    const headers = (resultRows[0]?.Data ?? []).map((d) => d.VarCharValue ?? 'col');
    const rows = resultRows.slice(1).map((r) => {
      const obj: Record<string, string | number> = {};
      headers.forEach((h, idx) => {
        const val = r.Data?.[idx]?.VarCharValue ?? '';
        const num = Number(val);
        obj[h] = val !== '' && !Number.isNaN(num) && !h.includes('id') && !h.includes('name') ? num : val;
      });
      return obj;
    });

    return {
      preset: params.input.preset,
      sql,
      executionEngine: 'AWS_ATHENA_GLUE',
      scannedPartitions: new Set(params.approvedClaims.map((c) => c.eventId)).size,
      executionTimeMs: Date.now() - started,
      columns: headers,
      rows,
    };
  }

  // Local Glue Partition Analytics Simulation over APPROVED/REIMBURSED claims
  const scoped = params.input.eventId
    ? params.approvedClaims.filter((c) => c.eventId === params.input.eventId)
    : params.approvedClaims;

  const uniquePartitions = new Set(scoped.map((c) => `${c.createdAt.slice(0, 4)}/${c.eventId}`)).size;

  if (params.input.preset === 'SPEND_BY_CATEGORY') {
    const map = new Map<string, { count: number; total: number }>();
    for (const c of scoped) {
      const curr = map.get(c.category) ?? { count: 0, total: 0 };
      curr.count += 1;
      curr.total += c.amount;
      map.set(c.category, curr);
    }
    const rows = [...map.entries()]
      .map(([category, v]) => ({
        category,
        claim_count: v.count,
        total_spend_inr: Math.round(v.total * 100) / 100,
        avg_claim_inr: Math.round((v.total / v.count) * 100) / 100,
      }))
      .sort((a, b) => Number(b.total_spend_inr) - Number(a.total_spend_inr));
    return {
      preset: params.input.preset,
      sql,
      executionEngine: 'LOCAL_GLUE_PARTITION_SIM',
      scannedPartitions: uniquePartitions,
      executionTimeMs: Math.max(12, Date.now() - started),
      columns: ['category', 'claim_count', 'total_spend_inr', 'avg_claim_inr'],
      rows,
    };
  }

  if (params.input.preset === 'APPROVAL_TURNAROUND') {
    const map = new Map<string, number[]>();
    for (const c of scoped) {
      const doneAt = c.facultyReviewedAt ?? c.treasurerReviewedAt ?? c.updatedAt;
      const hrs = Math.max(
        0.5,
        (new Date(doneAt).getTime() - new Date(c.createdAt).getTime()) / 3_600_000
      );
      const list = map.get(c.tier) ?? [];
      list.push(hrs);
      map.set(c.tier, list);
    }
    const rows = [...map.entries()]
      .map(([tier, hrs]) => ({
        tier,
        claim_count: hrs.length,
        avg_turnaround_hours: Math.round((hrs.reduce((a, b) => a + b, 0) / hrs.length) * 100) / 100,
        fastest_hours: Math.round(Math.min(...hrs) * 100) / 100,
        slowest_hours: Math.round(Math.max(...hrs) * 100) / 100,
      }))
      .sort((a, b) => String(a.tier).localeCompare(String(b.tier)));
    return {
      preset: params.input.preset,
      sql,
      executionEngine: 'LOCAL_GLUE_PARTITION_SIM',
      scannedPartitions: uniquePartitions,
      executionTimeMs: Math.max(11, Date.now() - started),
      columns: ['tier', 'claim_count', 'avg_turnaround_hours', 'fastest_hours', 'slowest_hours'],
      rows,
    };
  }

  if (params.input.preset === 'SEMESTER_BURN_RATE') {
    const eventMap = new Map(params.events.map((e) => [e.eventId, e]));
    const map = new Map<string, { eventName: string; count: number; total: number }>();
    for (const c of scoped) {
      const curr = map.get(c.eventId) ?? { eventName: c.eventName, count: 0, total: 0 };
      curr.count += 1;
      curr.total += c.amount;
      map.set(c.eventId, curr);
    }
    const rows = [...map.entries()]
      .map(([eventId, v]) => {
        const ev = eventMap.get(eventId);
        const alloc = ev?.allocatedBudget ?? 1;
        return {
          event_id: eventId,
          event_name: v.eventName,
          approved_claims: v.count,
          approved_spend_inr: Math.round(v.total * 100) / 100,
          allocated_inr: alloc,
          burn_pct: Math.round((v.total / alloc) * 1000) / 10,
        };
      })
      .sort((a, b) => Number(b.approved_spend_inr) - Number(a.approved_spend_inr));
    return {
      preset: params.input.preset,
      sql,
      executionEngine: 'LOCAL_GLUE_PARTITION_SIM',
      scannedPartitions: uniquePartitions,
      executionTimeMs: Math.max(10, Date.now() - started),
      columns: [
        'event_id',
        'event_name',
        'approved_claims',
        'approved_spend_inr',
        'allocated_inr',
        'burn_pct',
      ],
      rows,
    };
  }

  if (params.input.preset === 'TOP_VENDORS') {
    const map = new Map<string, { count: number; total: number }>();
    for (const c of scoped) {
      const curr = map.get(c.vendorName) ?? { count: 0, total: 0 };
      curr.count += 1;
      curr.total += c.amount;
      map.set(c.vendorName, curr);
    }
    const rows = [...map.entries()]
      .map(([vendorName, v]) => ({
        vendor_name: vendorName,
        invoice_count: v.count,
        total_paid_inr: Math.round(v.total * 100) / 100,
      }))
      .sort((a, b) => Number(b.total_paid_inr) - Number(a.total_paid_inr))
      .slice(0, 10);
    return {
      preset: params.input.preset,
      sql,
      executionEngine: 'LOCAL_GLUE_PARTITION_SIM',
      scannedPartitions: uniquePartitions,
      executionTimeMs: Math.max(9, Date.now() - started),
      columns: ['vendor_name', 'invoice_count', 'total_paid_inr'],
      rows,
    };
  }

  // EVENT_VARIANCE
  const map = new Map<string, { event_id: string; event_name: string; category: string; spend: number }>();
  for (const c of scoped) {
    const k = `${c.eventId}::${c.category}`;
    const curr = map.get(k) ?? {
      event_id: c.eventId,
      event_name: c.eventName,
      category: c.category,
      spend: 0,
    };
    curr.spend += c.amount;
    map.set(k, curr);
  }
  const rows = [...map.values()]
    .map((r) => ({
      event_id: r.event_id,
      event_name: r.event_name,
      category: r.category,
      category_spend_inr: Math.round(r.spend * 100) / 100,
    }))
    .sort((a, b) => Number(b.category_spend_inr) - Number(a.category_spend_inr));

  return {
    preset: params.input.preset,
    sql,
    executionEngine: 'LOCAL_GLUE_PARTITION_SIM',
    scannedPartitions: uniquePartitions,
    executionTimeMs: Math.max(10, Date.now() - started),
    columns: ['event_id', 'event_name', 'category', 'category_spend_inr'],
    rows,
  };
}
