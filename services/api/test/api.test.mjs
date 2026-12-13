import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createLocalApiServer } from '../dist/local-server.js';

async function startTestServer() {
  const dir = mkdtempSync(join(tmpdir(), 'club-treasury-test-'));
  const { server } = createLocalApiServer({
    dataDir: dir,
    port: 0,
    baseUrl: 'http://127.0.0.1:0',
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  // Re-initialize with real port so presigned URLs resolve properly
  await new Promise((resolve) => server.close(resolve));
  const instance = createLocalApiServer({
    dataDir: dir,
    port: addr.port,
    baseUrl,
  });
  await new Promise((resolve) => instance.server.listen(addr.port, '127.0.0.1', resolve));

  return {
    baseUrl,
    close: async () => {
      await new Promise((resolve) => instance.server.close(resolve));
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

async function api(baseUrl, path, { method = 'GET', user = 'u-member-1', body } = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      'x-demo-user': user,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const data = await res.json();
  return { status: res.status, data };
}

test('full end-to-end lifecycle, guardrails, RBAC, PII isolation & hash chain', async () => {
  const srv = await startTestServer();
  try {
    // 1. Seeded overview & intact audit hash chain
    const ov = await api(srv.baseUrl, '/overview', { user: 'u-treasurer-1' });
    assert.equal(ov.status, 200);
    assert.equal(ov.data.auditIntegrity.valid, true);
    assert.equal(ov.data.events.length, 3);
    assert.equal(ov.data.claims.length, 6);

    // Ensure ZERO raw bank details leak in claims list
    const serializedClaims = JSON.stringify(ov.data.claims);
    assert.equal(serializedClaims.includes('50100492814821'), false);
    assert.equal(serializedClaims.includes('HDFC0001234'), false);

    // 2. RBAC blocks Member from creating events, approving claims, or revealing payout details
    const memberCreateEv = await api(srv.baseUrl, '/events', {
      method: 'POST',
      user: 'u-member-1',
      body: {
        name: 'Unauthorized Event',
        venue: 'Hall',
        startDate: '2026-12-20',
        endDate: '2026-12-21',
        allocatedBudget: 5000,
      },
    });
    assert.equal(memberCreateEv.status, 403);

    const memberApprove = await api(srv.baseUrl, '/claims/clm-1004/decision', {
      method: 'POST',
      user: 'u-member-1',
      body: { action: 'APPROVE', remark: 'Self approve attempt' },
    });
    assert.equal(memberApprove.status, 403);

    const facultyReveal = await api(srv.baseUrl, '/payout-details/reveal', {
      method: 'POST',
      user: 'u-faculty-1',
      body: { targetUserId: 'u-member-1', claimId: 'clm-1002', reason: 'Check bank' },
    });
    assert.equal(facultyReveal.status, 403);

    // 3. Receipt presigned PUT + Bedrock AI preview + Claim creation + Duplicate SHA-256 block
    const receiptBytes = Buffer.from(
      '<svg><text>Domino Pizza Campus TOTAL: INR 1550.00</text></svg>',
      'utf8'
    );
    const sha256 = createHash('sha256').update(receiptBytes).digest('hex');

    const presignRes = await api(srv.baseUrl, '/receipts/presign', {
      method: 'POST',
      user: 'u-member-1',
      body: {
        fileName: 'dominos-pizza-1550.png',
        mimeType: 'image/png',
        sizeBytes: receiptBytes.length,
        sha256,
      },
    });
    assert.equal(presignRes.status, 200);

    const putRes = await fetch(presignRes.data.uploadUrl, {
      method: 'PUT',
      headers: { 'Content-Type': 'image/png' },
      body: receiptBytes,
    });
    assert.equal(putRes.status, 200);

    const aiPreview = await api(srv.baseUrl, '/receipts/analyze-preview', {
      method: 'POST',
      user: 'u-member-1',
      body: {
        receiptKey: presignRes.data.receiptKey,
        fileName: 'dominos-pizza-1550.png',
        mimeType: 'image/png',
        eventId: 'evt-techfest',
      },
    });
    assert.equal(aiPreview.status, 200);
    assert.equal(aiPreview.data.totalAmount, 1550);
    assert.equal(aiPreview.data.category, 'Food & Refreshments');

    const createClaimRes = await api(srv.baseUrl, '/claims', {
      method: 'POST',
      user: 'u-member-1',
      body: {
        eventId: 'evt-techfest',
        title: 'TechSymposium Volunteer Lunch',
        category: 'Food & Refreshments',
        amount: 1550,
        expenseDate: '2026-12-18',
        vendorName: aiPreview.data.vendorName,
        invoiceNumber: aiPreview.data.invoiceNumber,
        receiptKey: presignRes.data.receiptKey,
        receiptFileName: 'dominos-pizza-1550.png',
        receiptMimeType: 'image/png',
        receiptSizeBytes: receiptBytes.length,
        receiptSha256: sha256,
      },
    });
    assert.equal(createClaimRes.status, 201);
    assert.equal(createClaimRes.data.claim.status, 'TREASURER_REVIEW');
    assert.equal(createClaimRes.data.claim.tier, 'TIER_1');

    // Duplicate upload of exact same SHA-256 is blocked with 409
    const dupPresign = await api(srv.baseUrl, '/receipts/presign', {
      method: 'POST',
      user: 'u-member-2',
      body: {
        fileName: 'reupload-pizza.png',
        mimeType: 'image/png',
        sizeBytes: receiptBytes.length,
        sha256,
      },
    });
    assert.equal(dupPresign.status, 409);

    // 4. Clarification loop: Member replies to clm-1005 -> moves to TREASURER_REVIEW
    const clarifyRes = await api(srv.baseUrl, '/claims/clm-1005/clarify', {
      method: 'POST',
      user: 'u-member-1',
      body: { message: 'Campus AV room console was under repair on Dec 5; attached memo.' },
    });
    assert.equal(clarifyRes.status, 200);
    assert.equal(clarifyRes.data.claim.status, 'TREASURER_REVIEW');

    // Treasurer approves Tier-2 clm-1005 -> forwards to FACULTY_APPROVAL
    const treasForward = await api(srv.baseUrl, '/claims/clm-1005/decision', {
      method: 'POST',
      user: 'u-treasurer-1',
      body: { action: 'APPROVE', remark: 'Reason verified, escalating to Faculty.' },
    });
    assert.equal(treasForward.status, 200);
    assert.equal(treasForward.data.claim.status, 'FACULTY_APPROVAL');

    // Faculty gives final sign-off on clm-1003
    const facApprove = await api(srv.baseUrl, '/claims/clm-1003/decision', {
      method: 'POST',
      user: 'u-faculty-1',
      body: { action: 'APPROVE', remark: 'IoT kits approved for hackathon.' },
    });
    assert.equal(facApprove.status, 200);
    assert.equal(facApprove.data.claim.status, 'APPROVED');

    // 5. Treasurer audited 30s payout reveal + offline payout recording on clm-1002
    const revealRes = await api(srv.baseUrl, '/payout-details/reveal', {
      method: 'POST',
      user: 'u-treasurer-1',
      body: {
        targetUserId: 'u-member-1',
        claimId: 'clm-1002',
        reason: 'Offline NEFT/UPI reimbursement settlement',
      },
    });
    assert.equal(revealRes.status, 200);
    assert.equal(revealRes.data.accountNumber, '50100492814821');
    assert.equal(revealRes.data.expiresInSeconds, 30);

    const recordPayout = await api(srv.baseUrl, '/claims/clm-1002/payout-record', {
      method: 'POST',
      user: 'u-treasurer-1',
      body: {
        payoutReference: 'UTR6349018824',
        payoutMethod: 'UPI_OFFLINE',
        settledAt: '2026-12-13',
        remark: 'Settled via club SBI UPI offline',
      },
    });
    assert.equal(recordPayout.status, 200);
    assert.equal(recordPayout.data.claim.status, 'REIMBURSED');
    assert.equal(recordPayout.data.claim.payoutReference, 'UTR••••8824');

    // 6. Post-event spend report strictly sums APPROVED + REIMBURSED claims
    const repRes = await api(srv.baseUrl, '/reports/generate', {
      method: 'POST',
      user: 'u-treasurer-1',
      body: { eventId: 'evt-hackcampus' },
    });
    assert.equal(repRes.status, 201);
    // HackCampus approved claims: clm-1001 (1450) + clm-1006 (14350) + newly approved clm-1003 (8400) = 24200
    assert.equal(repRes.data.report.totalApprovedAmount, 24200);
    assert.equal(repRes.data.report.approvedClaimCount, 3);

    // 7. Athena analytics & full hash chain integrity check
    const athenaRes = await api(srv.baseUrl, '/analytics/athena', {
      method: 'POST',
      user: 'u-faculty-1',
      body: { preset: 'SPEND_BY_CATEGORY' },
    });
    assert.equal(athenaRes.status, 200);
    assert.ok(athenaRes.data.rows.length >= 3);

    const auditRes = await api(srv.baseUrl, '/audit', { user: 'u-faculty-1' });
    assert.equal(auditRes.status, 200);
    assert.equal(auditRes.data.verification.valid, true);
    assert.ok(
      auditRes.data.entries.some((e) => e.action === 'PAYOUT_DETAILS_REVEALED')
    );
    assert.ok(
      auditRes.data.entries.some((e) => e.action === 'DUPLICATE_RECEIPT_BLOCKED')
    );
  } finally {
    await srv.close();
  }
});
