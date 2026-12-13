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
const { communityRequest } = require("../services/live/handler.cjs");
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
      name: "Workshop",
      description: "Fictional workshop group",
    })
  ).id;
  const beta = (
    await op(founder, "create-group", {
      name: "Showcase",
      description: "Fictional showcase group",
    })
  ).id;
  const group = (actor, id) => op(actor, "group", {}, { group: id });
  await denied(() => group(sub, beta), 403);
  await denied(() => group(member, alpha), 403);
  await op(member, "join", { group: alpha });
  await denied(() => group(member, alpha), 403);
  const decision = {
    sub: "member",
    status: "Approved",
    reason: "Verified fictional group member",
  };
  await op(sub, "decide", { group: alpha, ...decision });
  await group(member, alpha);
  const root = "groups/" + alpha + "/events";
  await checked(sub, root + "/demo/create", {
    name: "Budget race",
    amountPaise: 300000,
  });
  await checked(member, root + "/demo/claims", {
    title: "Optional souvenirs",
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
  assert.equal((await event(sub, "groups/" + beta + "/events")).status, 403);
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
  console.log(
    "Passed: OTP attempt limit, throttling, expiry, re-verification, role escalation protection, two-group isolation, transfer, and atomic AWS approval with INR 1000 remaining.",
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
