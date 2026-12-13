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
const { randomUUID } = require("node:crypto");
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
    fail(400, "Enter a reason of 1–500 characters");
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
exports.handler = async (e) => {
  try {
    const jwt = e.requestContext?.authorizer?.jwt?.claims;
    if (!jwt?.sub || jwt.token_use !== "access") fail(403, "Sign in required");
    const user = {
      sub: jwt.sub,
      name: jwt.username,
      groups: String(jwt["cognito:groups"] || "").split(/[\s,\[\]"]+/),
    };
    const { eventId, claimId } = e.pathParameters || {};
    if (!/^[\w-]{1,100}$/.test(eventId || "")) fail(400, "Invalid event");
    const route = e.routeKey,
      treasury = user.groups.includes("Treasurer");
    if (eventId === "_directory" && route === "GET /events/{eventId}") {
      const budgets = (
        await pages(ScanCommand, {
          FilterExpression: "SK=:b",
          ExpressionAttributeValues: { ":b": "BUDGET" },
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
              name,
              budgetPaise: body.amountPaise,
              remainingPaise: body.amountPaise,
              version: 1,
              members: [],
              approvers: [],
            }),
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
        FilterExpression: "attribute_exists(budgetPaise) OR #s=:p",
        ExpressionAttributeNames: { "#s": "status" },
        ExpressionAttributeValues: { ":p": "Pending" },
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
    const c = claimId ? state.claims.find((r) => r.id === claimId) : undefined;
    if (claimId && !c) fail(404, "Claim unavailable");
    if (route.endsWith("/receipt")) {
      if (!c.receiptKey) fail(404, "Receipt unavailable");
      const object = await s3.send(
        new GetObjectCommand({ Bucket, Key: c.receiptKey }),
      );
      return reply(200, {
        data: Buffer.from(await object.Body.transformToByteArray()).toString(
          "base64",
        ),
      });
    }
    // Every mutation updates the same revision so concurrent submissions, reviews,
    // budget adjustments and access revocations invalidate stale decisions.
    const values = { ":v": b.version, ":next": b.version + 1 },
      names = { "#v": "version" };
    let update = "SET #v=:next",
      action = "",
      reason = "",
      extra = [];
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
          status: "Pending",
          purpose: body.purpose ? note(body.purpose) : "",
          deadline: body.deadline || "",
        };
      if (body.receipt !== undefined) {
        if (typeof body.receipt !== "string" || body.receipt.length > 1398104)
          fail(400, "Invalid receipt");
        const bytes = Buffer.from(body.receipt, "base64");
        if (
          !bytes.length ||
          bytes.length > 1048576 ||
          bytes.toString("base64") !== body.receipt
        )
          fail(400, "Invalid receipt");
        item.receiptKey = "live-demo/" + eventId + "/" + id;
        await s3.send(
          new PutObjectCommand({
            Bucket,
            Key: item.receiptKey,
            Body: bytes,
            ContentType: "application/octet-stream",
          }),
        );
      }
      extra.push(put(item));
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
          const pick = state.ranking.find((r) => r.fund);
          if (!pick || pick.id !== c.id)
            fail(409, "Review the highest-ranked fundable work first");
          if (!cash(c.amountPaise) || !c.amountPaise)
            fail(409, "Invalid stored amount");
          values[":balance"] = b.remainingPaise - c.amountPaise;
          update += ", remainingPaise=:balance";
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
      extra.push({
        Update: {
          TableName,
          Key: { PK, SK: c.SK },
          ConditionExpression: "#s=:old",
          UpdateExpression: "SET #s=:new, reason=:why",
          ExpressionAttributeNames: { "#s": "status" },
          ExpressionAttributeValues: {
            ":old": c.status,
            ":new": nextStatus,
            ":why": reason,
          },
        },
      });
    }
    if (!route.endsWith("/claims") && body.version !== b.version)
      fail(409, "Ledger changed. Refresh and review the updated priorities.");
    if (action)
      extra.push(
        put({
          PK,
          SK: "AUDIT#" + randomUUID(),
          timestamp: new Date().toISOString(),
          approver: user.sub,
          action,
          reason,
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
              ConditionExpression:
                "attribute_exists(PK) AND (attribute_not_exists(#v) OR #v=:v)",
              ExpressionAttributeNames: names,
              ExpressionAttributeValues: values,
            },
          },
          ...extra,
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
};
