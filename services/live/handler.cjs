const { DynamoDBClient } = require("@aws-sdk/client-dynamodb");
const {
  DynamoDBDocumentClient,
  GetCommand,
  QueryCommand,
  ScanCommand,
  TransactWriteCommand,
} = require("@aws-sdk/lib-dynamodb");
const {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
} = require("@aws-sdk/client-s3");
const { randomUUID, createHash } = require("node:crypto");
const { createCommunity } = require("./community.cjs");
const { rankWork } = require("./priority.cjs");
const db = DynamoDBDocumentClient.from(new DynamoDBClient({})),
  s3 = new S3Client({});
const TableName = process.env.TABLE_NAME,
  Bucket = process.env.BUCKET_NAME;
const fail = (status, message) => {
  throw Object.assign(new Error(message), { status });
};
const reply = (statusCode, data) => ({
  statusCode,
  headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  body: JSON.stringify(data),
});
const cash = (n) => Number.isSafeInteger(n) && n >= 0 && n <= 999999999;
function note(s) {
  if (typeof s !== "string" || !s.trim() || s.length > 500)
    fail(400, "Enter a reason of 1-500 characters");
  return s.trim();
}
async function pages(Command, input) {
  let cursor;
  const rows = [];
  do {
    const page = await db.send(
      new Command({
        TableName,
        ...input,
        ExclusiveStartKey: cursor,
        ConsistentRead: true,
      }),
    );
    rows.push(...page.Items);
    cursor = page.LastEvaluatedKey;
  } while (cursor);
  return rows;
}
const eventRows = (PK) =>
  pages(QueryCommand, {
    KeyConditionExpression: "PK=:p",
    ExpressionAttributeValues: { ":p": PK },
  });
function roleFor(b, user) {
  if (user.groupRole) return b.groupId === user.group ? user.groupRole : "";
  if (user.groups.includes("Treasurer")) return "Treasurer";
  if (user.groups.includes("Approver") && b.approvers?.includes(user.name))
    return "Approver";
  if (user.groups.includes("Member") && b.members?.includes(user.name))
    return "Member";
  return "";
}
function view(rows, user) {
  const b = rows.find((r) => r.SK === "BUDGET");
  if (!b) fail(404, "Event unavailable");
  const role = roleFor(b, user);
  if (!role) fail(403, "This event has not been assigned to your account");
  const manager = role === "Treasurer",
    staff = role !== "Member";
  const claims = rows.filter(
    (r) => r.SK.startsWith("CLAIM#") && (staff || r.member === user.sub),
  );
  const audit = rows
    .filter(
      (r) =>
        r.SK.startsWith("AUDIT#") &&
        (staff || claims.some((c) => c.id === r.claimId)),
    )
    .sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  return {
    role,
    budget: {
      budgetPaise: b.budgetPaise,
      remainingPaise: b.remainingPaise,
      name: b.name || b.PK.slice(6),
      version: b.version || 0,
      ...(manager
        ? { members: b.members || [], approvers: b.approvers || [] }
        : {}),
    },
    claims,
    audit,
    ranking: staff ? rankWork(claims, b.remainingPaise) : [],
  };
}
const put = (Item) => ({
  Put: { TableName, Item, ConditionExpression: "attribute_not_exists(PK)" },
});
function isUnresolved(claim) {
  return (
    claim.status === "Pending" || claim.status === "Clarification requested"
  );
}
async function exactMatches(claim, group) {
  if (!claim.receiptSha256) return [];
  const matches = await pages(QueryCommand, {
    KeyConditionExpression: "PK=:group AND begins_with(SK,:hash)",
    ExpressionAttributeValues: {
      ":group": "RECEIPTS#" + group,
      ":hash": claim.receiptSha256 + "#",
    },
  });
  const byClaim = new Map();
  for (const { claimId, eventId, title, submittedAt } of matches.sort((a, b) =>
    a.submittedAt.localeCompare(b.submittedAt),
  )) {
    if (claimId !== claim.id && !byClaim.has(claimId))
      byClaim.set(claimId, { claimId, eventId, title, submittedAt });
  }
  return [...byClaim.values()];
}
async function saveReceipt(body, claim, context, eventId, auditItem) {
  const input = body.receipt;
  if (typeof input !== "string")
    fail(
      400,
      "Invalid receipt upload. Upload a PDF, PNG, JPG, or TXT file up to 1 MB. Your claim was not saved.",
    );
  if (input.length > 1398104)
    fail(400, "Receipt file exceeds the 1 MB limit. Your claim was not saved.");
  const bytes = Buffer.from(input, "base64");
  if (bytes.length > 1048576)
    fail(400, "Receipt file exceeds the 1 MB limit. Your claim was not saved.");
  if (!bytes.length || bytes.toString("base64") !== input)
    fail(
      400,
      "Invalid receipt upload. Upload a PDF, PNG, JPG, or TXT file up to 1 MB. Your claim was not saved.",
    );
  const revision = randomUUID();
  const receiptKey = "live-demo/" + eventId + "/" + claim.id + "/" + revision;
  try {
    await s3.send(
      new PutObjectCommand({
        Bucket,
        Key: receiptKey,
        Body: bytes,
        ContentType: "application/octet-stream",
      }),
    );
  } catch (err) {
    console.error("S3 receipt upload failed:", err?.name || err?.message);
    fail(
      502,
      "Could not upload the receipt to private S3 storage. Your claim was not saved.",
    );
  }
  const receiptGroup = context ? context.group : "demo";
  const receiptEvent = context ? context.event : eventId;
  const receiptSha256 = createHash("sha256").update(bytes).digest("hex");
  const receiptName =
    typeof body.receiptName === "string" && body.receiptName.trim()
      ? body.receiptName.replace(/[\x00-\x1f\x7f]/g, "").slice(0, 140)
      : "receipt";
  if (claim.receiptSha256 && claim.receiptSha256 !== receiptSha256) {
    const stale = await pages(QueryCommand, {
      KeyConditionExpression: "PK=:group AND begins_with(SK,:prefix)",
      ExpressionAttributeValues: {
        ":group": "RECEIPTS#" + receiptGroup,
        ":prefix": claim.receiptSha256 + "#" + claim.id,
      },
    });
    for (const row of stale) {
      auditItem.push({
        Delete: { TableName, Key: { PK: row.PK, SK: row.SK } },
      });
    }
  }
  if (claim.receiptSha256 !== receiptSha256) {
    auditItem.push(
      put({
        PK: "RECEIPTS#" + receiptGroup,
        SK: receiptSha256 + "#" + claim.id + "#" + revision,
        claimId: claim.id,
        eventId: receiptEvent,
        title: claim.title,
        submittedAt: new Date().toISOString(),
      }),
    );
  }
  return {
    receiptKey,
    receiptSha256,
    receiptName,
    receiptType: receiptMediaType(bytes),
  };
}
function receiptMediaType(bytes) {
  if (bytes.subarray(0, 5).toString() === "%PDF-") return "application/pdf";
  if (bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex")))
    return "image/png";
  if (bytes.subarray(0, 3).equals(Buffer.from("ffd8ff", "hex")))
    return "image/jpeg";
  return "application/octet-stream";
}
function closeout(state) {
  function cell(value) {
    let data = String(value ?? "");
    if (/^\s*[=+@-]|^[\t\r\n]/.test(data)) data = "'" + data;
    return '"' + data.replaceAll('"', '""') + '"';
  }
  const rows = [["Expense", "Amount (INR)", "Reviewer", "Decision UTC"]];
  const decisions = new Map(
    state.audit
      .filter((a) => a.action === "Approved")
      .map((a) => [a.claimId, a]),
  );
  for (const claim of state.claims.filter((c) => c.status === "Approved")) {
    const decision = decisions.get(claim.id);
    rows.push([
      claim.title,
      (claim.amountPaise / 100).toFixed(2),
      decision?.reviewerEmail || decision?.approver || "Approved",
      decision?.timestamp || "",
    ]);
  }
  return rows.map((row) => row.map(cell).join(",")).join("\r\n");
}
function buildOtpMimeMessage({
  sender,
  to,
  code,
  expiresAt,
  expiresInMinutes = 10,
}) {
  const cleanSender = String(sender || "").replace(/[\r\n]/g, "");
  const cleanTo = String(to || "").replace(/[\r\n]/g, "");
  const cleanCode = String(code || "").replace(/[\r\n]/g, "");
  const cleanExpiry = String(expiresAt || "").replace(/[\r\n]/g, "");
  const body =
    "Your Club Treasury verification code is: " +
    cleanCode +
    "\r\n\r\n" +
    "This code is valid for " +
    expiresInMinutes +
    " minutes" +
    (cleanExpiry ? " (expires at " + cleanExpiry + ")." : ".") +
    "\r\n\r\n" +
    "If you did not request this verification code, you can ignore this email.";
  return [
    "From: " + cleanSender,
    "To: " + cleanTo,
    "Reply-To: " + cleanSender,
    "Subject: Your Club Treasury verification code",
    "MIME-Version: 1.0",
    'Content-Type: text/plain; charset="UTF-8"',
    "",
    body,
  ].join("\r\n");
}
let cachedGmailSecret = null;
let cachedGmailAt = 0;
function clearGmailSecretCache() {
  cachedGmailSecret = null;
  cachedGmailAt = 0;
}
async function loadGmailConfig({
  secretId = process.env.COMMUNITY_GMAIL_SECRET_ID,
  getSecret,
  now = Date.now,
} = {}) {
  if (
    cachedGmailSecret &&
    now() - cachedGmailAt < 300_000 &&
    !getSecret
  ) {
    return cachedGmailSecret;
  }
  let rawSecret;
  if (getSecret) {
    rawSecret = await getSecret(secretId);
  } else {
    if (!secretId) {
      fail(
        503,
        "Gmail OTP sender secret is not configured. Re-deploy stack and authorize Gmail sending.",
      );
    }
    const {
      SecretsManagerClient,
      GetSecretValueCommand,
    } = require("@aws-sdk/client-secrets-manager");
    const sm = new SecretsManagerClient({});
    const res = await sm.send(
      new GetSecretValueCommand({ SecretId: secretId }),
    );
    rawSecret = res.SecretString;
  }
  let parsed = {};
  try {
    parsed =
      typeof rawSecret === "string"
        ? JSON.parse(rawSecret)
        : rawSecret && typeof rawSecret === "object"
          ? rawSecret
          : {};
  } catch {
    fail(
      503,
      "Gmail OTP secret could not be parsed. Re-run the Gmail sender authorization script.",
    );
  }
  const clientId = String(parsed.clientId || parsed.client_id || "").trim();
  const clientSecret = String(
    parsed.clientSecret || parsed.client_secret || "",
  ).trim();
  const refreshToken = String(
    parsed.refreshToken || parsed.refresh_token || "",
  ).trim();
  const sender = String(
    parsed.sender ||
      process.env.COMMUNITY_SES_FROM ||
      process.env.COMMUNITY_FOUNDER_EMAIL ||
      "",
  ).trim();
  if (!clientId || !clientSecret || !refreshToken || !sender) {
    fail(
      503,
      "Gmail OTP sender (" +
        (sender || "configured sender") +
        ") is not authorized yet. Authorize Gmail sending and retry.",
    );
  }
  const config = { clientId, clientSecret, refreshToken, sender };
  if (!getSecret) {
    cachedGmailSecret = config;
    cachedGmailAt = now();
  }
  return config;
}
async function sendOtpViaGmailApi({
  email,
  code,
  expiresAt,
  expiresInMinutes = 10,
  sender,
  clientId,
  clientSecret,
  refreshToken,
  secretId = process.env.COMMUNITY_GMAIL_SECRET_ID,
  getSecret,
  fetchImpl = fetch,
}) {
  const creds =
    clientId && clientSecret && refreshToken && sender
      ? { clientId, clientSecret, refreshToken, sender }
      : await loadGmailConfig({ secretId, getSecret });
  const activeSender = sender || creds.sender;
  const tokenRes = await fetchImpl("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      client_id: creds.clientId,
      client_secret: creds.clientSecret,
      refresh_token: creds.refreshToken,
    }),
  });
  const tokenData = await tokenRes.json().catch(() => ({}));
  if (!tokenRes.ok || !tokenData.access_token) {
    const errCode = tokenData.error || String(tokenRes.status);
    if (
      errCode === "invalid_grant" ||
      errCode === "invalid_client" ||
      errCode === "unauthorized_client"
    ) {
      clearGmailSecretCache();
      fail(
        503,
        "Gmail OTP sender authorization has expired or been revoked (" +
          errCode +
          "). Re-authorize " +
          activeSender +
          " and try again.",
      );
    }
    fail(
      503,
      "Gmail OTP token exchange failed (" +
        errCode +
        "). Retry in a moment.",
    );
  }
  const raw = Buffer.from(
    buildOtpMimeMessage({
      sender: activeSender,
      to: email,
      code,
      expiresAt,
      expiresInMinutes,
    }),
    "utf8",
  ).toString("base64url");
  const sendRes = await fetchImpl(
    "https://gmail.googleapis.com/gmail/v1/users/me/messages/send",
    {
      method: "POST",
      headers: {
        Authorization: "Bearer " + tokenData.access_token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ raw }),
    },
  );
  if (!sendRes.ok) {
    const errBody = await sendRes.json().catch(() => ({}));
    const reason =
      errBody?.error?.errors?.[0]?.reason ||
      errBody?.error?.status ||
      String(sendRes.status);
    const msg = errBody?.error?.message || String(sendRes.status);
    if (
      sendRes.status === 429 ||
      /rateLimitExceeded|userRateLimitExceeded|dailyLimitExceeded|RESOURCE_EXHAUSTED/i.test(
        String(reason),
      )
    ) {
      fail(
        429,
        "Gmail sending rate limit reached. Wait a moment and request another verification code.",
      );
    }
    if (sendRes.status === 401) clearGmailSecretCache();
    fail(
      503,
      "Gmail API could not deliver the verification code (" +
        msg +
        "). Retry shortly.",
    );
  }
}
async function sendOtpViaSes({ email, code, sender }) {
  const {
    SESClient,
    SendEmailCommand,
    VerifyEmailIdentityCommand,
  } = require("@aws-sdk/client-ses");
  const ses = new SESClient({});
  try {
    await ses.send(
      new SendEmailCommand({
        Source: sender,
        ReplyToAddresses: [sender],
        Destination: { ToAddresses: [email] },
        Message: {
          Subject: { Data: "Your Club Treasury verification code" },
          Body: {
            Text: {
              Data:
                "Your Club Treasury verification code is: " +
                code +
                "\n\nThis code is valid for 10 minutes. If you did not request this verification code, you can ignore this email.",
            },
          },
        },
      }),
    );
  } catch (err) {
    if (err && err.name === "MessageRejected") {
      let verifySent = false;
      try {
        await ses.send(new VerifyEmailIdentityCommand({ EmailAddress: email }));
        verifySent = true;
      } catch {}
      fail(
        503,
        verifySent
          ? "Amazon SES sandbox is active: we sent an AWS SES verification link to " +
              email +
              ". Click that link in your inbox once, then click 'Send or resend code' after 60s."
          : "Amazon SES sandbox blocked delivery because " +
              email +
              " is not verified in SES ap-southeast-2. Verify the recipient in SES or enable SES production access.",
      );
    }
    throw err;
  }
}
function createOtpSender({
  provider = process.env.COMMUNITY_OTP_PROVIDER || "gmail",
  secretId = process.env.COMMUNITY_GMAIL_SECRET_ID,
  sesFrom = process.env.COMMUNITY_SES_FROM,
  founderEmail = process.env.COMMUNITY_FOUNDER_EMAIL,
  getSecret,
  fetchImpl = fetch,
  sesSender = sendOtpViaSes,
} = {}) {
  const mode = String(provider || "gmail").trim().toLowerCase();
  if (mode === "gmail") {
    return async (email, code, meta = {}) =>
      sendOtpViaGmailApi({
        email,
        code,
        expiresAt: meta.expiresAt,
        expiresInMinutes: meta.expiresInMinutes,
        secretId,
        getSecret,
        fetchImpl,
      });
  }
  if (mode === "ses") {
    const from = sesFrom || founderEmail;
    if (!from) return undefined;
    return async (email, code) => sesSender({ email, code, sender: from });
  }
  return async () => {
    fail(503, "Unsupported OTP delivery provider configured: " + mode);
  };
}
async function groupHasLedgerRecords(groupId) {
  const receipts = await db.send(
    new QueryCommand({
      TableName,
      KeyConditionExpression: "PK=:pk",
      ExpressionAttributeValues: { ":pk": "RECEIPTS#" + groupId },
      ProjectionExpression: "PK",
      Limit: 1,
      ConsistentRead: true,
    }),
  );
  if (receipts.Items?.length) return true;
  const events = await pages(ScanCommand, {
    FilterExpression: "begins_with(PK,:prefix)",
    ExpressionAttributeValues: { ":prefix": "EVENT#cw-" + groupId + "-" },
    ProjectionExpression: "PK",
  });
  return events.length > 0;
}
const communityHandler = createCommunity({
  db,
  TableName,
  otpSecret: process.env.COMMUNITY_OTP_SECRET,
  founderEmail: process.env.COMMUNITY_FOUNDER_EMAIL,
  autoVerifyFounder: Boolean(process.env.COMMUNITY_FOUNDER_EMAIL),
  hasGroupRecords: groupHasLedgerRecords,
  sendCode: createOtpSender(),
});
const communityRoute = (e) =>
  /^(?:ANY|GET|POST) \/community\/\{proxy\+\}$/.test(e.routeKey || "");
function bodyFor(e) {
  if (!e.body) return {};
  try {
    const body = JSON.parse(e.body);
    if (body && typeof body === "object" && !Array.isArray(body)) return body;
  } catch {}
  fail(400, "Invalid JSON body");
}
async function communityRequest(e, jwt, workspace) {
  if (
    !process.env.COMMUNITY_CLIENT_ID ||
    jwt?.aud !== process.env.COMMUNITY_CLIENT_ID ||
    jwt.token_use !== "id"
  )
    fail(403, "Community Google sign-in required");
  const identity = {
    sub: jwt.sub,
    email: jwt.email,
    verified: String(jwt.email_verified) === "true",
  };
  const path = e.pathParameters?.proxy || "",
    method = e.requestContext.http.method;
  const ledger = path.match(
    /^groups\/([\w-]{1,100})\/events(?:\/([\w-]{1,64})(\/(?:create|budget|closeout|claims(?:\/[\w-]{1,100}\/(?:approve|reject|clarify|reply|receipt|review))?))?)?$/,
  );
  if (ledger) {
    const [, group, id, suffix = ""] = ledger;
    const auth = await workspace.ledgerAccess(
      identity,
      group,
      method !== "GET",
    );
    if (!id) {
      if (method !== "GET") fail(405, "Method not allowed");
      const prefix = "EVENT#cw-" + group + "-";
      const budgets = await pages(ScanCommand, {
        FilterExpression: "begins_with(PK,:prefix) AND SK=:budget",
        ExpressionAttributeValues: { ":prefix": prefix, ":budget": "BUDGET" },
      });
      const result = await Promise.all(
        budgets.map(async (b) => {
          const viewData = view(await eventRows(b.PK), {
            sub: identity.sub,
            group,
            groupRole: auth.manager ? "Treasurer" : "Member",
          });
          const pending = viewData.claims.filter((c) => isUnresolved(c));
          const categories = new Map();
          for (const claim of viewData.claims.filter(
            (c) => c.status === "Approved",
          )) {
            const name = claim.category || "Other";
            categories.set(
              name,
              (categories.get(name) || 0) + claim.amountPaise,
            );
          }
          return {
            id: b.PK.slice(prefix.length),
            name: b.name,
            budgetPaise: b.budgetPaise,
            remainingPaise: b.remainingPaise,
            claimCount: viewData.claims.length,
            unresolved: auth.manager
              ? pending.map(({ id, title, status, createdAt }) => ({
                  id,
                  title,
                  status,
                  createdAt,
                }))
              : [],
            myClarifications: !auth.manager
              ? viewData.claims
                  .filter((c) => c.status === "Clarification requested")
                  .map(({ id, title, status, reason, createdAt }) => ({
                    id,
                    title,
                    status,
                    reason: reason || "",
                    createdAt,
                  }))
              : [],
            spendingByCategory: [...categories].map(([name, amountPaise]) => ({
              name,
              amountPaise,
            })),
            pendingPaise: pending.reduce((sum, c) => sum + c.amountPaise, 0),
            oldestPending: pending
              .map((c) => c.createdAt)
              .filter(Boolean)
              .sort()[0],
          };
        }),
      );
      return reply(200, { events: result });
    }
    const read =
      method === "GET" &&
      (!suffix || /\/(receipt|review|closeout)$/.test(suffix));
    const write =
      method === "POST" &&
      suffix &&
      !/\/(receipt|review|closeout)$/.test(suffix);
    if (!read && !write) fail(405, "Unsupported event operation");
    const claimId = suffix.match(/^\/claims\/([^/]+)\//)?.[1];
    const routeKey =
      method +
      " /events/{eventId}" +
      suffix.replace(/\/claims\/[^/]+\//, "/claims/{claimId}/");
    return handle(
      {
        ...e,
        routeKey,
        pathParameters: { eventId: "cw-" + group + "-" + id, claimId },
        body: JSON.stringify(bodyFor(e)),
      },
      {
        sub: identity.sub,
        email: identity.email,
        event: id,
        groups: auth.manager ? ["Treasurer"] : [],
        groupRole: auth.manager ? "Treasurer" : "Member",
        group,
        guard: auth.guard,
      },
    );
  }
  const op =
    path === "status" && method === "GET"
      ? "status"
      : method === "POST" &&
          /^[a-z-]+$/.test(path) &&
          !["status", "group"].includes(path)
        ? path
        : method === "GET" && /^groups\/[\w-]+$/.test(path)
          ? "group"
          : "";
  if (!op) fail(404, "Workspace route unavailable");
  return reply(
    200,
    await workspace.handle(op, identity, bodyFor(e), {
      group: op === "group" ? path.split("/")[1] : undefined,
    }),
  );
}
async function handle(e, context) {
  try {
    const jwt = e.requestContext?.authorizer?.jwt?.claims;
    if (!context && communityRoute(e))
      return await communityRequest(e, jwt, communityHandler);
    if (
      !context &&
      ((jwt?.client_id === process.env.COMMUNITY_CLIENT_ID &&
        process.env.COMMUNITY_CLIENT_ID) ||
        !jwt?.sub ||
        jwt.token_use !== "access")
    )
      fail(403, "Sign in required");
    const user = context || {
      sub: jwt.sub,
      name: jwt.username,
      groups: String(jwt["cognito:groups"] || "").split(/[\s,\[\]"]+/),
    };
    const { eventId, claimId } = e.pathParameters || {};
    if (
      !/^[\w-]{1,180}$/.test(eventId || "") ||
      (!context && eventId.startsWith("cw-"))
    )
      fail(400, "Invalid event");
    const route = e.routeKey,
      treasury = user.groups.includes("Treasurer");
    if (eventId === "_directory" && route === "GET /events/{eventId}") {
      const budgets = (
        await pages(ScanCommand, {
          FilterExpression: "SK=:b AND NOT begins_with(PK,:prefix)",
          ExpressionAttributeValues: { ":b": "BUDGET", ":prefix": "EVENT#cw-" },
          ProjectionExpression:
            "PK, SK, #name, members, approvers, remainingPaise",
          ExpressionAttributeNames: { "#name": "name" },
        })
      ).filter((b) => roleFor(b, user));
      const events = budgets.map((b) => ({
        id: b.PK.slice(6),
        name: b.name || b.PK.slice(6),
      }));
      return reply(200, { events });
    }
    const PK = "EVENT#" + eventId,
      Key = { PK, SK: "BUDGET" };
    let body = {};
    if (e.body) {
      try {
        body = JSON.parse(e.body);
      } catch {
        fail(400, "Invalid JSON");
      }
      if (!body || Array.isArray(body) || typeof body !== "object")
        fail(400, "Invalid body");
    }
    if (route.endsWith("/create")) {
      if (!treasury) fail(403, "Treasurer required");
      if (eventId.startsWith("_") || !cash(body.amountPaise))
        fail(400, "Invalid event or allocation");
      const name = note(body.name);
      await db.send(
        new TransactWriteCommand({
          TransactItems: [
            put({
              ...Key,
              ...(context ? { groupId: context.group } : {}),
              name,
              budgetPaise: body.amountPaise,
              remainingPaise: body.amountPaise,
              version: 1,
              members: [],
              approvers: [],
            }),
            ...(context
              ? [
                  context.guard,
                  put({
                    PK,
                    SK: "AUDIT#" + randomUUID(),
                    action: "Event created",
                    approver: user.sub,
                    timestamp: new Date().toISOString(),
                  }),
                ]
              : []),
          ],
        }),
      );
    }
    const rows = await eventRows(PK),
      state = view(rows, user),
      b = state.budget,
      role = state.role;
    const member = role === "Member",
      manager = role === "Treasurer";
    if (route === "GET /events/{eventId}" || route.endsWith("/create"))
      return reply(200, state);
    if (route.endsWith("/portfolio")) {
      if (!manager) fail(403, "Treasurer required");
      const all = await pages(ScanCommand, {
        FilterExpression:
          "(attribute_exists(budgetPaise) OR #s=:p) AND NOT begins_with(PK,:prefix)",
        ExpressionAttributeNames: { "#s": "status" },
        ExpressionAttributeValues: { ":p": "Pending", ":prefix": "EVENT#cw-" },
      });
      const budgets = all.filter((r) => r.SK === "BUDGET"),
        pool = budgets.reduce((sum, b) => sum + b.remainingPaise, 0);
      return reply(200, {
        remainingPaise: pool,
        ranking: rankWork(
          all.filter((r) => r.SK.startsWith("CLAIM#")),
          pool,
        ).map((r) => ({
          ...r,
          eventName:
            budgets.find((b) => b.PK === "EVENT#" + r.eventId)?.name ||
            r.eventId,
        })),
      });
    }
    if (route.endsWith("/closeout")) {
      if (!manager) fail(403, "Treasurer access required");
      const approved = state.claims.filter((item) => item.status === "Approved");
      return reply(200, {
        csv: closeout(state),
        approvedCount: approved.length,
        approvedTotalPaise: approved.reduce((sum, item) => sum + item.amountPaise, 0),
      });
    }
    const c = claimId ? state.claims.find((r) => r.id === claimId) : undefined;
    if (claimId && !c) fail(404, "Claim unavailable");
    if (route.endsWith("/review")) {
      if (member || (context && !manager))
        fail(403, "Treasurer access required");
      const receiptGroup = context ? context.group : "demo";
      const otherPendingPaise = state.claims
        .filter((item) => item.id !== c.id && isUnresolved(item))
        .reduce((sum, item) => sum + item.amountPaise, 0);
      const uncheckedReceiptsCount = state.claims.filter(
        (item) => item.id !== c.id && item.receiptKey && !item.receiptSha256,
      ).length;
      const topFundable = state.ranking.find((r) => r.fund);
      return reply(200, {
        claim: c,
        version: b.version,
        allocatedPaise: b.budgetPaise,
        approvedPaise: b.budgetPaise - b.remainingPaise,
        availablePaise: b.remainingPaise,
        otherPendingPaise,
        pendingPaise: otherPendingPaise + (isUnresolved(c) ? c.amountPaise : 0),
        projectedPaise:
          c.status === "Pending" ? b.remainingPaise - c.amountPaise : null,
        eligible:
          c.status === "Pending" &&
          b.remainingPaise >= c.amountPaise &&
          topFundable?.id === c.id,
        blockingClaim:
          c.status === "Pending" &&
          b.remainingPaise >= c.amountPaise &&
          topFundable &&
          topFundable.id !== c.id
            ? { id: topFundable.id, title: topFundable.title }
            : null,
        receiptCheckStatus: !c.receiptKey
          ? "NO_RECEIPT"
          : c.receiptSha256
            ? "CHECKED"
            : "UNCHECKED_LEGACY",
        uncheckedReceiptsCount,
        matches: c.receiptSha256 ? await exactMatches(c, receiptGroup) : [],
        audit: state.audit.filter((a) => a.claimId === c.id),
      });
    }
    if (route.endsWith("/receipt")) {
      if (!c.receiptKey) fail(404, "Receipt unavailable");
      const object = await s3.send(
        new GetObjectCommand({ Bucket, Key: c.receiptKey }),
      );
      const bytes = Buffer.from(await object.Body.transformToByteArray());
      return reply(200, {
        data: bytes.toString("base64"),
        type: c.receiptType || receiptMediaType(bytes),
        name: c.receiptName || "receipt",
      });
    }
    // Every mutation updates the same revision so concurrent submissions, reviews,
    // budget adjustments and access revocations invalidate stale decisions.
    const values = { ":v": b.version, ":next": b.version + 1 },
      names = { "#v": "version" };
    let update = "SET #v=:next",
      conditionExpr =
        "attribute_exists(PK) AND (attribute_not_exists(#v) OR #v=:v)",
      action = "",
      reason = "",
      auditMeta = {},
      extra = [];
    if (!route.endsWith("/claims") && body.version !== b.version)
      fail(409, "Ledger changed. Refresh and review the updated priorities.");
    if (route.endsWith("/claims")) {
      if (!member) fail(403, "Assigned member required");
      const title = note(body.title);
      if (title.length > 100 || !cash(body.amountPaise) || !body.amountPaise)
        fail(400, "Invalid expense or amount");
      if (
        body.deadline &&
        (!/^\d{4}-\d{2}-\d{2}$/.test(body.deadline) ||
          !Number.isFinite(Date.parse(body.deadline)) ||
          new Date(body.deadline).toISOString().slice(0, 10) !== body.deadline)
      )
        fail(400, "Invalid deadline");
      const id = randomUUID(),
        item = {
          PK,
          SK: "CLAIM#" + id,
          id,
          title,
          amountPaise: body.amountPaise,
          member: user.sub,
          createdAt: new Date().toISOString(),
          ...(context
            ? {
                category: body.category
                  ? note(body.category).slice(0, 40)
                  : "Other",
              }
            : {}),
          ...(context ? { groupId: context.group } : {}),
          status: "Pending",
          purpose: body.purpose ? note(body.purpose) : "",
          deadline: body.deadline || "",
        };
      if (body.receipt !== undefined)
        Object.assign(
          item,
          await saveReceipt(body, item, context, eventId, extra),
        );
      extra.push(put(item));
      if (context)
        extra.push(
          put({
            PK,
            SK: "AUDIT#" + randomUUID(),
            claimId: id,
            action: "Submitted",
            approver: user.sub,
            timestamp: new Date().toISOString(),
          }),
        );
    } else if (route.endsWith("/access")) {
      if (!manager) fail(403, "Treasurer required");
      for (const field of ["members", "approvers"]) {
        if (
          !Array.isArray(body[field]) ||
          body[field].length > 100 ||
          body[field].some(
            (v) => typeof v !== "string" || !/^[-\w.@+]{1,128}$/.test(v),
          )
        )
          fail(400, "Use valid Cognito usernames");
        values[":" + field] = [...new Set(body[field])];
        names["#" + field] = field;
        update += ", #" + field + "=:" + field;
      }
      action = "Access updated";
    } else if (route.endsWith("/budget")) {
      if (!manager) fail(403, "Treasurer required");
      const spent = b.budgetPaise - b.remainingPaise;
      if (!cash(body.amountPaise) || body.amountPaise < spent)
        fail(400, "Budget must cover committed spending");
      values[":budget"] = body.amountPaise;
      values[":balance"] = body.amountPaise - spent;
      update += ", budgetPaise=:budget, remainingPaise=:balance";
      action = "Budget adjusted";
      reason = note(body.reason);
    } else {
      if (!c) fail(404, "Unknown action");
      let nextStatus;
      if (route.endsWith("/reply")) {
        if (
          !member ||
          c.member !== user.sub ||
          c.status !== "Clarification requested"
        )
          fail(403, "Only the submitting member can answer a clarification");
        nextStatus = "Pending";
        action = "Clarification answered";
        reason = note(body.reason);
      } else {
        if (member) fail(403, "Assigned reviewer required");
        if (c.status !== "Pending") fail(409, "Claim is no longer pending");
        reason = note(body.reason);
        if (route.endsWith("/approve")) {
          if (!manager) fail(403, "Final approval requires the treasurer");
          const receiptGroup = context ? context.group : "demo";
          const matches = await exactMatches(c, receiptGroup);
          if (!body.acknowledgeDuplicate && matches.length)
            fail(
              409,
              "Acknowledge the exact file match and document why approval is appropriate.",
            );
          if (matches.length) {
            auditMeta = {
              acknowledgedDuplicate: true,
              matchedClaimIds: matches.map((m) => m.claimId),
            };
          }
          if (!cash(c.amountPaise) || !c.amountPaise)
            fail(409, "Invalid stored amount");
          if (b.remainingPaise < c.amountPaise)
            fail(
              409,
              "Insufficient remaining budget (INR " +
                (b.remainingPaise / 100).toFixed(2) +
                " available) to approve this INR " +
                (c.amountPaise / 100).toFixed(2) +
                " claim.",
            );
          const pick = state.ranking.find((r) => r.fund);
          if (!pick || pick.id !== c.id)
            fail(
              409,
              pick
                ? "Review the highest-ranked fundable claim first (" +
                    pick.title +
                    ")."
                : "Insufficient remaining budget to fund this claim.",
            );
          values[":balance"] = b.remainingPaise - c.amountPaise;
          values[":amt"] = c.amountPaise;
          update += ", remainingPaise=:balance";
          conditionExpr += " AND remainingPaise >= :amt";
          nextStatus = "Approved";
          action = "Approved";
        } else if (route.endsWith("/reject")) {
          nextStatus = "Rejected";
          action = "Rejected";
        } else if (route.endsWith("/clarify")) {
          nextStatus = "Clarification requested";
          action = nextStatus;
        } else fail(404, "Unknown action");
      }
      const corrected =
        route.endsWith("/reply") && body.receipt !== undefined
          ? await saveReceipt(body, c, context, eventId, extra)
          : null;
      if (corrected) action = "Clarification resubmitted with receipt";
      extra.push({
        Update: {
          TableName,
          Key: { PK, SK: c.SK },
          ConditionExpression: "#s=:old",
          UpdateExpression:
            "SET #s=:new, reason=:why" +
            (corrected
              ? ", receiptKey=:key, receiptSha256=:hash, receiptName=:name, receiptType=:type"
              : ""),
          ExpressionAttributeNames: { "#s": "status" },
          ExpressionAttributeValues: {
            ":old": c.status,
            ":new": nextStatus,
            ":why": reason,
            ...(corrected
              ? {
                  ":key": corrected.receiptKey,
                  ":hash": corrected.receiptSha256,
                  ":name": corrected.receiptName,
                  ":type": corrected.receiptType,
                }
              : {}),
          },
        },
      });
    }
    if (action)
      extra.push(
        put({
          PK,
          SK: "AUDIT#" + randomUUID(),
          timestamp: new Date().toISOString(),
          approver: user.sub,
          action,
          reason,
          ...auditMeta,
          ...(context ? { reviewerEmail: context.email } : {}),
          ...(c ? { claimId: c.id } : {}),
        }),
      );
    await db.send(
      new TransactWriteCommand({
        TransactItems: [
          {
            Update: {
              TableName,
              Key,
              UpdateExpression: update,
              ConditionExpression: conditionExpr,
              ExpressionAttributeNames: names,
              ExpressionAttributeValues: values,
            },
          },
          ...extra,
          ...(context ? [context.guard] : []),
        ],
      }),
    );
    return reply(200, view(await eventRows(PK), user));
  } catch (err) {
    if (err.name === "TransactionCanceledException")
      return reply(409, {
        error: "Concurrent change. Refresh the ledger and review again.",
      });
    if (!err.status) console.error(err.name);
    return reply(err.status || 500, {
      error: err.status ? err.message : "Unable to access ledger",
    });
  }
}
exports.handler = (e) => handle(e);
exports.communityRequest = communityRequest;
exports.groupHasLedgerRecords = groupHasLedgerRecords;
exports.buildOtpMimeMessage = buildOtpMimeMessage;
exports.loadGmailConfig = loadGmailConfig;
exports.clearGmailSecretCache = clearGmailSecretCache;
exports.sendOtpViaGmailApi = sendOtpViaGmailApi;
exports.sendOtpViaSes = sendOtpViaSes;
exports.createOtpSender = createOtpSender;
