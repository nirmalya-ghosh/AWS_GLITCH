import {
  BedrockRuntimeClient,
  ConverseCommand,
} from '@aws-sdk/client-bedrock-runtime';
import {
  AiReceiptExtractionSchema,
  type AiAnomaly,
  type AiReceiptExtraction,
  type EventBudget,
  type ExpenseCategory,
  type SpendReport,
} from '@club-treasury/shared';
import { logger } from './logger.js';

const bedrockClient =
  process.env.APP_MODE === 'aws'
    ? new BedrockRuntimeClient({ region: process.env.AWS_REGION ?? 'ap-south-1' })
    : null;

export async function analyzeReceiptWithBedrock(params: {
  fileBytes: Buffer;
  mimeType: 'image/jpeg' | 'image/png' | 'application/pdf';
  fileName: string;
  claimedAmount?: number;
  expenseDate?: string;
  event?: EventBudget;
}): Promise<AiReceiptExtraction> {
  const modelId = process.env.BEDROCK_MODEL_ID ?? 'anthropic.claude-3-5-sonnet-20241022-v2:0';

  if (process.env.APP_MODE === 'aws' && bedrockClient) {
    const prompt = [
      'You are an expert financial auditor for a university club.',
      'Extract structured JSON from this receipt/invoice with exact keys:',
      '{ "vendorName": string, "invoiceDate": "YYYY-MM-DD", "invoiceNumber": string,',
      '  "lineItems": [{ "description": string, "quantity": number, "unitPrice": number, "totalPrice": number }],',
      '  "taxAmount": number, "totalAmount": number,',
      '  "category": one of ["Food & Refreshments","Printing & Stationery","Equipment & Hardware","Venue & Logistics","Speakers & Prizes","Software & Cloud","Travel & Transport","Other"],',
      '  "confidenceScore": number (0..1),',
      '  "anomalies": [{ "code": "AMOUNT_MISMATCH"|"OUT_OF_EVENT_WINDOW"|"SUSPICIOUS_ITEM"|"LOW_LEGIBILITY"|"MISSING_INVOICE_NO", "severity": "INFO"|"WARNING"|"CRITICAL", "message": string }],',
      '  "summaryNote": string }',
      params.claimedAmount !== undefined
        ? `User claimed amount: INR ${params.claimedAmount}. Flag AMOUNT_MISMATCH if receipt total differs.`
        : '',
      params.event
        ? `Event window: ${params.event.startDate} to ${params.event.endDate}. Flag OUT_OF_EVENT_WINDOW if invoiceDate is way outside.`
        : '',
      'Return ONLY valid JSON without markdown code fences.',
    ]
      .filter(Boolean)
      .join('\n');

    const contentBlock =
      params.mimeType === 'application/pdf'
        ? {
            document: {
              format: 'pdf' as const,
              name: params.fileName.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48) || 'receipt',
              source: { bytes: params.fileBytes },
            },
          }
        : {
            image: {
              format: params.mimeType === 'image/png' ? ('png' as const) : ('jpeg' as const),
              source: { bytes: params.fileBytes },
            },
          };

    const response = await bedrockClient.send(
      new ConverseCommand({
        modelId,
        messages: [
          {
            role: 'user',
            content: [contentBlock, { text: prompt }],
          },
        ],
        inferenceConfig: { maxTokens: 1200, temperature: 0.1 },
      })
    );

    const text =
      response.output?.message?.content?.find((b) => 'text' in b)?.text ?? '{}';
    const cleaned = text.replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();
    const parsed = JSON.parse(cleaned) as Record<string, unknown>;
    return AiReceiptExtractionSchema.parse({
      ...parsed,
      modelUsed: modelId,
      analyzedAt: new Date().toISOString(),
    });
  }

  // Deterministic, realistic local Bedrock simulation inspecting filename + bytes
  return simulateLocalBedrockExtraction(params);
}

function inferCategoryFromFilename(name: string): ExpenseCategory {
  const lower = name.toLowerCase();
  if (/pizza|cater|snack|coffee|food|lunch|refreshment|domino|swiggy/.test(lower)) {
    return 'Food & Refreshments';
  }
  if (/print|banner|flex|poster|badge|lanyard|stationery/.test(lower)) {
    return 'Printing & Stationery';
  }
  if (/arduino|sensor|esp32|hardware|cable|led|kit|robot|mic|audio/.test(lower)) {
    return 'Equipment & Hardware';
  }
  if (/aws|cloud|domain|vercel|software|license|figma/.test(lower)) {
    return 'Software & Cloud';
  }
  if (/sound|stage|tent|chair|hall|venue|logistics/.test(lower)) {
    return 'Venue & Logistics';
  }
  if (/uber|ola|metro|cab|travel|bus|train/.test(lower)) {
    return 'Travel & Transport';
  }
  if (/trophy|prize|speaker|memento|gift/.test(lower)) {
    return 'Speakers & Prizes';
  }
  return 'Other';
}

function inferVendorFromCategory(cat: ExpenseCategory, fileName: string): string {
  const lower = fileName.toLowerCase();
  if (lower.includes('domino')) return "Domino's Pizza Campus Plaza";
  if (lower.includes('amazon')) return 'Amazon Retail India Pvt Ltd';
  if (lower.includes('print')) return 'PrintCraft Digital Solutions';
  if (lower.includes('robu')) return 'Robu.in Robotics Components';
  switch (cat) {
    case 'Food & Refreshments':
      return 'Campus Feast Catering Co.';
    case 'Printing & Stationery':
      return 'PrintCraft Digital Solutions';
    case 'Equipment & Hardware':
      return 'Robu.in Robotics Components';
    case 'Software & Cloud':
      return 'AWS Cloud Billing India';
    case 'Venue & Logistics':
      return 'Apex Event Sound & Stage';
    case 'Speakers & Prizes':
      return 'Crest Trophies & Mementos';
    case 'Travel & Transport':
      return 'Metro Fleet Transit';
    default:
      return 'Campus General Suppliers';
  }
}

function simulateLocalBedrockExtraction(params: {
  fileBytes: Buffer;
  mimeType: 'image/jpeg' | 'image/png' | 'application/pdf';
  fileName: string;
  claimedAmount?: number;
  expenseDate?: string;
  event?: EventBudget;
}): AiReceiptExtraction {
  const lower = params.fileName.toLowerCase();
  const category = inferCategoryFromFilename(params.fileName);
  const vendorName = inferVendorFromCategory(category, params.fileName);

  // Check if file text embeds JSON or structured amount hints (great for SVG/text invoices)
  const textSnippet = params.fileBytes.subarray(0, 4096).toString('utf8');
  const totalMatch = textSnippet.match(/TOTAL[:\s₹INR]*([0-9]+(?:\.[0-9]{1,2})?)/i);

  const baseTotal =
    totalMatch?.[1]
      ? Number(totalMatch[1])
      : params.claimedAmount && params.claimedAmount > 0
        ? params.claimedAmount
        : 1650;

  // Simulate mismatch if filename explicitly asks to test anomaly detection
  const extractedTotal = lower.includes('mismatch') ? Math.round(baseTotal * 0.78) : baseTotal;
  const taxAmount = Math.round(extractedTotal * 0.1525 * 100) / 100;
  const subTotal = Math.round((extractedTotal - taxAmount) * 100) / 100;

  const invoiceDate =
    params.expenseDate ??
    params.event?.startDate ??
    new Date().toISOString().slice(0, 10);

  const anomalies: AiAnomaly[] = [];
  let confidenceScore = 0.96;

  if (lower.includes('blur') || params.fileBytes.length < 250) {
    confidenceScore = 0.61;
    anomalies.push({
      code: 'LOW_LEGIBILITY',
      severity: 'WARNING',
      message: 'Receipt image contrast or resolution is low; manual line-item verification advised.',
    });
  }

  if (lower.includes('personal') || lower.includes('alcohol')) {
    anomalies.push({
      code: 'SUSPICIOUS_ITEM',
      severity: 'CRITICAL',
      message: 'Detected potentially non-club/personal line item ("Beverage/Personal Misc"). Requires justification.',
    });
  }

  if (params.claimedAmount !== undefined && Math.abs(extractedTotal - params.claimedAmount) > 1) {
    anomalies.push({
      code: 'AMOUNT_MISMATCH',
      severity: 'CRITICAL',
      message: `Receipt shows INR ${extractedTotal.toFixed(2)}, whereas claim specifies INR ${params.claimedAmount.toFixed(2)}.`,
    });
  }

  const invoiceNum = `INV-${new Date().getFullYear()}-${String((params.fileBytes.length % 8999) + 1000)}`;

  return {
    vendorName,
    invoiceDate,
    invoiceNumber: invoiceNum,
    lineItems: [
      {
        description: `${category} — Primary Event Supply`,
        quantity: 1,
        unitPrice: Math.round(subTotal * 0.75 * 100) / 100,
        totalPrice: Math.round(subTotal * 0.75 * 100) / 100,
      },
      {
        description: 'Packaging / Logistics & Handling',
        quantity: 1,
        unitPrice: Math.round(subTotal * 0.25 * 100) / 100,
        totalPrice: Math.round(subTotal * 0.25 * 100) / 100,
      },
    ],
    taxAmount,
    totalAmount: extractedTotal,
    category,
    confidenceScore,
    anomalies,
    summaryNote: `Bedrock Converse (${params.mimeType}) extracted ${vendorName} invoice ${invoiceNum} totaling INR ${extractedTotal.toFixed(2)} with ${(confidenceScore * 100).toFixed(0)}% confidence.`,
    modelUsed: 'anthropic.claude-3-5-sonnet-20241022-v2:0 (local-sim)',
    analyzedAt: new Date().toISOString(),
  };
}

export async function generateExecutiveReportSummary(params: {
  event: EventBudget;
  approvedTotal: number;
  reimbursedTotal: number;
  claimCount: number;
  categoryBreakdown: SpendReport['categoryBreakdown'];
}): Promise<string> {
  const modelId = process.env.BEDROCK_MODEL_ID ?? 'anthropic.claude-3-5-sonnet-20241022-v2:0';

  if (process.env.APP_MODE === 'aws' && bedrockClient) {
    try {
      const prompt = `Write a concise 3-sentence executive financial summary for a university club post-event spend report.
Event: ${params.event.name} (${params.event.startDate} to ${params.event.endDate})
Allocated Budget: INR ${params.event.allocatedBudget}
Approved Spend (strictly approved bills only): INR ${params.approvedTotal} across ${params.claimCount} claims
Offline Reimbursed Settled: INR ${params.reimbursedTotal}
Top Categories: ${params.categoryBreakdown.map((c) => `${c.category}: INR ${c.amount} (${c.sharePct}%)`).join(', ')}
Keep it formal, factual, and audit-ready.`;

      const response = await bedrockClient.send(
        new ConverseCommand({
          modelId,
          messages: [{ role: 'user', content: [{ text: prompt }] }],
          inferenceConfig: { maxTokens: 300, temperature: 0.2 },
        })
      );
      const txt = response.output?.message?.content?.find((b) => 'text' in b)?.text?.trim();
      if (txt) return txt;
    } catch (err) {
      logger.warn('Bedrock summary fallback triggered', { error: String(err) });
    }
  }

  const variance = params.event.allocatedBudget - params.approvedTotal;
  const utilPct = ((params.approvedTotal / Math.max(params.event.allocatedBudget, 1)) * 100).toFixed(1);
  const topCat = params.categoryBreakdown[0];
  return `${params.event.name} recorded INR ${params.approvedTotal.toLocaleString('en-IN')} in strictly approved expenses across ${params.claimCount} verified claims, representing ${utilPct}% of the INR ${params.event.allocatedBudget.toLocaleString('en-IN')} allocated budget (${variance >= 0 ? `under budget by INR ${variance.toLocaleString('en-IN')}` : `over budget by INR ${Math.abs(variance).toLocaleString('en-IN')}`}). ${topCat ? `The largest expenditure category was ${topCat.category} at INR ${topCat.amount.toLocaleString('en-IN')} (${topCat.sharePct}% of approved spend).` : ''} Of the approved total, INR ${params.reimbursedTotal.toLocaleString('en-IN')} has been settled offline and cryptographically anchored to the immutable club audit chain.`;
}
