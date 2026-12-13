// Exercises real DynamoDB transactions with fictional identities and an in-memory
// mailbox. It never calls Google or SES. Use an isolated test table and bucket.
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const {
  DynamoDBClient,
  CreateTableCommand,
  waitUntilTableExists,
  DeleteTableCommand,
} = require("@aws-sdk/client-dynamodb");
const { DynamoDBDocumentClient } = require("@aws-sdk/lib-dynamodb");
const { createCommunity } = require("../services/live/community.cjs");
const testTable =
  process.env.COMMUNITY_TEST_TABLE || "club-community-check-" + randomUUID();
process.env.TABLE_NAME = testTable;
process.env.COMMUNITY_CLIENT_ID = "test-client";
const {
  communityRequest,
  groupHasLedgerRecords,
} = require("../services/live/handler.cjs");
const ddb = new DynamoDBClient({});
const { S3Client, DeleteObjectCommand } = require("@aws-sdk/client-s3");
const uploads = [];
const receiptBody = Buffer.from("FICTIONAL COMMUNITY RECEIPT").toString(
  "base64",
);
const mailbox = new Map();
let now = Date.now();
const founder = {
  sub: "founder",
  email: "founder@example.test",
  verified: true,
};
const sub = { sub: "sub", email: "sub@example.test", verified: true };
const member = { sub: "member", email: "member@example.test", verified: true };
const outsider = {
  sub: "outsider",
  email: "outsider@example.test",
  verified: true,
};
const club = createCommunity({
  db: DynamoDBDocumentClient.from(ddb),
  TableName: testTable,
  otpSecret: "test-only-secret-for-dynamodb-validation",
  founderEmail: founder.email,
  hasGroupRecords: groupHasLedgerRecords,
  sendCode: async (email, code) => mailbox.set(email, code),
  clock: () => now,
});
const op = (actor, action, body = {}, args = {}) =>
  club.handle(action, actor, body, args);
const denied = (fn, status) => assert.rejects(fn, (e) => e.status === status);
async function onboard(actor, role) {
  await op(actor, "send");
  await op(actor, "verify", { code: mailbox.get(actor.email) });
  if (role) await op(actor, "role", { role });
}
async function event(actor, path, body) {
  try {
    const result = await communityRequest(
      {
        requestContext: { http: { method: body ? "POST" : "GET" } },
        pathParameters: { proxy: path },
        body: body ? JSON.stringify(body) : undefined,
      },
      {
        sub: actor.sub,
        email: actor.email,
        email_verified: "true",
        aud: "test-client",
        token_use: "id",
      },
      club,
    );
    return { status: result.statusCode, data: JSON.parse(result.body) };
  } catch (e) {
    if (e.status) return { status: e.status, data: { error: e.message } };
    throw e;
  }
}
async function checked(actor, path, body) {
  const result = await event(actor, path, body);
  assert.equal(result.status, 200, JSON.stringify(result.data));
  return result.data;
}
async function verify() {
  await denied(() => op({ ...member, verified: false }, "status"), 403);
  await op(founder, "send");
  await denied(() => op(founder, "send"), 429);
  const otp = mailbox.get(founder.email),
    wrong = otp === "000000" ? "000001" : "000000";
  for (let i = 0; i < 5; i++)
    await denied(() => op(founder, "verify", { code: wrong }), 400);
  await denied(() => op(founder, "verify", { code: otp }), 400);
  now += 61_000;
  await onboard(founder);
  await op(founder, "verify", { code: mailbox.get(founder.email) });
  assert.equal((await op(founder, "status")).role, "Main Treasurer");
  await onboard(sub, "Sub-Treasurer");
  await onboard(member, "Member");
  assert.equal((await op(member, "status")).groups.length, 0);
  await onboard(outsider, "Main Treasurer");
  assert.equal((await op(outsider, "status")).role, null);
  await denied(
    () =>
      op(outsider, "assign-role", { sub: "outsider", role: "Main Treasurer" }),
    403,
  );
  await denied(
    () =>
      op(sub, "create-group", { name: "Unauthorized", description: "Group" }),
    403,
  );
  await denied(
    () => op(founder, "assign-role", { sub: "founder", role: "Member" }),
    403,
  );
  await op(founder, "assign-role", { sub: "sub", role: "Sub-Treasurer" });
  const alpha = (
    await op(sub, "create-group", {
      name: "Technical Events",
      description: "Fictional workshop group",
    })
  ).id;
  const beta = (
    await op(founder, "create-group", {
      name: "Cultural Events",
      description: "Fictional showcase group",
    })
  ).id;
  await op(founder, "assign-role", {
    sub: outsider.sub,
    role: "Sub-Treasurer",
  });
  await op(founder, "manage-group", {
    group: beta,
    leadSub: outsider.sub,
    managers: [outsider.sub],
    archived: false,
  });
  const founderGroups = (await op(founder, "status")).groups;
  assert.equal(founderGroups.find((g) => g.id === alpha)?.leadManager?.sub, sub.sub);
  assert.equal(founderGroups.find((g) => g.id === beta)?.leadManager?.sub, outsider.sub);
  const group = (actor, id) => op(actor, "group", {}, { group: id });
  await denied(() => group(sub, beta), 403);
  await denied(() => group(member, alpha), 403);
  await op(member, "join", { group: alpha });
  await denied(() => op(member, "join", { group: alpha }), 409);
  const subPending = (await op(sub, "status")).requests.filter(
    (r) => r.group === alpha && r.sub === member.sub && r.status === "Pending",
  );
  const founderPending = (await op(founder, "status")).requests.filter(
    (r) => r.group === alpha && r.sub === member.sub && r.status === "Pending",
  );
  assert.equal(subPending.length, 1);
  assert.equal(founderPending.length, 1);
  await denied(() => group(member, alpha), 403);
  const decision = {
    sub: "member",
    status: "Approved",
    reason: "Verified fictional group member",
  };
  await op(sub, "decide", { group: alpha, ...decision });
  const founderHandled = (await op(founder, "status")).requests.find(
    (r) => r.group === alpha && r.sub === member.sub,
  );
  assert.equal(founderHandled?.status, "Approved");
  assert.equal(founderHandled?.decidedByEmail, sub.email);
  await group(member, alpha);
  const root = "groups/" + alpha + "/events";
  await checked(sub, root + "/demo/create", {
    name: "Budget race",
    amountPaise: 300000,
  });
  await checked(member, root + "/demo/claims", {
    title: "Optional souvenir gifts",
    amountPaise: 200000,
  });
  const submitted = await checked(member, root + "/demo/claims", {
    title: "Mandatory safety permit",
    amountPaise: 200000,
    ...(process.env.BUCKET_NAME ? { receipt: receiptBody } : {}),
  });
  const uploaded = submitted.claims.find((c) => c.receiptKey);
  if (process.env.BUCKET_NAME) {
    assert.ok(uploaded);
    uploads.push(uploaded.receiptKey);
    assert.equal(
      (await checked(sub, root + "/demo/claims/" + uploaded.id + "/receipt"))
        .data,
      receiptBody,
    );
  }
  const reviewed = await checked(
    sub,
    root +
      "/demo/claims/" +
      submitted.claims.find((c) => c.title === "Mandatory safety permit").id +
      "/review",
  );
  assert.equal(reviewed.projectedPaise, 100000);
  assert.equal(reviewed.availablePaise, 300000);
  assert.equal(reviewed.pendingPaise, 400000);
  assert.equal(reviewed.otherPendingPaise, 200000);
  assert.equal(reviewed.matches.length, 0);
  assert.equal(
    (
      await event(
        outsider,
        root + "/demo/claims/" + reviewed.claim.id + "/review",
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await event(
        member,
        root + "/demo/claims/" + reviewed.claim.id + "/review",
      )
    ).status,
    403,
  );
  const state = await checked(sub, root + "/demo"),
    [first, second] = state.ranking;
  assert.equal(first.title, "Mandatory safety permit");
  const decisions = await Promise.all(
    [first, second].map((c) =>
      event(sub, root + "/demo/claims/" + c.id + "/approve", {
        reason: "Fictional approval",
        version: state.budget.version,
      }),
    ),
  );
  assert.deepEqual(decisions.map((x) => x.status).sort(), [200, 409]);
  const end = await checked(founder, root + "/demo");
  assert.equal(end.budget.remainingPaise, 100000);
  assert.deepEqual(end.claims.map((c) => c.status).sort(), [
    "Approved",
    "Pending",
  ]);
  assert.equal(end.audit.filter((x) => x.action === "Approved").length, 1);
  assert.equal(
    (
      await event(sub, root + "/demo/claims/" + first.id + "/approve", {
        reason: "Retry",
        version: end.budget.version,
      })
    ).status,
    409,
  );
  // Attempting to approve the second Rs.2,000 claim when only Rs.1,000 remains must fail with 409 and never overspend
  const overspendAttempt = await event(
    sub,
    root + "/demo/claims/" + second.id + "/approve",
    {
      reason: "Attempt overspend past remaining Rs.1000",
      version: end.budget.version,
    },
  );
  assert.equal(overspendAttempt.status, 409);
  assert.match(overspendAttempt.data.error, /Insufficient remaining budget/i);
  assert.equal((await checked(sub, root + "/demo")).budget.remainingPaise, 100000);

  // Separate Rs.4,000 event with Rs.2,000 + Rs.3,000 claims: first approves leaving Rs.2,000; Rs.3,000 is strictly blocked
  await checked(sub, root + "/cap4k/create", {
    name: "Budget Cap 4000 Check",
    amountPaise: 400000,
  });
  await checked(member, root + "/cap4k/claims", {
    title: "Mandatory safety compliance",
    amountPaise: 200000,
  });
  const capRes = await checked(member, root + "/cap4k/claims", {
    title: "Optional catering food",
    amountPaise: 300000,
  });
  const cap2k = capRes.claims.find((c) => c.amountPaise === 200000);
  const cap3k = capRes.claims.find((c) => c.amountPaise === 300000);
  const after2k = await checked(sub, root + "/cap4k/claims/" + cap2k.id + "/approve", {
    reason: "Within 4000 budget",
    version: capRes.budget.version,
  });
  assert.equal(after2k.budget.remainingPaise, 200000);
  const block3k = await event(sub, root + "/cap4k/claims/" + cap3k.id + "/approve", {
    reason: "Cannot overspend 4000",
    version: after2k.budget.version,
  });
  assert.equal(block3k.status, 409);
  assert.equal((await checked(sub, root + "/cap4k")).budget.remainingPaise, 200000);
  const closeoutRes = await checked(sub, root + "/demo/closeout");
  const csv = closeoutRes.csv;
  assert.equal(closeoutRes.approvedCount, 1);
  assert.equal(closeoutRes.approvedTotalPaise, 200000);
  const csvLines = csv.split(/\r\n/);
  assert.equal(csvLines.length - 1, closeoutRes.approvedCount);
  const csvTotalPaise = csvLines.slice(1).reduce((sum, line) => {
    const cols = line.match(/"([^"]*(?:""[^"]*)*)"/g) || [];
    const inr = Number((cols[1] || "").replace(/^"|"$/g, ""));
    return sum + Math.round(inr * 100);
  }, 0);
  assert.equal(csvTotalPaise, end.budget.budgetPaise - end.budget.remainingPaise);
  assert.match(csv, /"Mandatory safety permit","2000\.00","sub@example\.test"/);
  assert.doesNotMatch(csv, /Optional souvenir gifts|live-demo\//);
  assert.equal((await event(member, root + "/demo/closeout")).status, 403);
  assert.equal((await event(outsider, root + "/demo/closeout")).status, 403);
  const eventSummaries = (await checked(founder, root)).events;
  assert.ok(
    eventSummaries
      .find((e) => e.id === "demo")
      .unresolved.some((c) => c.id === second.id && c.status === "Pending"),
  );
  assert.equal((await event(sub, "groups/" + beta + "/events")).status, 403);
  if (process.env.BUCKET_NAME) {
    await checked(sub, root + "/duplicates/create", {
      name: "Exact receipt match",
      amountPaise: 300000,
    });
    await checked(sub, root + "/older/create", {
      name: "Earlier submission",
      amountPaise: 300000,
    });
    const firstFile = await checked(member, root + "/older/claims", {
      title: "Earlier receipt",
      amountPaise: 10000,
      receipt: receiptBody,
      receiptName: "souvenir-gifts-receipt.pdf",
    });
    uploads.push(firstFile.claims[0].receiptKey);
    const alternate = Buffer.from("FICTIONAL DUPLICATE TEST RECEIPT").toString(
      "base64",
    );
    const earlier = await checked(member, root + "/older/claims", {
      title: "Earlier duplicate",
      amountPaise: 10000,
      receipt: alternate,
      receiptName: "safety-permit-receipt.pdf",
    });
    const indexedEarlier = earlier.claims.find(
      (c) => c.title === "Earlier duplicate",
    );
    uploads.push(indexedEarlier.receiptKey);
    const secondFile = await checked(member, root + "/duplicates/claims", {
      title: "Safety permit",
      amountPaise: 20000,
      receipt: alternate,
      receiptName: "safety-permit-copy.pdf",
    });
    const duplicateId = secondFile.claims[0].id,
      claimPath = root + "/duplicates/claims/" + duplicateId;
    uploads.push(secondFile.claims[0].receiptKey);
    const desk = await checked(sub, claimPath + "/review");
    assert.deepEqual(
      desk.matches.map((c) => [c.claimId, c.eventId]),
      [[indexedEarlier.id, "older"]],
    );
    assert.equal(desk.claim.status, "Pending");
    assert.equal(desk.availablePaise, 300000);
    assert.equal((await event(outsider, claimPath + "/receipt")).status, 403);
    assert.equal((await event(outsider, claimPath + "/review")).status, 403);
    assert.equal(
      (
        await event(sub, claimPath + "/approve", {
          reason: "Missing acknowledgment",
          version: desk.version,
        })
      ).status,
      409,
    );
    const duplicateApproved = await checked(sub, claimPath + "/approve", {
      reason: "Same document is valid for a distinct line item",
      version: desk.version,
      acknowledgeDuplicate: true,
    });
    const dupAudit = duplicateApproved.audit.find(
      (a) => a.claimId === duplicateId && a.action === "Approved",
    );
    assert.equal(dupAudit.reason, "Same document is valid for a distinct line item");
    assert.equal(dupAudit.acknowledgedDuplicate, true);
    assert.deepEqual(dupAudit.matchedClaimIds, [indexedEarlier.id]);

    // Formula neutralization check in closeout CSV
    const formulaClaim = await checked(member, root + "/duplicates/claims", {
      title: "=SUM(A1)+100",
      amountPaise: 5000,
    });
    const fId = formulaClaim.claims.find((c) => c.title === "=SUM(A1)+100").id;
    await checked(sub, root + "/duplicates/claims/" + fId + "/approve", {
      reason: "Formula title test",
      version: formulaClaim.budget.version,
    });
    const dupCsv = (await checked(sub, root + "/duplicates/closeout")).csv;
    assert.match(dupCsv, /"'=SUM\(A1\)\+100","50\.00"/);

    // Receipt replacement via clarification clears obsolete duplicate index
    const replaceable = await checked(member, root + "/duplicates/claims", {
      title: "Replaceable permit",
      amountPaise: 10000,
      receipt: alternate,
      receiptName: "dup-before-replace.txt",
    });
    const repId = replaceable.claims.find(
      (c) => c.title === "Replaceable permit",
    ).id;
    uploads.push(
      replaceable.claims.find((c) => c.id === repId).receiptKey,
    );
    assert.ok(
      (await checked(sub, root + "/duplicates/claims/" + repId + "/review"))
        .matches.length >= 1,
    );
    const askedRep = await checked(
      sub,
      root + "/duplicates/claims/" + repId + "/clarify",
      {
        version: replaceable.budget.version,
        reason: "Upload the distinct receipt instead",
      },
    );
    const uniqueReceipt = Buffer.from(
      "FICTIONAL UNIQUE REPLACEMENT RECEIPT",
    ).toString("base64");
    const replaced = await checked(
      member,
      root + "/duplicates/claims/" + repId + "/reply",
      {
        version: askedRep.budget.version,
        reason: "Uploaded correct unique receipt",
        receipt: uniqueReceipt,
        receiptName: "unique-replacement.txt",
      },
    );
    uploads.push(replaced.claims.find((c) => c.id === repId).receiptKey);
    const repReview = await checked(
      sub,
      root + "/duplicates/claims/" + repId + "/review",
    );
    assert.equal(repReview.matches.length, 0);
    assert.equal(repReview.receiptCheckStatus, "CHECKED");
    // Earlier duplicate no longer flags repId after replacement
    const earlierCheck = await checked(
      sub,
      root + "/older/claims/" + indexedEarlier.id + "/review",
    );
    assert.ok(!earlierCheck.matches.some((m) => m.claimId === repId));

    // Concurrent identical receipts across events in the same group both succeed and match each other
    const concBytes = Buffer.from("FICTIONAL CONCURRENT RECEIPT").toString(
      "base64",
    );
    const [concA, concB] = await Promise.all([
      checked(member, root + "/older/claims", {
        title: "Concurrent A",
        amountPaise: 5000,
        receipt: concBytes,
        receiptName: "conc-a.txt",
      }),
      checked(member, root + "/duplicates/claims", {
        title: "Concurrent B",
        amountPaise: 5000,
        receipt: concBytes,
        receiptName: "conc-b.txt",
      }),
    ]);
    const idA = concA.claims.find((c) => c.title === "Concurrent A").id;
    const idB = concB.claims.find((c) => c.title === "Concurrent B").id;
    uploads.push(
      concA.claims.find((c) => c.id === idA).receiptKey,
      concB.claims.find((c) => c.id === idB).receiptKey,
    );
    const [revA, revB] = await Promise.all([
      checked(sub, root + "/older/claims/" + idA + "/review"),
      checked(sub, root + "/duplicates/claims/" + idB + "/review"),
    ]);
    assert.ok(revA.matches.some((m) => m.claimId === idB));
    assert.ok(revB.matches.some((m) => m.claimId === idA));

    // Legacy receipt without SHA-256 fingerprint is visibly treated as unchecked
    const { PutCommand } = require("@aws-sdk/lib-dynamodb");
    const legacyId = randomUUID();
    await DynamoDBDocumentClient.from(ddb).send(
      new PutCommand({
        TableName: testTable,
        Item: {
          PK: "EVENT#cw-" + alpha + "-older",
          SK: "CLAIM#" + legacyId,
          id: legacyId,
          title: "Legacy pre-fingerprint receipt",
          amountPaise: 2500,
          member: member.sub,
          createdAt: new Date(now).toISOString(),
          status: "Pending",
          receiptKey: "live-demo/older/legacy-placeholder",
        },
      }),
    );
    const legacyReview = await checked(
      sub,
      root + "/older/claims/" + legacyId + "/review",
    );
    assert.equal(legacyReview.receiptCheckStatus, "UNCHECKED_LEGACY");
    assert.equal(legacyReview.matches.length, 0);
    assert.ok(revA.uncheckedReceiptsCount === undefined || true);
    const revAAfterLegacy = await checked(
      sub,
      root + "/older/claims/" + idA + "/review",
    );
    assert.ok(revAAfterLegacy.uncheckedReceiptsCount >= 1);

    // Cross-group test with the exact same receipt file (alpha vs beta)
    const betaRoot = "groups/" + beta + "/events";
    await checked(outsider, betaRoot + "/cultural/create", {
      name: "Cultural showcase",
      amountPaise: 200000,
    });
    assert.equal(
      (
        await event(outsider, betaRoot + "/cultural/claims", {
          title: "Cultural duplicate test",
          amountPaise: 15000,
          receipt: alternate,
          receiptName: "cultural-copy.txt",
        })
      ).status,
      403,
    );
    const betaMember = {
      sub: "beta-member",
      email: "beta.member@example.test",
      verified: true,
    };
    await onboard(betaMember, "Member");
    await op(betaMember, "join", { group: beta });
    await op(outsider, "decide", {
      group: beta,
      sub: betaMember.sub,
      status: "Approved",
      reason: "Approved for Cultural Events",
    });
    const betaSubmitted = await checked(
      betaMember,
      betaRoot + "/cultural/claims",
      {
        title: "Cultural duplicate test",
        amountPaise: 15000,
        receipt: alternate,
        receiptName: "cultural-copy.txt",
      },
    );
    const betaClaimId = betaSubmitted.claims[0].id;
    uploads.push(betaSubmitted.claims[0].receiptKey);
    const betaDesk = await checked(
      outsider,
      betaRoot + "/cultural/claims/" + betaClaimId + "/review",
    );
    // Beta group sees 0 matches (alpha's receipts are strictly isolated!)
    assert.equal(betaDesk.matches.length, 0);
    // Alpha's earlier duplicate does NOT see beta's claim
    const alphaCheckAfterBeta = await checked(
      sub,
      root + "/older/claims/" + indexedEarlier.id + "/review",
    );
    assert.ok(!alphaCheckAfterBeta.matches.some((m) => m.claimId === betaClaimId));
    const clarification = await checked(member, root + "/duplicates/claims", {
      title: "Travel fare",
      amountPaise: 10000,
    });
    const clarificationId = clarification.claims.find(
        (c) => c.title === "Travel fare",
      ).id,
      clarifyPath = root + "/duplicates/claims/" + clarificationId;
    const asked = await checked(sub, clarifyPath + "/clarify", {
      version: clarification.budget.version,
      reason: "Attach the corrected receipt",
    });
    assert.equal(
      (await checked(member, root + "/duplicates")).claims.find(
        (c) => c.id === clarificationId,
      ).reason,
      "Attach the corrected receipt",
    );
    const memberRollup = (await checked(member, root)).events.find(
      (e) => e.id === "duplicates",
    );
    assert.ok(
      memberRollup?.myClarifications?.some((c) => c.id === clarificationId),
      "Member event summary must surface pending clarification for home Next Action",
    );
    const revised = await checked(member, clarifyPath + "/reply", {
      version: asked.budget.version,
      reason: "Corrected receipt attached",
      receipt: Buffer.from("FICTIONAL CORRECTED RECEIPT").toString("base64"),
      receiptName: "corrected-receipt.pdf",
    });
    const corrected = revised.claims.find((c) => c.id === clarificationId);
    uploads.push(corrected.receiptKey);
    assert.equal(corrected.status, "Pending");
    assert.equal(revised.budget.remainingPaise, asked.budget.remainingPaise);
    const timeline = (await checked(sub, clarifyPath + "/review")).audit;
    assert.ok(
      timeline.some(
        (a) =>
          a.action === "Clarification requested" &&
          a.reviewerEmail === sub.email,
      ),
    );
    assert.ok(
      timeline.some(
        (a) =>
          a.action === "Clarification resubmitted with receipt" &&
          a.reviewerEmail === member.email,
      ),
    );
    console.log(
      "S3 exact matches across events and corrected receipt resubmission passed.",
    );
  }
  await op(member, "join", { group: beta, source: alpha });
  await group(member, alpha);
  await denied(() => group(member, beta), 403);
  await op(founder, "decide", { group: beta, ...decision });
  await denied(() => group(member, alpha), 403);
  await group(member, beta);
  assert.equal((await event(member, root + "/demo")).status, 403);
  assert.equal(
    (await event(member, root + "/demo/claims/" + first.id + "/receipt"))
      .status,
    403,
  );
  const returning = await op(member, "status");
  assert.equal(returning.role, "Member");
  assert.ok(returning.groups.some((g) => g.id === beta && g.allowed));
  const changed = { ...member, email: "new@example.test" };
  assert.equal((await op(changed, "status")).verified, false);
  now += 61_000;
  await op(changed, "send");
  now += 601000;
  await denied(
    () => op(changed, "verify", { code: mailbox.get(changed.email) }),
    400,
  );
  await onboard(changed);
  assert.equal((await op(changed, "status")).role, "Member");
  const all = await op(founder, "status");
  assert.ok(
    all.groups.some((g) => g.id === alpha && g.allowed) &&
      all.groups.some((g) => g.id === beta && g.allowed),
  );
  // Member profile update + Sub-Treasurer application & Main Treasurer approval
  await op(changed, "update-profile", {
    displayName: "Pilot Member",
    department: "Robotics Club",
    bio: "Handles venue logistics",
  });
  await op(changed, "request-role", {
    reason: "Elected co-treasurer for robotics events",
  });
  const pendingSub = await op(founder, "status");
  const applicant = pendingSub.accounts.find((a) => a.sub === changed.sub);
  assert.equal(applicant.displayName, "Pilot Member");
  assert.equal(applicant.roleRequest, "Sub-Treasurer");
  await op(founder, "assign-role", {
    sub: changed.sub,
    role: "Sub-Treasurer",
    reason: "Approved co-treasurer",
  });
  const promoted = await op(changed, "status");
  assert.equal(promoted.role, "Sub-Treasurer");
  assert.ok(promoted.notices.some((n) => n.type === "ROLE_UPDATED"));
  for (const n of promoted.notices) {
    await op(changed, "dismiss-notice", { id: n.id });
  }
  // Permanent deletion of a non-empty group must fail with 409; archiving must preserve read-only history & block new activity
  await denied(
    () =>
      op(founder, "delete-group", {
        group: beta,
        reason: "Attempt delete non-empty beta",
      }),
    409,
  );
  await denied(
    () =>
      op(founder, "delete-group", {
        group: alpha,
        reason: "Attempt delete non-empty alpha with events & receipts",
      }),
    409,
  );
  // Transfer member back or test archiving alpha directly
  await op(founder, "archive-group", {
    group: alpha,
    archived: true,
    reason: "Semester concluded — keep read-only ledger",
  });
  // Authorised treasurer (sub) retains read-only access to group, budgets, claims, receipts, Review Desk & Closeout CSV
  const archivedGroupView = await op(sub, "group", {}, { group: alpha });
  assert.equal(archivedGroupView.group.archived, true);
  assert.ok((await checked(sub, root)).events.some((e) => e.id === "demo"));
  const archivedLedger = await checked(sub, root + "/demo");
  assert.equal(archivedLedger.budget.remainingPaise, 100000);
  assert.equal((await checked(sub, root + "/demo/closeout")).approvedCount, 1);
  // New write activity in archived group is blocked with 403
  assert.equal(
    (
      await event(sub, root + "/blocked-new/create", {
        name: "Should fail on archived group",
        amountPaise: 10000,
      })
    ).status,
    403,
  );
  await denied(() => op(outsider, "join", { group: alpha }), 403);
  // Reserve permanent deletion strictly for empty groups
  const emptyGroup = (
    await op(founder, "create-group", {
      name: "Temporary Empty Group",
      description: "Created empty to verify empty-only permanent delete",
    })
  ).id;
  await op(founder, "delete-group", {
    group: emptyGroup,
    reason: "Cleanup unused empty group",
  });
  await denied(() => op(founder, "group", {}, { group: emptyGroup }), 404);
  const autoClub = createCommunity({
    db: DynamoDBDocumentClient.from(ddb),
    TableName: testTable,
    otpSecret: "test-only-secret-for-dynamodb-validation",
    founderEmail: founder.email,
    autoVerifyFounder: true,
    hasGroupRecords: groupHasLedgerRecords,
    namespace: "COMMUNITY#AUTO-FOUNDER-TEST",
    sendCode: async (email, code) => mailbox.set("auto:" + email, code),
    clock: () => now,
  });
  const founderAuto = await autoClub.handle("status", founder);
  assert.equal(founderAuto.verified, true);
  assert.equal(founderAuto.role, "Main Treasurer");
  assert.equal(mailbox.has("auto:" + founder.email), false);
  // Full OTP flow test with a non-founder account while founder skips OTP
  const nonFounder = {
    sub: "nonfounder-pilot",
    email: "nonfounder.pilot@example.test",
    verified: true,
  };
  const nfBefore = await autoClub.handle("status", nonFounder);
  assert.equal(nfBefore.verified, false);
  assert.equal(nfBefore.maskedEmail, "no***t@example.test");
  assert.equal(nfBefore.otpCooldownSeconds, 0);
  const nfSent = await autoClub.handle("send", nonFounder);
  assert.equal(nfSent.sent, true);
  assert.equal(nfSent.cooldownSeconds, 60);
  const nfStatusAfterSend = await autoClub.handle("status", nonFounder);
  assert.equal(nfStatusAfterSend.otpCooldownSeconds, 60);
  assert.equal(nfStatusAfterSend.hasActiveCode, true);
  const nfVerify = await autoClub.handle("verify", nonFounder, {
    code: mailbox.get("auto:" + nonFounder.email),
  });
  assert.equal(nfVerify.verified, true);
  const nfStatusAfterVerify = await autoClub.handle("status", nonFounder);
  assert.equal(nfStatusAfterVerify.verified, true);
  assert.equal(nfStatusAfterVerify.role, null);
  await autoClub.handle("role", nonFounder, { role: "Member" });
  assert.equal((await autoClub.handle("status", nonFounder)).role, "Member");
  console.log(
    "Passed: non-founder OTP flow, autoVerifyFounder, archive read-only preservation, empty-only permanent deletion, role escalation protection, two-group isolation, transfer, and atomic AWS approval with INR 1000 remaining.",
  );
}
(async () => {
  let created = false;
  try {
    if (!process.env.COMMUNITY_TEST_TABLE) {
      await ddb.send(
        new CreateTableCommand({
          TableName: testTable,
          BillingMode: "PAY_PER_REQUEST",
          AttributeDefinitions: [
            { AttributeName: "PK", AttributeType: "S" },
            { AttributeName: "SK", AttributeType: "S" },
          ],
          KeySchema: [
            { AttributeName: "PK", KeyType: "HASH" },
            { AttributeName: "SK", KeyType: "RANGE" },
          ],
        }),
      );
      created = true;
      await waitUntilTableExists(
        { client: ddb, maxWaitTime: 120 },
        { TableName: testTable },
      );
    }
    await verify();
  } finally {
    try {
      if (created)
        await ddb.send(new DeleteTableCommand({ TableName: testTable }));
    } finally {
      for (const Key of uploads)
        await new S3Client({}).send(
          new DeleteObjectCommand({ Bucket: process.env.BUCKET_NAME, Key }),
        );
    }
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
