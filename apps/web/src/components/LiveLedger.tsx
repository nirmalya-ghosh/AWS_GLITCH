"use client";
import { useEffect, useState, FormEvent } from "react";
const base = process.env.NEXT_PUBLIC_API_URL!;
const client = process.env.NEXT_PUBLIC_COGNITO_CLIENT_ID!;
const money = (n: number) =>
  (n / 100).toLocaleString("en-IN", { style: "currency", currency: "INR" });
type Claim = {
  id: string;
  title: string;
  amountPaise: number;
  status: string;
  receiptKey?: string;
};
type Ledger = {
  budget: { budgetPaise: number; remainingPaise: number };
  claims: Claim[];
  audit: { claimId: string; timestamp: string; approver: string }[];
};
export default function LiveLedger() {
  const [event, setEvent] = useState(""),
    [token, login] = useState(""),
    [ledger, set] = useState<Ledger>(),
    [busy, setBusy] = useState(false),
    [msg, say] = useState("");
  const groups: string[] = token
    ? JSON.parse(
        atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")),
      )["cognito:groups"] || []
    : [];
  useEffect(() => {
    setEvent(
      new URLSearchParams(location.search).get("event") ||
        process.env.NEXT_PUBLIC_DEMO_EVENT!,
    );
    login(sessionStorage.getItem("treasury-token") || "");
  }, []);
  async function request(path = "", body?: object) {
    const r = await fetch(
      base + "/events/" + encodeURIComponent(event) + path,
      {
        method: body ? "POST" : "GET",
        headers: {
          Authorization: "Bearer " + token,
          ...(body ? { "Content-Type": "application/json" } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        cache: "no-store",
      },
    );
    const data = await r.json();
    if (!r.ok) {
      if (r.status === 401) {
        sessionStorage.removeItem("treasury-token");
        login("");
        set(undefined);
      }
      throw Error(data.error || data.message || "Request failed");
    }
    return data;
  }
  async function run(fn: () => Promise<void>) {
    setBusy(true);
    say("");
    try {
      await fn();
    } catch (e) {
      say((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    if (token && event) void run(async () => set(await request()));
  }, [token, event]);
  async function signin(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    await run(async () => {
      const r = await fetch(
        "https://cognito-idp.ap-southeast-2.amazonaws.com/",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/x-amz-json-1.1",
            "X-Amz-Target": "AWSCognitoIdentityProviderService.InitiateAuth",
          },
          body: JSON.stringify({
            AuthFlow: "USER_PASSWORD_AUTH",
            ClientId: client,
            AuthParameters: {
              USERNAME: f.get("user"),
              PASSWORD: f.get("password"),
            },
          }),
        },
      );
      const d = await r.json();
      if (!d.AuthenticationResult)
        throw Error(d.message || "Unable to sign in");
      const t = d.AuthenticationResult.AccessToken;
      sessionStorage.setItem("treasury-token", t);
      login(t);
    });
  }
  const pending = ledger?.claims.filter((c) => c.status === "Pending") || [];
  async function approve(ids: string[]) {
    await run(async () => {
      const outcomes = await Promise.allSettled(
        ids.map((id) => request("/claims/" + id + "/approve", {})),
      );
      set(await request());
      say(
        outcomes
          .map((o) =>
            o.status === "fulfilled" ? "Approval committed" : o.reason.message,
          )
          .join(" · "),
      );
    });
  }
  return (
    <main className="live">
      <header>
        <b>CT / Club Treasury</b>
        <span>AWS GLITCH · Sydney</span>
      </header>
      <section>
        <small>EVENT TREASURY</small>
        <h1>Reimbursement ledger</h1>
        <p>{event}</p>
      </section>
      {!event ? <p role="status">Opening event…</p> : !token ? (
        <form method="post" onSubmit={signin}>
          <h2>Sign in to review the event</h2>
          <label>
            Demo username
            <input name="user" autoComplete="username" required />
          </label>
          <label>
            Password
            <input
              name="password"
              autoComplete="current-password"
              type="password"
              required
            />
          </label>
          <button disabled={busy}>Sign in</button>
        </form>
      ) : (
        <>
          <div className="tools">
            <b>{groups.join(" / ")}</b>
            <button
              disabled={busy}
              onClick={() => run(async () => set(await request()))}
            >
              Refresh ledger
            </button>
            <button
              disabled={busy}
              onClick={() => {
                sessionStorage.removeItem("treasury-token");
                login("");
                set(undefined);
              }}
            >
              Sign out
            </button>
          </div>
          {ledger && (
            <>
              <div className="metrics">
                {[
                  ["Budget", money(ledger.budget.budgetPaise)],
                  ["Remaining", money(ledger.budget.remainingPaise)],
                  ["Pending claims", pending.length],
                ].map(([label, value]) => (
                  <article key={label}>
                    <small>{label}</small>
                    <strong>{value}</strong>
                  </article>
                ))}
              </div>
              {groups.includes("Member") && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const form = e.currentTarget,
                      f = new FormData(form);
                    void run(async () => {
                      const file = f.get("receipt") as File;
                      let receipt;
                      if (file?.size) {
                        if (file.size > 1048576)
                          throw Error("Maximum receipt size is 1 MB");
                        const bytes = new Uint8Array(await file.arrayBuffer());
                        receipt = btoa(
                          Array.from(bytes, (b) => String.fromCharCode(b)).join(
                            "",
                          ),
                        );
                      }
                      await request("/claims", {
                        title: f.get("title"),
                        amountPaise: Math.round(Number(f.get("amount")) * 100),
                        receipt,
                      });
                      set(await request());
                      form.reset();
                      say("Claim submitted");
                    });
                  }}
                >
                  <h2>Submit a claim</h2>
                  <label>
                    Description
                    <input name="title" required maxLength={100} />
                  </label>
                  <label>
                    Amount (₹)
                    <input
                      name="amount"
                      required
                      type="number"
                      min=".01"
                      max="9999999"
                      step=".01"
                    />
                  </label>
                  <label>
                    Fictional receipt (optional, 1 MB)
                    <input name="receipt" type="file" />
                  </label>
                  <button disabled={busy}>Submit claim</button>
                </form>
              )}
              <section>
                <h2>Claims</h2>
                {ledger.claims.map((c) => (
                  <article className="entry" key={c.id}>
                    <div>
                      <b>{c.title}</b>
                      <p>
                        {c.status} · {money(c.amountPaise)}
                      </p>
                    </div>
                    {c.receiptKey && (
                      <button
                        disabled={busy}
                        onClick={() =>
                          run(async () => {
                            const { data } = await request(
                              "/claims/" + c.id + "/receipt",
                            );
                            const a = document.createElement("a");
                            a.href =
                              "data:application/octet-stream;base64," + data;
                            a.download = "demo-receipt";
                            a.click();
                          })
                        }
                      >
                        Download receipt
                      </button>
                    )}
                    {groups.includes("Approver") && c.status === "Pending" && (
                      <button disabled={busy} onClick={() => approve([c.id])}>
                        Approve
                      </button>
                    )}
                  </article>
                ))}
                {groups.includes("Approver") && pending.length === 2 && (
                  <button
                    disabled={busy}
                    onClick={() => approve(pending.map((c) => c.id))}
                  >
                    Run two approvals concurrently
                  </button>
                )}
              </section>
              <section>
                <h2>Approval history</h2>
                {ledger.audit.length === 0
                  ? "No approvals recorded."
                  : ledger.audit.map((a) => (
                      <p key={a.claimId}>
                        {ledger.claims.find((c) => c.id === a.claimId)?.title} ·{" "}
                        {new Date(a.timestamp).toLocaleString()} · Approver{" "}
                        {a.approver}
                      </p>
                    ))}
              </section>
            </>
          )}
        </>
      )}
      <p role="status">{busy ? "Loading ledger…" : msg}</p>
    </main>
  );
}
