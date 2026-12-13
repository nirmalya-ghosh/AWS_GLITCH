"use client";
import {
  Landmark,
  ShieldCheck,
  ArrowRight,
  Eye,
  EyeOff,
  ReceiptText,
  CheckCheck,
} from "lucide-react";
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
  const [showPassword, show] = useState(false);
  const [account, chooseAccount] = useState("judge");
  const [preview, openPreview] = useState(false), [winner, approvePreview] = useState("");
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
    if (f.get("user") === "judge") {
      if (f.get("password") !== "CodeQuestDemo") { say("Use the public demo password: CodeQuestDemo"); return; }
      say(""); approvePreview(""); openPreview(true); return;
    }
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
        throw Error(
          d.__type?.includes("NotAuthorized")
            ? "The password does not match this demo account. Check the selected account and use its team-issued password."
            : d.message || "Unable to sign in. Please try again.",
        );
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
      <header className="mast">
        <div className="wordmark">
          <i>
            <Landmark size={23} />
          </i>
          Club Treasury
        </div>
        <span>
          CodeQuest <em>/</em> AWS GLITCH
        </span>
      </header>
      {!event ? (
        <p role="status">Opening workspace…</p>
      ) : preview ? (
        <section><small>PUBLIC JUDGE DEMO · LOCAL SIMULATION</small><h1>Reimbursement ledger</h1><p>Try approving a fictional expense against a ₹3,000 budget. Changes apply only to this rehearsal.</p>
        <div className="metrics"><article><small>Event budget</small><strong>{money(300000)}</strong></article><article><small>Remaining</small><strong>{money(winner ? 100000 : 300000)}</strong></article></div>
        {["Workshop supplies","Stage materials"].map(title=><article className="entry" key={title}><div><b>{title}</b><p>{money(200000)} · {winner===title?"Approved":"Pending"}</p></div><button disabled={winner===title} onClick={()=>{if(winner){say("Insufficient funds. Claim remains pending.");return;}approvePreview(title);say("Approval recorded in this rehearsal.");}}>Approve</button></article>)}
        <p role="status">{msg}</p><div className="tools"><button onClick={()=>{approvePreview("");say("");}}>Reset demo</button><button onClick={()=>{openPreview(false);say("");}}>Exit demo</button></div></section>
      ) : !token ? (
        <div className="accessLayout">
          <section className="cover">
            <small>CLUB FINANCE</small>
            <h1>
              Reimbursement <br />
              workspace
            </h1>
            <p>
              Submit event expenses, review receipts and see what remains in the
              budget.
            </p>
            <div className="paperStack" aria-hidden="true">
              <div className="slip">
                <div className="slipHead">
                  <ReceiptText size={24} />
                  <strong>Expense review</strong>
                </div>
                <div className="rule" />
                <div className="rule short" />
                <div className="slipFoot">
                  <CheckCheck size={19} /> Approval ledger
                </div>
              </div>
            </div>
          </section>
          <form className="accessForm" method="post" onSubmit={signin}>
            <ShieldCheck size={27} aria-hidden="true" />
            <h2>Sign in to Club Treasury</h2>
            <p>
              Select a demo account and enter the password issued for that
              account.
            </p>
            <label>
              Demo account
              <select
                name="user"
                value={account}
                onChange={e=>{chooseAccount(e.target.value);say("");}}
              >
                <option value="judge">Public judge demo · Practice ledger</option><option value="reviewer-a">Reviewer A · Approver</option>
                <option value="reviewer-b">Reviewer B · Approver</option>
                <option value="member">Club member · Submitter</option>
              </select>
            </label>
            <label htmlFor="demo-password">{account==="judge"?"Demo password: CodeQuestDemo":"Account password"}</label>
            <div className="passwordBox">
              <input
                key={account} defaultValue={account==="judge"?"CodeQuestDemo":""} id="demo-password"
                name="password"
                autoComplete="current-password"
                type={showPassword ? "text" : "password"}
                required
                onChange={() => say("")}
                aria-describedby={msg ? "signin-message" : undefined}
              />
              <button
                type="button"
                aria-label={showPassword ? "Hide password" : "Show password"}
                onClick={() => show(!showPassword)}
              >
                {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
            {msg && (
              <p id="signin-message" role="alert">
                {msg}
              </p>
            )}
            <button className="enter" disabled={busy}>
              {busy ? "Signing in…" : "Open workspace"}
              <ArrowRight size={18} />
            </button>
            <details>
              <summary>Where do I get my password?</summary>
              <p>
                Ask the team lead for the selected demo account’s password.
                Personal email and AWS console passwords cannot be used here.
              </p>
            </details>
          </form>
        </div>
      ) : (
        <>
          <section className="ledgerTitle">
            <small>EVENT WORKSPACE</small>
            <h1>Reimbursement ledger</h1>
          </section>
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
                        <span
                          className={
                            c.status === "Approved" ? "approved" : "pending"
                          }
                        >
                          {c.status}
                        </span>{" "}
                        · {money(c.amountPaise)}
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
      {token && <p role="status">{busy ? "Loading ledger…" : msg}</p>}
    </main>
  );
}
