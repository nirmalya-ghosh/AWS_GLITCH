"use client";

import {
  useCallback,
  useEffect,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { Landmark, ShieldCheck, Users, Wallet } from "lucide-react";

const api = process.env.NEXT_PUBLIC_API_URL;
const domain = process.env.NEXT_PUBLIC_COMMUNITY_COGNITO_DOMAIN;
const client = process.env.NEXT_PUBLIC_COMMUNITY_CLIENT_ID;
const enabled = Boolean(api && domain && client);
const keys = { token: "club-community-token", login: "club-community-oauth" };
const money = (n: number) =>
  (n / 100).toLocaleString("en-IN", { style: "currency", currency: "INR" });
const paise = (value: FormDataEntryValue | null) =>
  Math.round(Number(value) * 100);
const callback = () => location.origin + "/community/";
const encode = (value: Uint8Array) =>
  btoa(String.fromCharCode(...value))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
type Group = {
  id: string;
  name: string;
  description: string;
  allowed: boolean;
  manager: boolean;
  archived: boolean;
  managers?: string[];
};
type Account = {
  sub: string;
  email: string;
  role: string | null;
  roleRequest: string | null;
};
type Join = {
  SK: string;
  group: string;
  sub: string;
  email: string;
  source: string;
  status: string;
  reason?: string;
  timestamp: string;
};
type Audit = {
  SK: string;
  action: string;
  timestamp: string;
  reason?: string;
  actor?: string;
  approver?: string;
  affected?: string;
  claimId?: string;
};
type Summary = {
  id: string;
  name: string;
  budgetPaise: number;
  remainingPaise: number;
  claimCount: number;
  pendingPaise: number;
  oldestPending?: string;
  spendingByCategory: { name: string; amountPaise: number }[];
};
type Claim = {
  id: string;
  title: string;
  amountPaise: number;
  status: string;
  reason?: string;
  receiptKey?: string;
};
type Ledger = {
  role: string;
  budget: {
    name: string;
    version: number;
    budgetPaise: number;
    remainingPaise: number;
  };
  claims: Claim[];
  ranking: { id: string; title: string; reason: string; fund: boolean }[];
  audit: Audit[];
};
type Profile = {
  verified: boolean;
  email: string;
  sub: string;
  role: string | null;
  roleRequest: string | null;
  groups?: Group[];
  requests?: Join[];
  accounts?: Account[];
  history?: Audit[];
};
type GroupView = {
  group: Group;
  manager: boolean;
  members?: { sub: string; email: string }[];
  history?: Audit[];
};

async function request<T>(
  token: string,
  path: string,
  body?: object,
): Promise<T> {
  const response = await fetch(api + "/community/" + path, {
    method: body ? "POST" : "GET",
    headers: {
      Authorization: "Bearer " + token,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
  });
  const result = await response.json();
  if (response.status === 401)
    throw Error("Session expired. Sign in with Google again.");
  if (!response.ok)
    throw Error(result.error || result.message || "Workspace request failed.");
  return result as T;
}
function Form({
  submit,
  children,
  className,
}: {
  submit: (f: FormData) => void;
  children: ReactNode;
  className?: string;
}) {
  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    submit(new FormData(e.currentTarget));
  }
  return (
    <form onSubmit={onSubmit} className={className}>
      {children}
    </form>
  );
}

export default function Community() {
  const [token, setToken] = useState(""),
    [profile, setProfile] = useState<Profile>(),
    [groupId, setGroup] = useState(""),
    [eventId, setEvent] = useState("");
  const [group, setGroupData] = useState<GroupView>(),
    [events, setEvents] = useState<Summary[]>([]),
    [ledger, setLedger] = useState<Ledger>();
  const [club, setClub] = useState<{ group: Group; events: Summary[] }[]>([]);
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState(""),
    [error, setError] = useState("");
  const groupBase = "groups/" + groupId,
    eventBase = groupBase + "/events/" + eventId;
  const run = useCallback(async (job: () => Promise<void>) => {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await job();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }, []);
  const update = useCallback(async (t: string) => {
    setProfile(await request<Profile>(t, "status"));
  }, []);
  useEffect(() => {
    if (!enabled) return;
    const restore = async () => {
      const query = new URLSearchParams(location.search),
        code = query.get("code");
      if (query.has("error")) {
        history.replaceState(null, "", callback());
        throw Error("Google sign-in was not completed. Try again.");
      }
      if (!code) {
        setToken(sessionStorage.getItem(keys.token) || "");
        return;
      }
      const pending = sessionStorage.getItem(keys.login);
      sessionStorage.removeItem(keys.login);
      history.replaceState(null, "", callback());
      if (!pending) throw Error("Sign-in session expired. Try again.");
      const { state, verifier } = JSON.parse(pending);
      if (!state || state !== query.get("state"))
        throw Error("Sign-in session did not match. Try again.");
      const response = await fetch(domain + "/oauth2/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          client_id: client!,
          redirect_uri: callback(),
          code,
          code_verifier: verifier,
        }),
      });
      const data = await response.json();
      if (!response.ok || !data.id_token)
        throw Error("Could not finish Google sign-in. Try again.");
      sessionStorage.setItem(keys.token, data.id_token);
      setToken(data.id_token);
    };
    void run(restore);
  }, [run]);
  useEffect(() => {
    if (token) void run(() => update(token));
  }, [token, run, update]);

  const activeGroup = profile?.groups?.find(
    (g) => g.id === groupId && g.allowed,
  );
  useEffect(() => {
    let active = true;
    if (token && activeGroup)
      void run(async () => {
        const [details, list] = await Promise.all([
          request<GroupView>(token, groupBase),
          request<{ events: Summary[] }>(token, groupBase + "/events"),
        ]);
        if (active) {
          setGroupData(details);
          setEvents(list.events);
        }
      });
    return () => {
      active = false;
    };
  }, [token, activeGroup, groupBase, run]);
  useEffect(() => {
    let active = true;
    if (token && activeGroup && eventId)
      void run(async () => {
        const result = await request<Ledger>(token, eventBase);
        if (active) setLedger(result);
      });
    return () => {
      active = false;
    };
  }, [token, activeGroup, eventId, eventBase, run]);
  useEffect(() => {
    let active = true;
    if (profile?.role === "Main Treasurer" && token)
      void run(async () => {
        const rows = await Promise.all(
          (profile.groups || []).map(async (group) => ({
            group,
            events: (
              await request<{ events: Summary[] }>(
                token,
                "groups/" + group.id + "/events",
              )
            ).events,
          })),
        );
        if (active) setClub(rows);
      });
    return () => {
      active = false;
    };
  }, [profile, token, run]);

  async function login() {
    const verifier = encode(crypto.getRandomValues(new Uint8Array(32))),
      state = encode(crypto.getRandomValues(new Uint8Array(24)));
    const challenge = encode(
      new Uint8Array(
        await crypto.subtle.digest(
          "SHA-256",
          new TextEncoder().encode(verifier),
        ),
      ),
    );
    sessionStorage.setItem(keys.login, JSON.stringify({ verifier, state }));
    location.assign(
      domain +
        "/oauth2/authorize?" +
        new URLSearchParams({
          identity_provider: "Google",
          client_id: client!,
          response_type: "code",
          scope: "openid email profile",
          redirect_uri: callback(),
          state,
          code_challenge: challenge,
          code_challenge_method: "S256",
        }),
    );
  }
  function logout() {
    sessionStorage.removeItem(keys.token);
    sessionStorage.removeItem(keys.login);
    location.assign(
      domain +
        "/logout?" +
        new URLSearchParams({ client_id: client!, logout_uri: callback() }),
    );
  }
  function pick(id: string) {
    setGroupData(undefined);
    setEvents([]);
    setLedger(undefined);
    setEvent("");
    setGroup(id);
  }
  function mutate(path: string, body: object) {
    void run(async () => {
      await request(token, path, body);
      await update(token);
      setMessage("Workspace updated.");
    });
  }
  function review(
    id: string,
    action: string,
    reason: FormDataEntryValue | null,
  ) {
    void run(async () => {
      setLedger(
        await request<Ledger>(
          token,
          eventBase + "/claims/" + id + "/" + action,
          { version: ledger?.budget.version, reason },
        ),
      );
      await update(token);
      setMessage("Decision saved.");
    });
  }
  const main = profile?.role === "Main Treasurer",
    staff = main || profile?.role === "Sub-Treasurer";
  return (
    <main className="live workspace">
      <header className="mast">
        <div className="wordmark">
          <i>
            <Landmark size={23} />
          </i>
          Club Treasury
        </div>
        <a href="/">Practice and existing demo</a>
      </header>
      <section className="workspace-hero">
        <small>CLUB WORKSPACE</small>
        <h1>{activeGroup ? activeGroup.name : "Community workspace"}</h1>
        <p>
          {profile?.role ||
            "Manage club groups, event budgets and reimbursements."}
        </p>
        {token && (
          <div className="tools">
            <button onClick={logout}>Sign out</button>
            <button disabled={busy} onClick={() => run(() => update(token))}>
              Refresh workspace
            </button>
          </div>
        )}
      </section>
      <div aria-busy={busy}>
        {error && (
          <p className="workspace-error" role="alert">
            {error}
          </p>
        )}
        <p role="status">{busy ? "Working…" : message}</p>
        {!enabled ? (
          <article>
            <ShieldCheck size={24} />
            <h2>Community sign-in is awaiting setup</h2>
            <p>
              Google sign-in and email delivery must be connected before
              accounts can join.
            </p>
          </article>
        ) : !token ? (
          <article>
            <ShieldCheck size={24} />
            <h2>Sign in to your club</h2>
            <button disabled={busy} onClick={() => run(login)}>
              Continue with Google
            </button>
          </article>
        ) : !profile ? null : !profile.verified ? (
          <section>
            <h2>Verify your email</h2>
            <p>
              Request a one-time code for <b>{profile.email}</b>.
            </p>
            <button
              disabled={busy}
              onClick={() =>
                run(async () => {
                  await request(token, "send", {});
                  setMessage("Check your inbox for the verification code.");
                })
              }
            >
              Send or resend code
            </button>
            <Form submit={(f) => mutate("verify", { code: f.get("code") })}>
              <label>
                Verification code
                <input
                  name="code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="[0-9]{6}"
                  maxLength={6}
                  required
                />
              </label>
              <button disabled={busy}>Verify code</button>
            </Form>
          </section>
        ) : !profile.role ? (
          <section>
            <h2>Choose your role</h2>
            {profile.roleRequest ? (
              <article>
                Your {profile.roleRequest} request is pending review by a Main
                Treasurer.
              </article>
            ) : (
              <div className="workspace-cards">
                {["Member", "Sub-Treasurer", "Main Treasurer"].map((role) => (
                  <article key={role}>
                    <h3>{role}</h3>
                    <p>
                      {role === "Member"
                        ? "Activate your profile and request group membership."
                        : "Requires approval from the Main Treasurer."}
                    </p>
                    <button
                      disabled={busy}
                      onClick={() => mutate("role", { role })}
                    >
                      Choose {role}
                    </button>
                  </article>
                ))}
              </div>
            )}
          </section>
        ) : (
          <>
            {main && (
              <section>
                <h2>Club oversight</h2>
                <div className="workspace-cards">
                  {club.map(({ group: g, events: list }) => (
                    <article key={g.id}>
                      <h3>
                        {g.name}
                        {g.archived ? " (archived)" : ""}
                      </h3>
                      <p>
                        {list.length} events ·{" "}
                        {money(
                          list.reduce((sum, e) => sum + e.remainingPaise, 0),
                        )}{" "}
                        available
                      </p>
                      <p>
                        {money(
                          list.reduce((sum, e) => sum + e.pendingPaise, 0),
                        )}{" "}
                        outstanding
                      </p>
                      {list
                        .filter(
                          (e) =>
                            e.budgetPaise > 0 &&
                            e.remainingPaise / e.budgetPaise <= 0.2,
                        )
                        .map((e) => (
                          <p key={e.id}>
                            {e.name} is at or above 80% of budget.
                          </p>
                        ))}
                    </article>
                  ))}
                </div>
                <details>
                  <summary>Role approvals and changes</summary>
                  {profile.accounts
                    ?.filter((a) => a.sub !== profile.sub)
                    .map((a) => (
                      <Form
                        key={a.sub}
                        submit={(f) =>
                          mutate("assign-role", {
                            sub: a.sub,
                            role: f.get("role"),
                          })
                        }
                      >
                        <p>
                          <b>{a.email}</b> · {a.role || "No role"}
                          {a.roleRequest ? " · Requested " + a.roleRequest : ""}
                        </p>
                        <label>
                          Assigned role
                          <select
                            name="role"
                            defaultValue={a.roleRequest || a.role || "Member"}
                          >
                            <option>Member</option>
                            <option>Sub-Treasurer</option>
                            <option>Main Treasurer</option>
                          </select>
                        </label>
                        <button disabled={busy}>Save role</button>
                      </Form>
                    ))}
                </details>
                <details>
                  <summary>Club administration history</summary>
                  <History rows={profile.history || []} />
                </details>
              </section>
            )}
            <section>
              <div className="tools">
                <h2>
                  <Users size={20} /> Club groups
                </h2>
                {(profile.groups || []).some((g) => g.allowed) && (
                  <label>
                    Active group
                    <select
                      value={groupId}
                      disabled={busy}
                      onChange={(e) => pick(e.target.value)}
                    >
                      <option value="">Choose a group</option>
                      {profile.groups
                        ?.filter((g) => g.allowed)
                        .map((g) => (
                          <option key={g.id} value={g.id}>
                            {g.name}
                          </option>
                        ))}
                    </select>
                  </label>
                )}
              </div>
              {staff && (
                <details>
                  <summary>Create a group</summary>
                  <Form
                    submit={(f) =>
                      mutate("create-group", {
                        name: f.get("name"),
                        description: f.get("description"),
                      })
                    }
                  >
                    <label>
                      Name
                      <input name="name" required maxLength={100} />
                    </label>
                    <label>
                      Description
                      <input name="description" required maxLength={500} />
                    </label>
                    <button disabled={busy}>Create group</button>
                  </Form>
                </details>
              )}
              {!profile.groups?.length && (
                <p>No groups have been created yet.</p>
              )}
              <div className="workspace-cards">
                {profile.groups?.map((g) => {
                  const join = profile.requests?.find(
                    (r) => r.group === g.id && r.sub === profile.sub,
                  );
                  return (
                    <article key={g.id}>
                      <h3>{g.name}</h3>
                      <p>{g.description}</p>
                      {g.archived && <p>Archived</p>}
                      {g.allowed ? (
                        <button disabled={busy} onClick={() => pick(g.id)}>
                          Open group
                        </button>
                      ) : (
                        <>
                          {join && (
                            <p>
                              {join.status}
                              {join.reason ? " · " + join.reason : ""}
                            </p>
                          )}
                          {join?.status !== "Pending" && (
                            <Form
                              submit={(f) =>
                                mutate("join", {
                                  group: g.id,
                                  source: f.get("source"),
                                })
                              }
                            >
                              <label>
                                Membership request
                                <select name="source">
                                  <option value="">
                                    Join as an additional group
                                  </option>
                                  {profile.groups
                                    ?.filter(
                                      (x) =>
                                        x.id !== g.id &&
                                        x.allowed &&
                                        !x.manager,
                                    )
                                    .map((x) => (
                                      <option key={x.id} value={x.id}>
                                        Transfer from {x.name}
                                      </option>
                                    ))}
                                </select>
                              </label>
                              <button disabled={busy}>Request access</button>
                            </Form>
                          )}
                        </>
                      )}
                    </article>
                  );
                })}
              </div>
            </section>
            {activeGroup && group && (
              <section>
                <h2>{group.group.name}</h2>
                <p>{group.group.description}</p>
                {main && (
                  <details>
                    <summary>Managers and archive settings</summary>
                    <Form
                      key={activeGroup.id + activeGroup.managers?.join()}
                      submit={(f) =>
                        mutate("manage-group", {
                          group: groupId,
                          archived: f.get("archived") === "on",
                          managers: f.getAll("managers"),
                        })
                      }
                    >
                      <label>
                        Managers
                        <select
                          name="managers"
                          multiple
                          defaultValue={activeGroup.managers}
                        >
                          {profile.accounts
                            ?.filter(
                              (a) =>
                                a.role === "Main Treasurer" ||
                                a.role === "Sub-Treasurer",
                            )
                            .map((a) => (
                              <option key={a.sub} value={a.sub}>
                                {a.email}
                              </option>
                            ))}
                        </select>
                      </label>
                      <label>
                        <input
                          name="archived"
                          type="checkbox"
                          defaultChecked={activeGroup.archived}
                        />{" "}
                        Archived
                      </label>
                      <button disabled={busy}>Save group settings</button>
                    </Form>
                  </details>
                )}
                {group.manager && (
                  <>
                    <details>
                      <summary>Membership requests</summary>
                      {profile.requests?.filter(
                        (r) => r.group === groupId && r.status === "Pending",
                      ).length === 0 && <p>No pending requests.</p>}
                      {profile.requests
                        ?.filter(
                          (r) => r.group === groupId && r.status === "Pending",
                        )
                        .sort((a, b) => a.timestamp.localeCompare(b.timestamp))
                        .map((r) => (
                          <Form
                            key={r.SK}
                            submit={(f) =>
                              mutate("decide", {
                                group: groupId,
                                sub: r.sub,
                                status: f.get("status"),
                                reason: f.get("reason"),
                              })
                            }
                          >
                            <p>
                              {r.email} · {r.source ? "Transfer" : "Join"} ·{" "}
                              {new Date(r.timestamp).toLocaleDateString()}
                            </p>
                            <label>
                              Decision
                              <select name="status">
                                <option>Approved</option>
                                <option>Rejected</option>
                              </select>
                            </label>
                            <label>
                              Reason
                              <input name="reason" required maxLength={500} />
                            </label>
                            <button disabled={busy || activeGroup.archived}>
                              Save decision
                            </button>
                          </Form>
                        ))}
                    </details>
                    <details>
                      <summary>Group members</summary>
                      {group.members?.map((m) => (
                        <div className="tools" key={m.sub}>
                          <p>{m.email}</p>
                          <button
                            disabled={busy || activeGroup.archived}
                            onClick={() =>
                              mutate("remove", { group: groupId, sub: m.sub })
                            }
                          >
                            Remove access
                          </button>
                        </div>
                      ))}
                      {!group.members?.length && (
                        <p>No approved memberships yet.</p>
                      )}
                    </details>
                    <details>
                      <summary>Group administration history</summary>
                      <History rows={group.history || []} />
                    </details>
                    {!activeGroup.archived && (
                      <details>
                        <summary>Create event</summary>
                        <Form
                          submit={(f) => {
                            const id = crypto.randomUUID();
                            void run(async () => {
                              await request(
                                token,
                                groupBase + "/events/" + id + "/create",
                                {
                                  name: f.get("name"),
                                  amountPaise: paise(f.get("budget")),
                                },
                              );
                              await update(token);
                              setEvent(id);
                            });
                          }}
                        >
                          <label>
                            Name
                            <input name="name" required maxLength={100} />
                          </label>
                          <label>
                            Budget in rupees
                            <input
                              name="budget"
                              type="number"
                              min="0"
                              max="9999999"
                              step=".01"
                              required
                            />
                          </label>
                          <button disabled={busy}>Create event</button>
                        </Form>
                      </details>
                    )}
                  </>
                )}
                <h3>Group events</h3>
                {!events.length && <p>No events yet.</p>}
                <div className="workspace-cards">
                  {events.map((event) => (
                    <article key={event.id}>
                      <Wallet size={18} />
                      <h3>{event.name}</h3>
                      <p>
                        {money(event.remainingPaise)} remaining ·{" "}
                        {money(event.pendingPaise)} pending
                      </p>
                      {event.oldestPending && (
                        <p>
                          Oldest pending since{" "}
                          {new Date(event.oldestPending).toLocaleDateString()}
                        </p>
                      )}
                      {event.spendingByCategory.length > 0 && (
                        <ul>
                          {event.spendingByCategory.map((c) => (
                            <li key={c.name}>
                              {c.name} · {money(c.amountPaise)}
                            </li>
                          ))}
                        </ul>
                      )}
                      <button
                        disabled={busy}
                        onClick={() => {
                          if (eventId !== event.id) {
                            setLedger(undefined);
                            setEvent(event.id);
                          }
                        }}
                      >
                        Open ledger
                      </button>
                    </article>
                  ))}
                </div>
              </section>
            )}
            {activeGroup && ledger && (
              <section>
                <div className="tools">
                  <h2>{ledger.budget.name}</h2>
                  <button
                    disabled={busy}
                    onClick={() =>
                      run(async () =>
                        setLedger(await request<Ledger>(token, eventBase)),
                      )
                    }
                  >
                    Refresh ledger
                  </button>
                </div>
                <div className="metrics">
                  <article>
                    <small>Allocated</small>
                    <strong>{money(ledger.budget.budgetPaise)}</strong>
                  </article>
                  <article>
                    <small>Remaining</small>
                    <strong>{money(ledger.budget.remainingPaise)}</strong>
                  </article>
                  <article>
                    <small>Spent</small>
                    <strong>
                      {money(
                        ledger.budget.budgetPaise -
                          ledger.budget.remainingPaise,
                      )}
                    </strong>
                  </article>
                </div>
                {!activeGroup.archived && ledger.role === "Member" && (
                  <Form
                    submit={(f) =>
                      void run(async () => {
                        const file = f.get("file") as File;
                        let receipt;
                        if (file?.size) {
                          if (file.size > 1048576)
                            throw Error("Receipt exceeds 1 MiB");
                          const bytes = new Uint8Array(
                            await file.arrayBuffer(),
                          );
                          receipt = btoa(
                            Array.from(bytes, (b) =>
                              String.fromCharCode(b),
                            ).join(""),
                          );
                        }
                        setLedger(
                          await request<Ledger>(token, eventBase + "/claims", {
                            title: f.get("title"),
                            amountPaise: paise(f.get("amount")),
                            category: f.get("category"),
                            deadline: f.get("deadline"),
                            purpose: f.get("purpose"),
                            receipt,
                          }),
                        );
                        await update(token);
                        setMessage("Claim submitted.");
                      })
                    }
                  >
                    <h3>Submit a claim</h3>
                    <label>
                      Description
                      <input name="title" required maxLength={100} />
                    </label>
                    <label>
                      Amount in rupees
                      <input
                        name="amount"
                        type="number"
                        min=".01"
                        max="9999999"
                        step=".01"
                        required
                      />
                    </label>
                    <label>
                      Category
                      <select name="category">
                        <option>Supplies</option>
                        <option>Travel</option>
                        <option>Food</option>
                        <option>Venue</option>
                        <option>Other</option>
                      </select>
                    </label>
                    <label>
                      Purpose
                      <input name="purpose" maxLength={500} />
                    </label>
                    <label>
                      Needed by
                      <input name="deadline" type="date" />
                    </label>
                    <label>
                      Fictional receipt
                      <input name="file" type="file" />
                    </label>
                    <button disabled={busy}>Submit claim</button>
                  </Form>
                )}
                {group?.manager && (
                  <>
                    <h3>Funding priorities</h3>
                    <ol>
                      {ledger.ranking.map((r) => (
                        <li key={r.id}>
                          {r.title} · {r.reason} · {r.fund ? "Fund" : "Defer"}
                        </li>
                      ))}
                    </ol>
                    {!activeGroup.archived && (
                      <details>
                        <summary>Adjust event allocation</summary>
                        <Form
                          submit={(f) =>
                            void run(async () => {
                              setLedger(
                                await request<Ledger>(
                                  token,
                                  eventBase + "/budget",
                                  {
                                    version: ledger.budget.version,
                                    amountPaise: paise(f.get("amount")),
                                    reason: f.get("reason"),
                                  },
                                ),
                              );
                              await update(token);
                            })
                          }
                        >
                          <label>
                            New budget in rupees
                            <input
                              name="amount"
                              type="number"
                              min="0"
                              max="9999999"
                              step=".01"
                              required
                            />
                          </label>
                          <label>
                            Reason
                            <input name="reason" maxLength={500} required />
                          </label>
                          <button disabled={busy}>Save budget</button>
                        </Form>
                      </details>
                    )}
                  </>
                )}
                <h3>Claims</h3>
                {!ledger.claims.length && <p>No claims yet.</p>}
                {ledger.claims.map((c) => (
                  <article key={c.id}>
                    <div className="tools">
                      <b>{c.title}</b>
                      <span>
                        {c.status} · {money(c.amountPaise)}
                      </span>
                    </div>
                    {c.reason && <p>{c.reason}</p>}
                    {c.receiptKey && (
                      <button
                        disabled={busy}
                        onClick={() =>
                          run(async () => {
                            const receipt = await request<{ data: string }>(
                              token,
                              eventBase + "/claims/" + c.id + "/receipt",
                            );
                            const link = document.createElement("a");
                            link.href =
                              "data:application/octet-stream;base64," +
                              receipt.data;
                            link.download = "fictional-receipt";
                            link.click();
                          })
                        }
                      >
                        Download receipt
                      </button>
                    )}
                    {!activeGroup.archived &&
                      ((group?.manager && c.status === "Pending") ||
                        (ledger.role === "Member" &&
                          c.status === "Clarification requested")) && (
                        <Form
                          submit={(f) =>
                            review(
                              c.id,
                              String(f.get("action")),
                              f.get("reason"),
                            )
                          }
                        >
                          <label>
                            Action
                            <select name="action">
                              {ledger.role === "Member" ? (
                                <option value="reply">Reply</option>
                              ) : (
                                <>
                                  <option value="clarify">
                                    Request clarification
                                  </option>
                                  <option value="reject">Reject</option>
                                  {ledger.ranking.find((r) => r.fund)?.id ===
                                    c.id && (
                                    <option value="approve">
                                      Approve funding
                                    </option>
                                  )}
                                </>
                              )}
                            </select>
                          </label>
                          <label>
                            Reason or reply
                            <input name="reason" required maxLength={500} />
                          </label>
                          <button disabled={busy}>Save</button>
                        </Form>
                      )}
                  </article>
                ))}
                <h3>Decision history</h3>
                <History rows={ledger.audit} />
              </section>
            )}
          </>
        )}
      </div>
    </main>
  );
}

function History({ rows }: { rows: Audit[] }) {
  return rows.length ? (
    <ul>
      {rows.map((row) => (
        <li key={row.SK}>
          <b>{row.action}</b> · {new Date(row.timestamp).toLocaleString()}
          {row.reason && " · " + row.reason}
          {(row.actor || row.approver) &&
            " · Actor " + (row.actor || row.approver)}
          {row.affected && " · Affected " + row.affected}
        </li>
      ))}
    </ul>
  ) : (
    <p>No activity recorded yet.</p>
  );
}
