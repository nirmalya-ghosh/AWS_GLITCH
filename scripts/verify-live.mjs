import { execFileSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
const region = "ap-southeast-2";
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
const [member, a, b, treasurer] = await Promise.all(
  ["member", "reviewer-a", "reviewer-b", "treasurer"].map((name) =>
    login(name, process.env["CLUB_" + name.toUpperCase().replace("-", "_")]),
  ),
);
const event = "policy-" + randomUUID();
async function call(id, path, token, body, expected = 200) {
  const response = await fetch(Api + "/events/" + id + path, {
    method: body ? "POST" : "GET",
    headers: {
      Authorization: "Bearer " + token,
      "Content-Type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const payload = await response.json();
  assert.equal(
    response.status,
    expected,
    path + " " + JSON.stringify(payload.error),
  );
  return payload;
}
if (process.argv.includes("--initialize-demo-access")) {
  for (const id of [
    "recording-16a9ac8a552c49869c70c3f58c54e012",
    "test-ac720c28-a76a-434e-8fb2-4ca8a27c16ce",
  ]) {
    const { budget } = await call(id, "", treasurer);
    if (budget.version === 0)
      await call(id, "/access", treasurer, {
        version: 0,
        members: ["member"],
        approvers: ["reviewer-a", "reviewer-b"],
      });
  }
}
const post = (path, token, data, expected) =>
  call(event, path, token, data, expected);
const get = () => call(event, "", treasurer);
let state = await post("/create", treasurer, {
  name: "Budget priority verification",
  amountPaise: 400000,
});
await call(event, "", member, undefined, 403);
await post("/access", treasurer, {
  version: state.budget.version,
  members: ["member"],
  approvers: ["reviewer-a"],
});
await call(event, "", b, undefined, 403);
const submit = (title) =>
  post("/claims", member, { title, amountPaise: 200000 });
await submit("Optional souvenir gifts");
await submit("Mandatory safety permit");
state = await get();
const [high, low] = state.ranking;
assert.equal(high.title, "Mandatory safety permit");
assert.ok(high.fund && low.fund);
const action = (id, op, t, why, v, expected) =>
  post("/claims/" + id + "/" + op, t, { version: v, reason: why }, expected);
await action(high.id, "approve", a, "Ready", state.budget.version, 403);
await action(low.id, "approve", treasurer, "Review", state.budget.version, 409);
state = await post("/budget", treasurer, {
  version: state.budget.version,
  amountPaise: 250000,
  reason: "Grant reduced",
});
assert.deepEqual(
  state.ranking.map((r) => r.fund),
  [true, false],
);
const portfolio = await call(event, "/portfolio", treasurer);
assert.ok(
  portfolio.ranking.some((r) => r.eventId === event && r.id === high.id),
);
await action(
  high.id,
  "approve",
  treasurer,
  "Stale screen",
  state.budget.version - 1,
  409,
);
state = await action(
  low.id,
  "clarify",
  a,
  "Provide vendor breakdown",
  state.budget.version,
);
assert.equal(
  (await call(event, "", member)).claims.find((c) => c.id === low.id).reason,
  "Provide vendor breakdown",
);
state = await action(
  low.id,
  "reply",
  member,
  "Breakdown supplied",
  state.budget.version,
);
state = await action(
  low.id,
  "reject",
  treasurer,
  "Optional expense exceeds reduced funding",
  state.budget.version,
);
assert.equal(
  (await call(event, "", member)).claims.find((c) => c.id === low.id).status,
  "Rejected",
);
const results = await Promise.allSettled(
  [1, 2].map(() =>
    action(
      high.id,
      "approve",
      treasurer,
      "Safety requirement verified",
      state.budget.version,
    ),
  ),
);
assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
state = await get();
assert.equal(state.budget.remainingPaise, 50000);
assert.equal(state.audit.filter((a) => a.action === "Approved").length, 1);
await post(
  "/budget",
  treasurer,
  { version: state.budget.version, amountPaise: 100000, reason: "Invalid cut" },
  400,
);
await post("/access", treasurer, {
  version: state.budget.version,
  members: [],
  approvers: [],
});
await call(event, "", member, undefined, 403);
await call(event, "", a, undefined, 403);
const evidence = {
  event,
  verifiedAt: new Date().toISOString(),
  checks: [
    "unassigned access denied",
    "approver cannot approve",
    "priority overrides arrival order",
    "budget cut replans",
    "portfolio includes event",
    "stale approval blocked",
    "clarification delivered and answered",
    "rejection visible to member",
    "one concurrent final approval",
    "cut below committed spend rejected",
    "revocation enforced",
  ],
  remainingPaise: 50000,
};
writeFileSync(
  "docs/priority-evidence.json",
  JSON.stringify(evidence, null, 2) + "\n",
);
console.log(evidence);
