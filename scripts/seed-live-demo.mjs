import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  BatchWriteCommand,
  DynamoDBDocumentClient,
  PutCommand,
  QueryCommand,
} from "@aws-sdk/lib-dynamodb";
import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";

const region = "ap-southeast-2";
const profile = process.env.AWS_PROFILE || "codequest";
const TableName = process.env.TABLE_NAME || "club-treasury";
const Bucket = process.env.BUCKET_NAME || "aws-glitch-receipts-7d3ff1b61cce";

const cli = existsSync(process.env.LOCALAPPDATA + "/Programs/Amazon/AWSCLIV2/aws.exe")
  ? process.env.LOCALAPPDATA + "/Programs/Amazon/AWSCLIV2/aws.exe"
  : "aws";

const aws = (...args) =>
  JSON.parse(
    execFileSync(cli, ["--profile", profile, "--region", region, ...args], {
      encoding: "utf8",
    }),
  );

function buildPdfBytes(lines) {
  const escaped = lines.map((line) =>
    line.replaceAll("\\", "\\\\").replaceAll("(", "\\(").replaceAll(")", "\\)"),
  );
  const textOps = escaped
    .map((line, i) => `BT /F1 12 Tf 48 ${740 - i * 22} Td (${line}) Tj ET`)
    .join("\n");
  const stream = `${textOps}\n`;
  const objects = [
    "1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n",
    "2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n",
    "3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj\n",
    `4 0 obj << /Length ${Buffer.byteLength(stream, "utf8")} >> stream\n${stream}endstream\nendobj\n`,
    "5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\n",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, "utf8"));
    pdf += obj;
  }
  const xrefOffset = Buffer.byteLength(pdf, "utf8");
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(pdf, "utf8");
}

const ddb = DynamoDBDocumentClient.from(
  new DynamoDBClient({ region }),
);
const s3 = new S3Client({ region });

async function clearEvent(PK) {
  let cursor;
  const keys = [];
  do {
    const res = await ddb.send(
      new QueryCommand({
        TableName,
        KeyConditionExpression: "PK=:pk",
        ExpressionAttributeValues: { ":pk": PK },
        ProjectionExpression: "PK, SK",
        ExclusiveStartKey: cursor,
        ConsistentRead: true,
      }),
    );
    keys.push(...(res.Items || []));
    cursor = res.LastEvaluatedKey;
  } while (cursor);

  for (let i = 0; i < keys.length; i += 25) {
    const chunk = keys.slice(i, i + 25);
    await ddb.send(
      new BatchWriteCommand({
        RequestItems: {
          [TableName]: chunk.map((Key) => ({ DeleteRequest: { Key } })),
        },
      }),
    );
  }
}

async function clearOldDemoReceiptIndexes(eventIds) {
  let cursor;
  const oldKeys = [];
  do {
    const res = await ddb.send(
      new QueryCommand({
        TableName,
        KeyConditionExpression: "PK=:pk",
        ExpressionAttributeValues: { ":pk": "RECEIPTS#demo" },
        ProjectionExpression: "PK, SK, eventId",
        ExclusiveStartKey: cursor,
        ConsistentRead: true,
      }),
    );
    for (const item of res.Items || []) {
      if (eventIds.includes(item.eventId)) oldKeys.push({ PK: item.PK, SK: item.SK });
    }
    cursor = res.LastEvaluatedKey;
  } while (cursor);

  for (let i = 0; i < oldKeys.length; i += 25) {
    const chunk = oldKeys.slice(i, i + 25);
    await ddb.send(
      new BatchWriteCommand({
        RequestItems: {
          [TableName]: chunk.map((Key) => ({ DeleteRequest: { Key } })),
        },
      }),
    );
  }
}

async function seedEvent({
  eventId,
  eventName,
  memberSub,
  treasurerSub,
  tag,
}) {
  const PK = "EVENT#" + eventId;
  await clearEvent(PK);

  const now = Date.now();
  const ts0 = new Date(now - 7200_000).toISOString();
  const ts1 = new Date(now - 3600_000).toISOString();
  const ts2 = new Date(now - 1800_000).toISOString();

  await ddb.send(
    new PutCommand({
      TableName,
      Item: {
        PK,
        SK: "BUDGET",
        name: eventName,
        budgetPaise: 300000,
        remainingPaise: 300000,
        version: 1,
        members: ["member"],
        approvers: ["reviewer-a", "reviewer-b"],
      },
    }),
  );

  await ddb.send(
    new PutCommand({
      TableName,
      Item: {
        PK,
        SK: "AUDIT#" + randomUUID(),
        action: "Access updated",
        approver: treasurerSub,
        reason: "Judge accounts (member, reviewer-a, reviewer-b) pre-assigned",
        timestamp: ts0,
      },
    }),
  );

  const claimsSpec = [
    {
      id: randomUUID(),
      title: "Mandatory safety permit",
      purpose:
        "Municipal electrical & fire safety inspection required before booth setup",
      deadline: new Date(now + 86400_000).toISOString().slice(0, 10),
      amountPaise: 200000,
      receiptName: "safety-permit-receipt.pdf",
      createdAt: ts1,
      pdfLines: [
        "CLUB TREASURY FICTIONAL RECEIPT",
        `Event: ${eventName} (${tag})`,
        "Item: Mandatory safety permit",
        "Invoice No: CTP-101 | Amount: INR 2,000.00",
        "Vendor: Metro Civic Safety Compliance Office",
      ],
    },
    {
      id: randomUUID(),
      title: "Optional souvenir gifts",
      purpose: "Printed club stickers and welcome goodies for attendees",
      deadline: new Date(now + 10 * 86400_000).toISOString().slice(0, 10),
      amountPaise: 200000,
      receiptName: "souvenir-gifts-receipt.pdf",
      createdAt: ts2,
      pdfLines: [
        "CLUB TREASURY FICTIONAL RECEIPT",
        `Event: ${eventName} (${tag})`,
        "Item: Optional souvenir gifts",
        "Invoice No: CTP-102 | Amount: INR 2,000.00",
        "Vendor: Campus PrintWorks Studio",
      ],
    },
  ];

  for (const spec of claimsSpec) {
    const bytes = buildPdfBytes(spec.pdfLines);
    const receiptSha256 = createHash("sha256").update(bytes).digest("hex");
    const rev = randomUUID();
    const receiptKey = `live-demo/${eventId}/${spec.id}/${rev}`;

    await s3.send(
      new PutObjectCommand({
        Bucket,
        Key: receiptKey,
        Body: bytes,
        ContentType: "application/pdf",
      }),
    );

    await ddb.send(
      new PutCommand({
        TableName,
        Item: {
          PK,
          SK: "CLAIM#" + spec.id,
          id: spec.id,
          title: spec.title,
          purpose: spec.purpose,
          deadline: spec.deadline,
          amountPaise: spec.amountPaise,
          member: memberSub,
          status: "Pending",
          createdAt: spec.createdAt,
          receiptKey,
          receiptSha256,
          receiptName: spec.receiptName,
          receiptType: "application/pdf",
        },
      }),
    );

    await ddb.send(
      new PutCommand({
        TableName,
        Item: {
          PK: "RECEIPTS#demo",
          SK: `${receiptSha256}#${spec.id}#${rev}`,
          claimId: spec.id,
          eventId,
          title: spec.title,
          submittedAt: spec.createdAt,
        },
      }),
    );

    await ddb.send(
      new PutCommand({
        TableName,
        Item: {
          PK,
          SK: "AUDIT#" + randomUUID(),
          claimId: spec.id,
          action: "Submitted",
          approver: memberSub,
          reason: spec.purpose,
          timestamp: spec.createdAt,
        },
      }),
    );
  }
}

async function main() {
  const stack = aws(
    "cloudformation",
    "describe-stacks",
    "--stack-name",
    "club-treasury-live",
  ).Stacks[0];
  const outputs = Object.fromEntries(
    stack.Outputs.map((o) => [o.OutputKey, o.OutputValue]),
  );
  const users = aws("cognito-idp", "list-users", "--user-pool-id", outputs.Pool)
    .Users;
  const subOf = (username) =>
    users
      .find((u) => u.Username === username)
      ?.Attributes?.find((a) => a.Name === "sub")?.Value || username;

  const memberSub = subOf("member");
  const treasurerSub = subOf("treasurer");

  const shareableId = "recording-16a9ac8a552c49869c70c3f58c54e012";
  const replayId = "replay-techfest-demo";

  await clearOldDemoReceiptIndexes([shareableId, replayId]);

  await seedEvent({
    eventId: shareableId,
    eventName: "Campus TechFest — Judge Demo",
    memberSub,
    treasurerSub,
    tag: "shareable-primary",
  });
  await seedEvent({
    eventId: replayId,
    eventName: "Campus TechFest — Fresh Replay",
    memberSub,
    treasurerSub,
    tag: "fresh-replay",
  });

  console.log(
    JSON.stringify(
      {
        seeded: true,
        shareableEvent: {
          id: shareableId,
          name: "Campus TechFest — Judge Demo",
          budgetPaise: 300000,
          remainingPaise: 300000,
          pendingClaims: 2,
          amountEachPaise: 200000,
        },
        replayEvent: {
          id: replayId,
          name: "Campus TechFest — Fresh Replay",
          budgetPaise: 300000,
          remainingPaise: 300000,
          pendingClaims: 2,
          amountEachPaise: 200000,
        },
      },
      null,
      2,
    ),
  );
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
