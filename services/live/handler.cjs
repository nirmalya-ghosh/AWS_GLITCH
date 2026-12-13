const { DynamoDBClient } = require("@aws-sdk/client-dynamodb");
const {
  DynamoDBDocumentClient,
  GetCommand,
  QueryCommand,
  TransactWriteCommand,
} = require("@aws-sdk/lib-dynamodb");
const {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
} = require("@aws-sdk/client-s3");
const s3 = new S3Client({});
const Bucket = process.env.BUCKET_NAME;
const { randomUUID } = require("node:crypto");
const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const TableName = process.env.TABLE_NAME;
const reply = (statusCode, data) => ({
  statusCode,
  headers: { "content-type": "application/json", "cache-control": "no-store" },
  body: JSON.stringify(data),
});
async function state(PK) {
  let cursor;
  const rows = [];
  do {
    const page = await db.send(
      new QueryCommand({
        TableName,
        KeyConditionExpression: "PK=:pk",
        ExpressionAttributeValues: { ":pk": PK },
        ConsistentRead: true,
        ExclusiveStartKey: cursor,
      }),
    );
    rows.push(...page.Items);
    cursor = page.LastEvaluatedKey;
  } while (cursor);
  const budget = rows.find((r) => r.SK === "BUDGET");
  if (!budget) return reply(404, { error: "Event not found" });
  return reply(200, {
    budget,
    claims: rows.filter((r) => r.SK.startsWith("CLAIM#")),
    audit: rows.filter((r) => r.SK.startsWith("AUDIT#")),
  });
}
exports.handler = async (e) => {
  const jwt = e.requestContext.authorizer?.jwt?.claims;
  if (!jwt?.sub || jwt.token_use !== "access")
    return reply(403, { error: "Sign in required" });
  const groups = String(jwt["cognito:groups"] || "").split(/[\s,\[\]"]+/);
  const { eventId, claimId } = e.pathParameters || {};
  if (!/^[\w-]{1,100}$/.test(eventId || ""))
    return reply(400, { error: "Invalid event" });
  const PK = "EVENT#" + eventId;
  const budget = { PK, SK: "BUDGET" };
  try {
    if (e.routeKey.endsWith("/receipt")) {
      const { Item } = await db.send(
        new GetCommand({
          TableName,
          Key: { PK, SK: "CLAIM#" + claimId },
          ConsistentRead: true,
        }),
      );
      if (!Item?.receiptKey) return reply(404, { error: "Receipt not found" });
      if (Item.member !== jwt.sub && !groups.includes("Approver"))
        return reply(403, { error: "Receipt access denied" });
      const { Body } = await s3.send(
        new GetObjectCommand({ Bucket, Key: Item.receiptKey }),
      );
      return reply(200, {
        data: Buffer.from(await Body.transformToByteArray()).toString("base64"),
      });
    }
    if (e.routeKey.startsWith("GET ")) return await state(PK);
    if (e.routeKey.endsWith("/claims")) {
      if (!groups.includes("Member"))
        return reply(403, { error: "Member access required" });
      let body;
      try {
        body = JSON.parse(e.body || "{}");
      } catch {
        return reply(400, { error: "Invalid JSON" });
      }
      if (
        !body ||
        typeof body.title !== "string" ||
        !body.title.trim() ||
        body.title.length > 100 ||
        !Number.isSafeInteger(body.amountPaise) ||
        body.amountPaise < 1 ||
        body.amountPaise > 999999999
      )
        return reply(400, {
          error: "Enter a description and a positive amount in paise",
        });
      const id = randomUUID();
      let receipt = {};
      if (body.receipt !== undefined) {
        if (typeof body.receipt !== "string" || body.receipt.length > 1398104)
          return reply(400, { error: "Invalid receipt" });
        const bytes = Buffer.from(body.receipt, "base64");
        if (
          !bytes.length ||
          bytes.length > 1048576 ||
          bytes.toString("base64") !== body.receipt
        )
          return reply(400, { error: "Invalid receipt" });
        const budgetRow = await db.send(
          new GetCommand({ TableName, Key: budget, ConsistentRead: true }),
        );
        if (!budgetRow.Item) return reply(404, { error: "Event not found" });
        const receiptKey = "live-demo/" + eventId + "/" + id;
        await s3.send(
          new PutObjectCommand({
            Bucket,
            Key: receiptKey,
            Body: bytes,
            ContentType: "application/octet-stream",
          }),
        );
        receipt = { receiptKey };
      }
      await db.send(
        new TransactWriteCommand({
          TransactItems: [
            {
              ConditionCheck: {
                TableName,
                Key: budget,
                ConditionExpression: "attribute_exists(PK)",
              },
            },
            {
              Put: {
                TableName,
                Item: {
                  PK,
                  SK: "CLAIM#" + id,
                  id,
                  title: body.title.trim(),
                  amountPaise: body.amountPaise,
                  status: "Pending",
                  member: jwt.sub,
                  ...receipt,
                },
                ConditionExpression: "attribute_not_exists(PK)",
              },
            },
          ],
        }),
      );
    } else {
      if (!groups.includes("Approver"))
        return reply(403, { error: "Approver access required" });
      const Key = { PK, SK: "CLAIM#" + claimId };
      const { Item } = await db.send(
        new GetCommand({ TableName, Key, ConsistentRead: true }),
      );
      if (!Item) return reply(404, { error: "Unknown claim" });
      if (Item.status !== "Pending")
        return reply(409, { error: "Claim already reviewed" });
      const amount = Item.amountPaise;
      if (!Number.isSafeInteger(amount) || amount <= 0)
        return reply(409, { error: "Invalid stored amount" });
      const timestamp = new Date().toISOString();
      await db.send(
        new TransactWriteCommand({
          TransactItems: [
            {
              Update: {
                TableName,
                Key,
                ConditionExpression: "#s=:pending AND amountPaise=:amount",
                UpdateExpression: "SET #s=:approved",
                ExpressionAttributeNames: { "#s": "status" },
                ExpressionAttributeValues: {
                  ":pending": "Pending",
                  ":approved": "Approved",
                  ":amount": amount,
                },
              },
            },
            {
              Update: {
                TableName,
                Key: budget,
                ConditionExpression: "remainingPaise>=:n",
                UpdateExpression: "SET remainingPaise = remainingPaise - :n",
                ExpressionAttributeValues: { ":n": amount },
              },
            },
            {
              Put: {
                TableName,
                Item: {
                  PK,
                  SK: "AUDIT#" + claimId,
                  claimId,
                  action: "Approved",
                  approver: jwt.sub,
                  timestamp,
                  amountPaise: amount,
                },
                ConditionExpression: "attribute_not_exists(PK)",
              },
            },
          ],
        }),
      );
    }
    return await state(PK);
  } catch (err) {
    if (err.name === "TransactionCanceledException") {
      const reasons = err.CancellationReasons || [];
      return reply(409, {
        error:
          reasons[1]?.Code === "ConditionalCheckFailed" && claimId
            ? "Insufficient funds. Claim remains pending."
            : "Event or claim changed. Refresh and review.",
      });
    }
    console.error(err.name, e.requestContext.requestId);
    return reply(500, { error: "Unable to access event ledger" });
  }
};
