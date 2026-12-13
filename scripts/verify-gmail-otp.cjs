const assert = require("node:assert/strict");
const { createHmac } = require("node:crypto");
const {
  buildOtpMimeMessage,
  loadGmailConfig,
  clearGmailSecretCache,
  sendOtpViaGmailApi,
  createOtpSender,
} = require("../services/live/handler.cjs");
const { createCommunity } = require("../services/live/community.cjs");

function createMemoryDb() {
  const store = new Map();
  const k = (Key) => `${Key.PK}||${Key.SK}`;
  return {
    store,
    send: async (cmd) => {
      const name = cmd.constructor.name;
      if (name === "GetCommand") {
        return { Item: store.get(k(cmd.input.Key)) };
      }
      if (name === "QueryCommand") {
        const prefix =
          cmd.input.ExpressionAttributeValues?.[":pk"] ||
          cmd.input.ExpressionAttributeValues?.[":p"] ||
          "";
        const items = [...store.values()].filter((it) => it.PK === prefix);
        return { Items: items };
      }
      if (name === "TransactWriteCommand") {
        for (const t of cmd.input.TransactItems) {
          if (t.Put) {
            const key = k(t.Put.Item);
            const cur = store.get(key);
            if (
              t.Put.ConditionExpression === "attribute_not_exists(revision)" &&
              cur
            ) {
              throw Object.assign(new Error("Cond"), {
                name: "TransactionCanceledException",
              });
            }
            if (
              t.Put.ConditionExpression === "#r = :r" &&
              cur?.revision !== t.Put.ExpressionAttributeValues?.[":r"]
            ) {
              throw Object.assign(new Error("Cond"), {
                name: "TransactionCanceledException",
              });
            }
          }
        }
        for (const t of cmd.input.TransactItems) {
          if (t.Put) store.set(k(t.Put.Item), { ...t.Put.Item });
          if (t.Delete) store.delete(k(t.Delete.Key));
        }
        return {};
      }
      throw new Error("Unsupported command: " + name);
    },
  };
}

async function main() {
  clearGmailSecretCache();

  // 1. Plain-text MIME & header-injection hardening
  const injectedMime = buildOtpMimeMessage({
    sender: "nirmalyaghosh2127@gmail.com\r\nBcc: evil@example.com",
    to: "member@example.com\nX-Test: 1",
    code: "482913\r\n",
    expiresAt: "2026-12-13T14:20:00.000Z",
  });
  assert.ok(!injectedMime.includes("\r\nBcc:"), "Header injection via sender blocked");
  assert.ok(!injectedMime.includes("\nX-Test:"), "Header injection via recipient blocked");

  const cleanMime = buildOtpMimeMessage({
    sender: "nirmalyaghosh2127@gmail.com",
    to: "pilot.member@example.com",
    code: "482913",
    expiresAt: "2026-12-13T14:20:00.000Z",
    expiresInMinutes: 10,
  });
  assert.ok(cleanMime.includes("From: nirmalyaghosh2127@gmail.com\r\n"));
  assert.ok(cleanMime.includes("To: pilot.member@example.com\r\n"));
  assert.ok(cleanMime.includes("Reply-To: nirmalyaghosh2127@gmail.com\r\n"));
  assert.ok(
    cleanMime.includes("Subject: Your Club Treasury verification code\r\n"),
    "Subject must match 'Your Club Treasury verification code' without OTP",
  );
  assert.ok(
    cleanMime.includes('Content-Type: text/plain; charset="UTF-8"\r\n'),
    "Must send plain-text MIME message",
  );
  assert.ok(cleanMime.includes("482913"));
  assert.ok(cleanMime.includes("10 minutes"));
  assert.ok(cleanMime.includes("2026-12-13T14:20:00.000Z"));
  assert.ok(/ignore this email/i.test(cleanMime));

  // 2. Secrets Manager config loading & unconfigured error
  await assert.rejects(
    () =>
      loadGmailConfig({
        secretId: "club-treasury-live/gmail-otp",
        getSecret: async () => JSON.stringify({ configured: false }),
      }),
    (err) => err && err.status === 503 && /not authorized yet/i.test(err.message),
  );

  // 3. Successful Gmail API send using Secrets Manager JSON (dedicated OAuth client)
  const calls = [];
  await sendOtpViaGmailApi({
    email: "dalimondal75@gmail.com",
    code: "915204",
    expiresAt: "2026-12-13T14:20:00.000Z",
    secretId: "club-treasury-live/gmail-otp",
    getSecret: async () =>
      JSON.stringify({
        client_id: "dedicated-gmail-client-id",
        client_secret: "dedicated-gmail-client-secret",
        refresh_token: "dedicated-gmail-refresh-token",
        sender: "nirmalyaghosh2127@gmail.com",
      }),
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      if (url === "https://oauth2.googleapis.com/token") {
        return {
          ok: true,
          status: 200,
          json: async () => ({ access_token: "mock-access-token" }),
        };
      }
      if (url === "https://gmail.googleapis.com/gmail/v1/users/me/messages/send") {
        return {
          ok: true,
          status: 200,
          json: async () => ({ id: "msg_123" }),
        };
      }
      throw new Error("Unexpected URL: " + url);
    },
  });
  assert.equal(calls.length, 2);
  const tokenParams = new URLSearchParams(String(calls[0].init.body));
  assert.equal(tokenParams.get("client_id"), "dedicated-gmail-client-id");
  assert.equal(tokenParams.get("client_secret"), "dedicated-gmail-client-secret");
  assert.equal(tokenParams.get("refresh_token"), "dedicated-gmail-refresh-token");
  const decodedRaw = Buffer.from(
    JSON.parse(calls[1].init.body).raw,
    "base64url",
  ).toString("utf8");
  assert.ok(decodedRaw.includes("From: nirmalyaghosh2127@gmail.com"));
  assert.ok(decodedRaw.includes("To: dalimondal75@gmail.com"));
  assert.ok(decodedRaw.includes("915204"));

  // 4. Revoked token & Gmail quota/rate-limit handling (and NO silent SES fallback)
  let sesCalled = false;
  const gmailOnlySender = createOtpSender({
    provider: "gmail",
    secretId: "club-treasury-live/gmail-otp",
    sesFrom: "nirmalyaghosh2127@gmail.com",
    getSecret: async () =>
      JSON.stringify({
        client_id: "cid",
        client_secret: "csec",
        refresh_token: "revoked-token",
        sender: "nirmalyaghosh2127@gmail.com",
      }),
    fetchImpl: async () => ({
      ok: false,
      status: 400,
      json: async () => ({ error: "invalid_grant" }),
    }),
    sesSender: async () => {
      sesCalled = true;
    },
  });
  await assert.rejects(
    () => gmailOnlySender("user@example.com", "123456"),
    (err) => err && err.status === 503 && /expired or been revoked/i.test(err.message),
  );
  assert.equal(sesCalled, false, "Gmail provider must NEVER fall back to SES");

  await assert.rejects(
    () =>
      sendOtpViaGmailApi({
        email: "user@example.com",
        code: "123456",
        sender: "nirmalyaghosh2127@gmail.com",
        clientId: "cid",
        clientSecret: "csec",
        refreshToken: "tok",
        fetchImpl: async (url) =>
          url === "https://oauth2.googleapis.com/token"
            ? { ok: true, status: 200, json: async () => ({ access_token: "at" }) }
            : {
                ok: false,
                status: 429,
                json: async () => ({
                  error: {
                    message: "User-rate limit exceeded",
                    errors: [{ reason: "userRateLimitExceeded" }],
                  },
                }),
              },
      }),
    (err) => err && err.status === 429 && /rate limit/i.test(err.message),
  );

  // Explicit SES mode works only when provider === "ses"
  const sesOnlySender = createOtpSender({
    provider: "ses",
    sesFrom: "nirmalyaghosh2127@gmail.com",
    sesSender: async () => {
      sesCalled = true;
    },
  });
  await sesOnlySender("user@example.com", "123456");
  assert.equal(sesCalled, true, "Explicit SES provider must invoke SES sender");

  // 5. Community onboarding invariants: failed delivery, wrong code, expiry, resend cap, single-use
  const db = createMemoryDb();
  let now = 1_700_000_000_000;
  let deliverBehavior = "fail";
  const sent = [];
  const community = createCommunity({
    db,
    TableName: "mem-table",
    otpSecret: "test-otp-secret-at-least-32-chars!!",
    founderEmail: "nirmalyaghosh2127@gmail.com",
    autoVerifyFounder: true,
    clock: () => now,
    sendCode: async (email, code, meta) => {
      if (deliverBehavior === "fail") {
        throw Object.assign(new Error("Gmail provider unavailable"), { status: 503 });
      }
      sent.push({ email, code, meta });
    },
  });
  const pilotIdentity = { sub: "sub-pilot", email: "pilot@example.com", verified: true };

  // Non-founder status before OTP exposes maskedEmail and zero cooldown (founder auto-verifies, non-founder must verify OTP)
  const initialStatus = await community.handle("status", pilotIdentity, {});
  assert.equal(initialStatus.verified, false);
  assert.equal(initialStatus.maskedEmail, "pi***t@example.com");
  assert.equal(initialStatus.otpCooldownSeconds, 0);
  assert.equal(initialStatus.hasActiveCode, false);

  // Failed delivery must throw 503, store NO active hash, and allow retry without 60s lockout
  await assert.rejects(
    () => community.handle("send", pilotIdentity, {}),
    (err) => err && err.status === 503,
  );
  const afterFail = db.store.get("COMMUNITY#AWS-GLITCH#OTP||sub-pilot");
  assert.equal(afterFail.hash, undefined, "Failed send must not store an active OTP hash");
  assert.equal(afterFail.sentAt, 0, "Failed send must not impose 60s cooldown");
  const statusAfterFail = await community.handle("status", pilotIdentity, {});
  assert.equal(statusAfterFail.otpCooldownSeconds, 0);
  assert.equal(statusAfterFail.hasActiveCode, false);

  // Immediate retry succeeds once Gmail recovers
  deliverBehavior = "ok";
  const sendOk = await community.handle("send", pilotIdentity, {});
  assert.equal(sendOk.sent, true);
  assert.equal(sendOk.cooldownSeconds, 60);
  assert.equal(sendOk.maskedEmail, "pi***t@example.com");
  const statusAfterSend = await community.handle("status", pilotIdentity, {});
  assert.equal(statusAfterSend.otpCooldownSeconds, 60);
  assert.equal(statusAfterSend.hasActiveCode, true);
  assert.equal(sent.length, 1);
  const activeOtp = sent[0].code;

  // Immediate resend within 60s blocked
  await assert.rejects(
    () => community.handle("send", pilotIdentity, {}),
    (err) => err && err.status === 429 && /one minute/i.test(err.message),
  );

  // Wrong code rejected, valid code succeeds once for non-founder (leaving role null for role picker), and reusing consumed code fails
  await assert.rejects(
    () => community.handle("verify", pilotIdentity, { code: "000000" }),
    (err) => err && err.status === 400 && /Incorrect code/.test(err.message),
  );
  const verified = await community.handle("verify", pilotIdentity, { code: activeOtp });
  assert.equal(verified.verified, true);
  const verifiedStatus = await community.handle("status", pilotIdentity, {});
  assert.equal(verifiedStatus.verified, true);
  assert.equal(verifiedStatus.role, null, "Non-founder must still pick a role after OTP");
  assert.equal(
    db.store.get("COMMUNITY#AWS-GLITCH#OTP||sub-pilot").hash,
    undefined,
    "Consumed OTP hash must be deleted after verification",
  );
  // Attempting to reuse a consumed code even after profile resets to unverified fails with 400
  const resetKey = "COMMUNITY#AWS-GLITCH||USER#sub-pilot";
  const savedUser = db.store.get(resetKey);
  db.store.delete(resetKey);
  await assert.rejects(
    () => community.handle("verify", pilotIdentity, { code: activeOtp }),
    (err) => err && err.status === 400 && /expired or locked/i.test(err.message),
  );
  db.store.set(resetKey, savedUser);

  // Expired OTP check (10+ minutes later) with email-changed second verification
  const pilotChanged = { sub: "sub-pilot", email: "pilot2@example.com", verified: true };
  now += 120_000;
  await community.handle("send", pilotChanged, {});
  const secondOtp = sent[1].code;
  now += 600_001; // > 10 minutes
  await assert.rejects(
    () => community.handle("verify", pilotChanged, { code: secondOtp }),
    (err) => err && err.status === 400 && /expired/i.test(err.message),
  );

  // Hourly resend cap (> 5 sends in 1h)
  const capIdentity = { sub: "sub-cap", email: "cap@example.com", verified: true };
  for (let i = 0; i < 5; i++) {
    now += 65_000;
    await community.handle("send", capIdentity, {});
  }
  now += 65_000;
  await assert.rejects(
    () => community.handle("send", capIdentity, {}),
    (err) => err && err.status === 429 && /Too many codes/i.test(err.message),
  );

  console.log(
    "OK: Gmail Secrets Manager sender, no-SES-fallback, MIME format, rate limits, expiry, and single-use OTP checks passed.",
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
