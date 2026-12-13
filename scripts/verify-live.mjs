import { execFileSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  DynamoDBDocumentClient,
  PutCommand,
  QueryCommand,
} from "@aws-sdk/lib-dynamodb";
const region = "ap-southeast-2",
  TableName = "club-treasury";
const fallback = process.env.LOCALAPPDATA + "/Programs/Amazon/AWSCLIV2/aws.exe";
const cli = existsSync(fallback) ? fallback : "aws";
const aws = (...args) =>
  JSON.parse(
    execFileSync(cli, ["--profile", "codequest", "--region", region, ...args], {
      encoding: "utf8",
    }),
  );
const stack = aws(
  "cloudformation",
  "describe-stacks",
  "--stack-name",
  "club-treasury-live",
).Stacks[0];
const { Api, Client } = Object.fromEntries(
  stack.Outputs.map((o) => [o.OutputKey, o.OutputValue]),
);
const c = aws("configure", "export-credentials", "--format", "process");
const db = DynamoDBDocumentClient.from(
  new DynamoDBClient({
    region,
    credentials: {
      accessKeyId: c.AccessKeyId,
      secretAccessKey: c.SecretAccessKey,
      sessionToken: c.SessionToken,
    },
  }),
);
async function login(username, password) {
  const r = await fetch("https://cognito-idp." + region + ".amazonaws.com/", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-amz-json-1.1",
      "X-Amz-Target": "AWSCognitoIdentityProviderService.InitiateAuth",
    },
    body: JSON.stringify({
      AuthFlow: "USER_PASSWORD_AUTH",
      ClientId: Client,
      AuthParameters: { USERNAME: username, PASSWORD: password },
    }),
  });
  const d = await r.json();
  assert.ok(d.AuthenticationResult, "Cognito sign-in failed for " + username);
  return d.AuthenticationResult.AccessToken;
}
const [member, a, b] = await Promise.all([
  login("member", process.env.CLUB_MEMBER),
  login("reviewer-a", process.env.CLUB_REVIEWER_A),
  login("reviewer-b", process.env.CLUB_REVIEWER_B),
]);
const event = "test-" + randomUUID();
const call = async (id, path, token, body) => {
  const r = await fetch(Api + "/events/" + id + path, {
    method: body ? "POST" : "GET",
    headers: {
      ...(token ? { Authorization: "Bearer " + token } : {}),
      "Content-Type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, data: await r.json() };
};
async function seed(id) {
  await db.send(
    new PutCommand({
      TableName,
      Item: {
        PK: "EVENT#" + id,
        SK: "BUDGET",
        budgetPaise: 300000,
        remainingPaise: 300000,
      },
      ConditionExpression: "attribute_not_exists(PK)",
    }),
  );
  for (const title of ["Workshop supplies", "Stage materials"]) {
    const r = await call(id, "/claims", member, {
      title,
      amountPaise: 200000,
      receipt: Buffer.from("FICTIONAL DEMO: " + title + " INR 2000").toString(
        "base64",
      ),
    });
    assert.equal(r.status, 200, JSON.stringify(r.data));
  }
  return (await call(id, "", a)).data;
}
const start = await seed(event);
const ids = start.claims.map((c) => c.id);
const approve = (id, t) => call(event, "/claims/" + id + "/approve", t, {});
assert.equal((await approve(ids[0], member)).status, 403);
assert.equal((await approve(ids[0], null)).status, 401);
assert.equal(
  (await call(event, "/claims", member, { title: "Invalid", amountPaise: 0 }))
    .status,
  400,
);
assert.equal(
  (await call(event, "/claims/" + ids[0] + "/receipt", a)).status,
  200,
);
const outcomes = await Promise.all([approve(ids[0], a), approve(ids[1], b)]);
assert.deepEqual(
  outcomes.map((o) => o.status).sort(),
  [200, 409],
  JSON.stringify(outcomes),
);
const read = async () => (await call(event, "", a)).data;
const final = await read(),
  win = final.claims.find((c) => c.status === "Approved");
assert.deepEqual(final.claims.map((c) => c.status).sort(), [
  "Approved",
  "Pending",
]);
assert.equal(final.budget.remainingPaise, 100000);
assert.equal(final.audit.length, 1);
assert.equal(
  final.audit[0].approver,
  JSON.parse(
    Buffer.from((ids[0] === win.id ? a : b).split(".")[1], "base64url"),
  ).sub,
);
assert.equal((await approve(win.id, b)).status, 409);
const after = await read();
assert.deepEqual(after, final);
const direct = await db.send(
  new QueryCommand({
    TableName,
    KeyConditionExpression: "PK=:pk",
    ExpressionAttributeValues: { ":pk": "EVENT#" + event },
    ConsistentRead: true,
  }),
);
assert.equal(
  direct.Items.find((i) => i.SK === "BUDGET").remainingPaise,
  100000,
);
assert.equal(direct.Items.filter((i) => i.SK.startsWith("AUDIT#")).length, 1);
const recording = process.argv[2] || "recording-" + randomUUID();
const fresh = await seed(recording);
assert.equal(fresh.budget.remainingPaise, 300000);
assert.deepEqual(
  fresh.claims.map((c) => c.status),
  ["Pending", "Pending"],
);
const evidence = {
  testedAt: new Date().toISOString(),
  Api,
  TableName,
  event,
  recording,
  approvalResponses: outcomes.map((o) => ({
    status: o.status,
    error: o.data.error,
  })),
  remainingPaise: after.budget.remainingPaise,
  claims: after.claims.map(({ id, status }) => ({ id, status })),
  approvalAuditCount: after.audit.length,
  retryStatus: 409,
  retryStateUnchanged: true,
  consistentTableRead: true,
  receiptDownload: 200,
  memberApproval: 403,
  unauthenticatedApproval: 401,
};
writeFileSync(
  "docs/live-evidence.json",
  JSON.stringify(evidence, null, 2) + "\n",
);
console.log(JSON.stringify(evidence, null, 2));
