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
  reason?: string;
  purpose?: string;
  deadline?: string;
};
type Priority = {
  id: string;
  eventName?: string;
  title: string;
  reason: string;
  score: number;
  amountPaise: number;
  fund: boolean;
};
type Ledger = {
  role: string;
  ranking: Priority[];
  budget: {
    version: number;
    name: string;
    members?: string[];
    approvers?: string[];
    budgetPaise: number;
    remainingPaise: number;
  };
  claims: Claim[];
  audit: {
    SK: string;
    action: string;
    reason?: string;
    claimId?: string;
    timestamp: string;
    approver: string;
  }[];
};
export default function LiveLedger() {
  const [event, setEvent] = useState(""),
    [token, login] = useState(""),
    [ledger, set] = useState<Ledger>(),
    [busy, setBusy] = useState(false),
    [msg, say] = useState("");
  const [showPassword, show] = useState(false);
  const [account, chooseAccount] = useState("judge");
  const [preview, openPreview] = useState(false),
    [winner, approvePreview] = useState("");
  const [directory, setDirectory] = useState<{ id: string; name: string }[]>(
    [],
  );
  const [portfolio, setPortfolio] = useState<Priority[]>([]);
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
  async function request(path = "", body?: object, target = event) {
    const r = await fetch(
      base + "/events/" + encodeURIComponent(target) + path,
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
    let active = true;
    if (token && event)
      void run(async () => {
        const { events } = await request("", undefined, "_directory");
        if (!active) return;
        setDirectory(events);
        setPortfolio([]);
        if (!events.some((x: { id: string }) => x.id === event)) {
          set(undefined);
          if (events.length) setEvent(events[0].id);
          else say("No assigned events. Ask the treasurer for access.");
          return;
        }
        const result = await request();
        if (active) set(result);
        if (result.role === "Treasurer") {
          const plan = await request("/portfolio");
          if (active) setPortfolio(plan.ranking);
        }
      });
    return () => {
      active = false;
    };
  }, [token, event]);
  async function signin(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    if (f.get("user") === "judge") {
      if (f.get("password") !== "CodeQuestDemo") {
        say("Use the public demo password: CodeQuestDemo");
        return;
      }
      say("");
      approvePreview("");
      openPreview(true);
      return;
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
              USERNAME:
                f.get("user") === "other"
                  ? String(f.get("username") || "").trim()
                  : f.get("user"),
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
  async function mutate(path: string, fields: object) {
    await run(async () => {
      const next = await request(path, {
        ...fields,
        version: ledger?.budget.version,
      });
      set(next);
      if (next.role === "Treasurer")
        setPortfolio((await request("/portfolio")).ranking);
      say("Ledger updated.");
    });
  }
  function ranking(list: Priority[]) {
    return list.length ? (
      <ol>
        {list.map((r, i) => (
          <li className="entry" key={r.id}>
            <div>
              <b>
                {i + 1}. {r.title}
              </b>
              <p>
                {r.eventName} · {r.reason} · Score {r.score}
              </p>
            </div>
            <span>
              {money(r.amountPaise)} · {r.fund ? "Fund" : "Defer"}
            </span>
          </li>
        ))}
      </ol>
    ) : (
      <p>No pending work.</p>
    );
  }
  return (
    <main className="live">
      <div className="treasury-atmosphere" aria-hidden="true"><span /><span /></div>
      <header className="mast">
        <div className="wordmark">
          <i>
            <Landmark size={23} />
          </i>
          Club Treasury
        </div>
        <span>
          {process.env.NEXT_PUBLIC_COMMUNITY_CLIENT_ID ? (
            <a href="/community/">Community workspace</a>
          ) : (<>CodeQuest <em>/</em> AWS GLITCH</>)}
        </span>
      </header>
      {!event ? (
        <p role="status">Opening workspace…</p>
      ) : preview ? (
        <section className="treasury-demo">
          <small>PUBLIC JUDGE DEMO · LOCAL SIMULATION</small>
          <h1>Reimbursement ledger</h1>
          <p>
            Try approving a fictional expense against a ₹3,000 budget. Changes
            apply only to this rehearsal.
          </p>
          <div className="metrics">
            <article>
              <small>Event budget</small>
              <strong>{money(300000)}</strong>
            </article>
            <article>
              <small>Remaining</small>
              <strong key={winner || "starting"} className="treasury-value">{money(winner ? 100000 : 300000)}</strong>
              <div role="meter" aria-label="Budget remaining" aria-valuemin={0} aria-valuemax={3000} aria-valuenow={winner ? 1000 : 3000} className="treasury-meter">
                <span className={winner ? "spent" : ""} />
              </div>
            </article>
          </div>
          {["Mandatory safety permit", "Decorative banners"].map((title) => (
            <article className={winner === title ? "entry is-approved" : "entry"} key={title}>
              <div>
                <b>{title}</b>
                <p>
                  {money(200000)} · <span className={winner === title ? "approved" : "pending"}>{winner === title ? "Approved" : "Pending"}</span>
                </p>
              </div>
              <button
                disabled={winner === title}
                onClick={() => {
                  if (!winner && title !== "Mandatory safety permit") {
                    say("Fund the safety permit first.");
                    return;
                  }
                  if (winner) {
                    say("Insufficient funds. Claim remains pending.");
                    return;
                  }
                  approvePreview(title);
                  say("Approval recorded in this rehearsal.");
                }}
              >
                Approve
              </button>
            </article>
          ))}
          <p role="status">{msg}</p>
          <div className="tools">
            <button
              onClick={() => {
                approvePreview("");
                say("");
              }}
            >
              Reset demo
            </button>
            <button
              onClick={() => {
                openPreview(false);
                say("");
              }}
            >
              Exit demo
            </button>
          </div>
        </section>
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
            <div
              className="treasury-scene"
              aria-hidden="true"
              onPointerMove={(e) => {
                if (e.pointerType !== "mouse" || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
                const box = e.currentTarget.getBoundingClientRect();
                e.currentTarget.style.setProperty("--pitch", `${(0.5 - (e.clientY - box.top) / box.height) * 18}deg`);
                e.currentTarget.style.setProperty("--yaw", `${((e.clientX - box.left) / box.width - 0.5) * 24}deg`);
              }}
              onPointerLeave={(e) => {
                e.currentTarget.style.removeProperty("--pitch");
                e.currentTarget.style.removeProperty("--yaw");
              }}
            >
              <div className="treasury-grid" />
              <div className="treasury-orbit" />
              <div className="treasury-hover">
                <div className="treasury-sculpture">
                  <div className="treasury-plate treasury-plate-back" />
                  <div className="treasury-plate treasury-plate-middle" />
                  <div className="treasury-plate treasury-plate-front">
                    <div className="treasury-receipt-icon"><ReceiptText size={24} /></div>
                    <strong>Expense review</strong>
                    <div className="treasury-bars"><i /><i /><i /><i /><i /></div>
                  </div>
                  <div className="treasury-stamp"><CheckCheck size={22} /></div>
                </div>
              </div>
            </div>
          </section>
          <form className="accessForm" method="post" onSubmit={signin}>
            <ShieldCheck size={27} aria-hidden="true" />
            <h2>Sign in to Club Treasury</h2>
            <p>
              Select an account and enter the password issued for that account.
            </p>
            <label>
              Demo account
              <select
                name="user"
                value={account}
                onChange={(e) => {
                  chooseAccount(e.target.value);
                  say("");
                }}
              >
                <option value="judge">
                  Public judge demo · Practice ledger
                </option>
                <option value="treasurer">Treasurer · Final decisions</option>
                <option value="reviewer-a">Reviewer A · Approver</option>
                <option value="reviewer-b">Reviewer B · Approver</option>
                <option value="member">Club member · Submitter</option>
                <option value="other">Other assigned account</option>
              </select>
            </label>
            {account === "other" && (
              <label>
                Cognito username
                <input name="username" autoComplete="username" required />
              </label>
            )}
            <label htmlFor="demo-password">
              {account === "judge"
                ? "Demo password: CodeQuestDemo"
                : "Account password"}
            </label>
            <div className="passwordBox">
              <input
                key={account}
                defaultValue={account === "judge" ? "CodeQuestDemo" : ""}
                id="demo-password"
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
            <label>
              Assigned event
              <select
                value={event}
                disabled={busy}
                onChange={(e) => {
                  set(undefined);
                  setEvent(e.target.value);
                }}
              >
                {directory.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
              </select>
            </label>
            <button
              disabled={busy}
              onClick={() =>
                run(async () => {
                  const { events } = await request("", undefined, "_directory");
                  setDirectory(events);
                  set(undefined);
                  setPortfolio([]);
                  if (!events.some((x: { id: string }) => x.id === event)) {
                    if (events.length) setEvent(events[0].id);
                    else say("No assigned events.");
                    return;
                  }
                  const next = await request();
                  set(next);
                  if (next.role === "Treasurer")
                    setPortfolio((await request("/portfolio")).ranking);
                })
              }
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
          {groups.includes("Treasurer") && (
            <details>
              <summary>Create an event</summary>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const f = new FormData(e.currentTarget);
                  void run(async () => {
                    const id = crypto.randomUUID();
                    await request(
                      "/create",
                      {
                        name: f.get("name"),
                        amountPaise: Math.round(Number(f.get("amount")) * 100),
                      },
                      id,
                    );
                    set(undefined);
                    setEvent(id);
                  });
                }}
              >
                <label>
                  Event name
                  <input name="name" required maxLength={100} />
                </label>
                <label>
                  Budget (₹)
                  <input
                    name="amount"
                    type="number"
                    min="0"
                    step=".01"
                    required
                  />
                </label>
                <button disabled={busy}>Create event</button>
              </form>
            </details>
          )}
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
              {ledger.role === "Treasurer" && (
                <section key={event}>
                  <h2>Treasurer controls</h2>
                  <details>
                    <summary>Manage assigned accounts</summary>
                    <form
                      key={ledger.budget.version}
                      onSubmit={(e) => {
                        e.preventDefault();
                        const f = new FormData(e.currentTarget);
                        const names = (k: string) =>
                          String(f.get(k) || "")
                            .split(",")
                            .map((x) => x.trim())
                            .filter(Boolean);
                        void mutate("/access", {
                          members: names("members"),
                          approvers: names("approvers"),
                        });
                      }}
                    >
                      <label>
                        Member usernames, comma separated
                        <input
                          name="members"
                          defaultValue={ledger.budget.members?.join(", ")}
                        />
                      </label>
                      <label>
                        Approver usernames, comma separated
                        <input
                          name="approvers"
                          defaultValue={ledger.budget.approvers?.join(", ")}
                        />
                      </label>
                      <button disabled={busy}>Save access</button>
                    </form>
                  </details>
                  <details>
                    <summary>Adjust event budget</summary>
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        const f = new FormData(e.currentTarget);
                        void mutate("/budget", {
                          amountPaise: Math.round(
                            Number(f.get("amount")) * 100,
                          ),
                          reason: f.get("reason"),
                        });
                      }}
                    >
                      <label>
                        Revised total budget (₹)
                        <input
                          name="amount"
                          type="number"
                          min="0"
                          step=".01"
                          required
                        />
                      </label>
                      <label>
                        Reason
                        <input name="reason" maxLength={500} required />
                      </label>
                      <button disabled={busy}>Update and recalculate</button>
                    </form>
                  </details>
                  <h2>Club funding priorities</h2>
                  <p>
                    Pending work across all events, ranked against the club’s
                    combined unspent funds. Adjust event allocations before
                    approving work.
                  </p>
                  {ranking(portfolio)}
                </section>
              )}
              {ledger.role !== "Member" && (
                <section>
                  <h2>Event funding order</h2>
                  <p>
                    The text classifier estimates operational importance. Nearer
                    deadlines add urgency. Review the evidence before deciding.
                  </p>
                  {ranking(ledger.ranking)}
                </section>
              )}
              {ledger.role === "Member" && (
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
                        purpose: f.get("purpose"),
                        deadline: f.get("deadline"),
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
                    Work purpose
                    <input
                      name="purpose"
                      maxLength={500}
                      placeholder="What depends on this expense?"
                    />
                  </label>
                  <label>
                    Needed by
                    <input type="date" name="deadline" />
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
                    {c.purpose && <p>{c.purpose}</p>}
                    {c.reason && (
                      <p>
                        <b>Review note</b> · {c.reason}
                      </p>
                    )}
                    {((ledger.role !== "Member" && c.status === "Pending") ||
                      (ledger.role === "Member" &&
                        c.status === "Clarification requested")) && (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          const f = new FormData(e.currentTarget);
                          const op = (
                            e.nativeEvent as SubmitEvent
                          ).submitter?.getAttribute("value");
                          if (op)
                            void mutate("/claims/" + c.id + "/" + op, {
                              reason: f.get("reason"),
                            });
                        }}
                      >
                        <label>
                          {ledger.role === "Member"
                            ? "Your clarification"
                            : "Decision reason"}
                          <input name="reason" required maxLength={500} />
                        </label>
                        {ledger.role === "Member" ? (
                          <button value="reply" disabled={busy}>
                            Send clarification
                          </button>
                        ) : (
                          <div className="tools">
                            {ledger.role === "Treasurer" && (
                              <button
                                value="approve"
                                disabled={
                                  busy ||
                                  ledger.ranking.find((r) => r.fund)?.id !==
                                    c.id
                                }
                              >
                                Approve funding
                              </button>
                            )}
                            <button value="clarify" disabled={busy}>
                              Request clarification
                            </button>
                            <button value="reject" disabled={busy}>
                              Reject
                            </button>
                          </div>
                        )}
                      </form>
                    )}
                  </article>
                ))}
              </section>
              <section>
                <h2>Decision history</h2>
                {ledger.audit.length === 0
                  ? "No decisions recorded."
                  : ledger.audit.map((a) => (
                      <p key={a.SK}>
                        {ledger.claims.find((c) => c.id === a.claimId)?.title} ·{" "}
                        {a.action} · {a.reason}{" "}
                        {new Date(a.timestamp).toLocaleString()} · Recorded by{" "}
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
