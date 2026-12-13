const assert = require("node:assert/strict");
const {
  buildOtpMimeMessage,
  sendOtpViaGmailApi,
} = require("../services/live/handler.cjs");

async function main() {
  const mime = buildOtpMimeMessage({
    sender: "nirmalyaghosh2127@gmail.com\r\nBcc: evil@example.com",
    to: "member@example.com\nX-Test: 1",
    code: "482913\r\n",
  });

  assert.ok(mime.includes("\r\n"), "MIME message must use CRLF line endings");
  assert.ok(
    mime.includes("From: Club Treasury <nirmalyaghosh2127@gmail.comBcc: evil@example.com>"),
    "MIME sender must strip CRLF",
  );
  assert.ok(!mime.includes("\r\nBcc:"), "Header injection via sender must be blocked");
  assert.ok(!mime.includes("\nX-Test:"), "Header injection via recipient must be blocked");

  const cleanMime = buildOtpMimeMessage({
    sender: "nirmalyaghosh2127@gmail.com",
    to: "member@example.com",
    code: "482913",
  });
  assert.ok(cleanMime.includes("From: Club Treasury <nirmalyaghosh2127@gmail.com>\r\n"));
  assert.ok(cleanMime.includes("To: member@example.com\r\n"));
  assert.ok(cleanMime.includes("Reply-To: nirmalyaghosh2127@gmail.com\r\n"));
  assert.ok(cleanMime.includes("Subject: Your Club Treasury verification code: 482913\r\n"));
  assert.ok(cleanMime.includes('Content-Type: multipart/alternative; boundary="club_treasury_'));
  assert.ok(cleanMime.includes('Content-Type: text/plain; charset="UTF-8"'));
  assert.ok(cleanMime.includes('Content-Type: text/html; charset="UTF-8"'));
  assert.ok(cleanMime.includes("482913"));

  const calls = [];
  await sendOtpViaGmailApi({
    email: "anyone@example.com",
    code: "915204",
    sender: "nirmalyaghosh2127@gmail.com",
    clientId: "test-client-id",
    clientSecret: "test-client-secret",
    refreshToken: "test-refresh-token",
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

  assert.equal(calls.length, 2, "Expected token exchange + Gmail send calls");
  assert.equal(calls[0].url, "https://oauth2.googleapis.com/token");
  assert.equal(calls[0].init.method, "POST");
  const tokenParams = new URLSearchParams(String(calls[0].init.body));
  assert.equal(tokenParams.get("grant_type"), "refresh_token");
  assert.equal(tokenParams.get("client_id"), "test-client-id");
  assert.equal(tokenParams.get("client_secret"), "test-client-secret");
  assert.equal(tokenParams.get("refresh_token"), "test-refresh-token");

  assert.equal(calls[1].url, "https://gmail.googleapis.com/gmail/v1/users/me/messages/send");
  assert.equal(calls[1].init.headers.Authorization, "Bearer mock-access-token");
  const sentPayload = JSON.parse(calls[1].init.body);
  const decodedRaw = Buffer.from(sentPayload.raw, "base64url").toString("utf8");
  assert.ok(decodedRaw.includes("From: Club Treasury <nirmalyaghosh2127@gmail.com>"));
  assert.ok(decodedRaw.includes("To: anyone@example.com"));
  assert.ok(decodedRaw.includes("915204"));

  await assert.rejects(
    () =>
      sendOtpViaGmailApi({
        email: "anyone@example.com",
        code: "123456",
        sender: "nirmalyaghosh2127@gmail.com",
        clientId: "cid",
        clientSecret: "csec",
        refreshToken: "bad-token",
        fetchImpl: async () => ({
          ok: false,
          status: 400,
          json: async () => ({ error: "invalid_grant" }),
        }),
      }),
    (err) => err && err.status === 503 && /invalid_grant/.test(err.message),
  );

  await assert.rejects(
    () =>
      sendOtpViaGmailApi({
        email: "anyone@example.com",
        code: "123456",
        sender: "nirmalyaghosh2127@gmail.com",
        clientId: "cid",
        clientSecret: "csec",
        refreshToken: "good-token",
        fetchImpl: async (url) => {
          if (url === "https://oauth2.googleapis.com/token") {
            return {
              ok: true,
              status: 200,
              json: async () => ({ access_token: "tok" }),
            };
          }
          return {
            ok: false,
            status: 403,
            json: async () => ({
              error: { message: "Gmail API has not been used in project before" },
            }),
          };
        },
      }),
    (err) =>
      err &&
      err.status === 503 &&
      /Gmail API has not been used in project before/.test(err.message),
  );

  console.log("OK: buildOtpMimeMessage and sendOtpViaGmailApi checks passed.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
