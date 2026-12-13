"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { Landmark, ShieldCheck, Users, Wallet } from "lucide-react";
import { HowItWorksModal } from "@/components/HowItWorksModal";
import { GitHubRepoLink } from "@/components/GitHubRepoLink";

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
  leadManager?: { sub: string; label: string; role?: string | null } | null;
};
type Account = {
  sub: string;
  email: string;
  displayName?: string;
  department?: string;
  bio?: string;
  role: string | null;
  roleRequest: string | null;
  roleReason?: string;
};
type Notice = {
  id: string;
  SK: string;
  type: string;
  title: string;
  detail: string;
  groupId?: string;
  timestamp: string;
};
type Join = {
  SK: string;
  group: string;
  sub: string;
  email: string;
  source: string;
  status: string;
  reason?: string;
  decidedByEmail?: string;
  decidedAt?: string;
  timestamp: string;
};
type Audit = {
  SK: string;
  action: string;
  timestamp: string;
  reason?: string;
  reviewerEmail?: string;
  actor?: string;
  approver?: string;
  affected?: string;
  claimId?: string;
  acknowledgedDuplicate?: boolean;
  matchedClaimIds?: string[];
};
type Summary = {
  id: string;
  name: string;
  budgetPaise: number;
  remainingPaise: number;
  claimCount: number;
  pendingPaise: number;
  oldestPending?: string;
  unresolved: {
    id: string;
    title: string;
    status: string;
    createdAt?: string;
  }[];
  spendingByCategory: { name: string; amountPaise: number }[];
};
type Claim = {
  id: string;
  title: string;
  amountPaise: number;
  status: string;
  reason?: string;
  receiptKey?: string;
  purpose?: string;
  category?: string;
  deadline?: string;
};
type ReviewDesk = {
  claim: Claim;
  version: number;
  allocatedPaise: number;
  approvedPaise: number;
  pendingPaise: number;
  availablePaise: number;
  otherPendingPaise: number;
  projectedPaise: number | null;
  eligible: boolean;
  receiptCheckStatus?: "NO_RECEIPT" | "CHECKED" | "UNCHECKED_LEGACY";
  uncheckedReceiptsCount?: number;
  matches: {
    claimId: string;
    eventId: string;
    title: string;
    submittedAt: string;
  }[];
  audit: Audit[];
};
type Receipt = { data: string; type?: string; name?: string };
async function receiptData(file: File | null) {
  if (!file?.size) return {};
  if (file.size > 1048576) throw Error("Receipt exceeds 1 MiB");
  const bytes = new Uint8Array(await file.arrayBuffer());
  return {
    receipt: btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join("")),
    receiptName: file.name,
  };
}
function download(data: Blob, name: string) {
  const url = URL.createObjectURL(data);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function fileBlob(receipt: Receipt) {
  return new Blob(
    [Uint8Array.from(atob(receipt.data), (c) => c.charCodeAt(0))],
    { type: receipt.type || "application/octet-stream" },
  );
}
const ageLabel = (date?: string) => {
  if (!date) return "Age unavailable";
  const hours = Math.max(
    0,
    Math.floor((Date.now() - Date.parse(date)) / 3600000),
  );
  return hours >= 24
    ? Math.floor(hours / 24) + " days waiting"
    : hours
      ? hours + " hours waiting"
      : "Under an hour";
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
  displayName?: string;
  department?: string;
  bio?: string;
  role: string | null;
  roleRequest: string | null;
  roleReason?: string;
  groups?: Group[];
  requests?: Join[];
  notices?: Notice[];
  accounts?: Account[];
  history?: Audit[];
};
type GroupView = {
  group: Group;
  manager: boolean;
  members?: { sub: string; email: string; displayName?: string; department?: string }[];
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
    throw Object.assign(Error("Session expired. Sign in with Google again."), {
      status: 401,
    });
  if (!response.ok)
    throw Object.assign(
      Error(result.error || result.message || "Workspace request failed."),
      { status: response.status },
    );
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
  const [howOpen, setHowOpen] = useState(false);
  type CommunitySection =
    | "oversight"
    | "groups"
    | "group"
    | "ledger"
    | "submit"
    | "review"
    | "history"
    | "profile";
  const [section, setSection] = useState<CommunitySection>("groups");
  const shellRef = useRef<HTMLElement>(null);
  const groupBase = "groups/" + groupId,
    eventBase = groupBase + "/events/" + eventId;
  const navigateSection = useCallback(
    (
      next: CommunitySection,
      replace = false,
      nextGroup?: string,
      nextEvent?: string,
    ) => {
      setSection(next);
      if (typeof window === "undefined") return;
      const url = new URL(location.href);
      if (url.searchParams.has("code")) return;
      url.searchParams.set("section", next);
      if (nextGroup !== undefined) {
        if (nextGroup) url.searchParams.set("group", nextGroup);
        else url.searchParams.delete("group");
      }
      if (nextEvent !== undefined) {
        if (nextEvent) url.searchParams.set("event", nextEvent);
        else url.searchParams.delete("event");
      }
      history[replace ? "replaceState" : "pushState"](null, "", url.toString());
    },
    [],
  );
  useEffect(() => {
    const el = shellRef.current as (HTMLElement & { inert: boolean }) | null;
    if (el) el.inert = howOpen;
  }, [howOpen]);
  useEffect(() => {
    const syncSection = () => {
      const q = new URLSearchParams(location.search);
      if (q.has("code")) return;
      const g = q.get("group") || "";
      const ev = q.get("event") || "";
      if (g) setGroup(g);
      if (ev) setEvent(ev);
      const s = q.get("section");
      if (
        s === "oversight" ||
        s === "groups" ||
        s === "group" ||
        s === "ledger" ||
        s === "submit" ||
        s === "review" ||
        s === "history" ||
        s === "profile"
      ) {
        setSection(s);
      }
    };
    syncSection();
    window.addEventListener("popstate", syncSection);
    return () => window.removeEventListener("popstate", syncSection);
  }, []);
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
        const detail =
          query.get("error_description") || query.get("error") || "";
        history.replaceState(null, "", callback());
        throw Error(
          detail
            ? "Google sign-in was not completed: " + detail
            : "Google sign-in was not completed. Try again.",
        );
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
  const autoOtpRef = useRef("");
  useEffect(() => {
    if (!token || !profile || profile.verified || !profile.email) return;
    const autoKey = "club-otp-auto:" + profile.sub + ":" + profile.email;
    if (autoOtpRef.current === autoKey || sessionStorage.getItem(autoKey))
      return;
    autoOtpRef.current = autoKey;
    void run(async () => {
      await request(token, "send", {});
      sessionStorage.setItem(autoKey, "1");
      setMessage(
        "Verification code sent automatically to " +
          profile.email +
          " (valid for 10 minutes).",
      );
    });
  }, [token, profile, run]);
  useEffect(() => {
    if (token) void run(() => update(token));
  }, [token, run, update]);
  useEffect(() => {
    if (!token) return;
    const syncOnFocus = () => {
      if (document.visibilityState === "visible" && !busy) {
        void update(token).catch(() => {});
      }
    };
    window.addEventListener("focus", syncOnFocus);
    document.addEventListener("visibilitychange", syncOnFocus);
    return () => {
      window.removeEventListener("focus", syncOnFocus);
      document.removeEventListener("visibilitychange", syncOnFocus);
    };
  }, [token, busy, update]);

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
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
      const k = sessionStorage.key(i);
      if (k?.startsWith("club-otp-auto:")) sessionStorage.removeItem(k);
    }
    location.assign(
      domain +
        "/logout?" +
        new URLSearchParams({ client_id: client!, logout_uri: callback() }),
    );
  }
  const [desk, setDesk] = useState<ReviewDesk>();
  const [deskReceipt, setDeskReceipt] = useState<Receipt>();
  const [previewUrl, setPreviewUrl] = useState("");
  useEffect(() => {
    setPreviewUrl("");
    if (
      !deskReceipt ||
      !["image/png", "image/jpeg", "application/pdf"].includes(
        deskReceipt.type || "",
      )
    )
      return;
    const url = URL.createObjectURL(fileBlob(deskReceipt));
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [deskReceipt]);
  useEffect(() => {
    if (desk && ledger)
      document
        .getElementById("review-desk")
        ?.scrollIntoView({ block: "start" });
  }, [desk?.claim.id, ledger?.budget.name]);
  function pick(id: string) {
    setDesk(undefined);
    setDeskReceipt(undefined);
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
  async function loadDesk(target: string, id: string) {
    const data = await request<ReviewDesk>(
      token,
      target + "/claims/" + id + "/review",
    );
    setDesk(data);
    setDeskReceipt(undefined);
    if (data.claim.receiptKey)
      setDeskReceipt(
        await request<Receipt>(token, target + "/claims/" + id + "/receipt"),
      );
  }
  function openDesk(group: string, event: string, claim: string) {
    const target = "groups/" + group + "/events/" + event;
    if (group !== groupId) pick(group);
    if (group !== groupId || event !== eventId) {
      setLedger(undefined);
      setEvent(event);
    }
    navigateSection("review", false, group, event);
    void run(() => loadDesk(target, claim));
  }
  function review(
    id: string,
    action: string,
    form: FormData,
    version = ledger?.budget.version,
  ) {
    void run(async () => {
      try {
        setLedger(
          await request<Ledger>(
            token,
            eventBase + "/claims/" + id + "/" + action,
            {
              version,
              reason: form.get("reason"),
              acknowledgeDuplicate: form.get("acknowledge") === "on",
              ...(await receiptData(form.get("file") as File | null)),
            },
          ),
        );
        if (desk?.claim.id === id) await loadDesk(eventBase, id);
        await update(token);
        setMessage("Decision saved.");
      } catch (err) {
        if ((err as { status?: number }).status === 409) {
          try {
            setLedger(await request<Ledger>(token, eventBase));
            if (desk?.claim.id === id) await loadDesk(eventBase, id);
            await update(token);
          } catch {}
        }
        throw err;
      }
    });
  }
  const unresolved = club
    .flatMap(({ group, events }) =>
      events.flatMap((event) =>
        (event.unresolved || []).map((claim) => ({ group, event, claim })),
      ),
    )
    .sort((a, b) =>
      (a.claim.createdAt || "~").localeCompare(b.claim.createdAt || "~"),
    )
    .slice(0, 12);
  const pendingRoles =
    profile?.accounts?.filter((a) => a.roleRequest === "Sub-Treasurer") || [];
  const pendingMemberships =
    profile?.requests?.filter((r) => r.status === "Pending") || [];
  const main = profile?.role === "Main Treasurer",
    staff = main || profile?.role === "Sub-Treasurer";
  useEffect(() => {
    if (!profile?.role) return;
    const explicit = new URLSearchParams(location.search).get("section");
    if (!explicit && profile.role === "Main Treasurer") {
      setSection("oversight");
    }
  }, [profile?.role]);
  useEffect(() => {
    if (!profile?.role) return;
    if (section === "oversight" && !main) {
      navigateSection("groups", true, "", "");
    } else if (section === "group" && !groupId) {
      navigateSection("groups", true, "", "");
    } else if (
      ["ledger", "submit", "history"].includes(section) &&
      (!groupId || !eventId)
    ) {
      navigateSection(groupId ? "group" : "groups", true, groupId, "");
    } else if (section === "review" && (!groupId || (!eventId && !desk))) {
      navigateSection(groupId ? "group" : "groups", true, groupId, "");
    } else if (
      section === "submit" &&
      activeGroup &&
      ledger &&
      (activeGroup.archived || ledger.role !== "Member")
    ) {
      navigateSection("ledger", true, groupId, eventId);
    } else if (section === "review" && activeGroup && group && !group.manager) {
      navigateSection("ledger", true, groupId, eventId);
    }
  }, [
    section,
    main,
    groupId,
    eventId,
    desk,
    activeGroup,
    group,
    ledger,
    profile?.role,
    navigateSection,
  ]);
  return (
    <>
    <main className="live workspace" ref={shellRef} aria-hidden={howOpen}>
      <div className="treasury-atmosphere" aria-hidden="true"><span /><span /></div>
      <header className="mast">
        <div className="wordmark">
          <i>
            <Landmark size={23} />
          </i>
          Club Treasury
        </div>
        <span className="mast-links">
          <button
            type="button"
            className="guide-trigger"
            onClick={() => setHowOpen(true)}
          >
            How it works
          </button>
          <a href="/">Practice and existing demo</a>
          <GitHubRepoLink compact />
        </span>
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
              A 6-digit verification code (valid for 10 minutes) is sent
              automatically when you sign in with Google to{" "}
              <b>{profile.email}</b>.
            </p>
            <button
              disabled={busy}
              onClick={() =>
                run(async () => {
                  await request(token, "send", {});
                  setMessage(
                    "Check your inbox for the verification code (valid for 10 minutes).",
                  );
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
                  className="otp-input"
                  placeholder="000000"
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
            <nav className="page-nav" aria-label="Community workspace pages">
              {main && (
                <button
                  type="button"
                  className={section === "oversight" ? "is-active" : undefined}
                  onClick={() => navigateSection("oversight")}
                >
                  Club oversight
                </button>
              )}
              <button
                type="button"
                className={section === "groups" ? "is-active" : undefined}
                onClick={() => navigateSection("groups")}
              >
                Club groups
              </button>
              <button
                type="button"
                className={section === "profile" ? "is-active" : undefined}
                onClick={() => navigateSection("profile")}
              >
                My profile{profile.roleRequest ? " · Pending role" : ""}
              </button>
              {activeGroup && group && (
                <button
                  type="button"
                  className={section === "group" ? "is-active" : undefined}
                  onClick={() => navigateSection("group")}
                >
                  {group.group.name} · Events
                </button>
              )}
              {activeGroup && ledger && (
                <button
                  type="button"
                  className={section === "ledger" ? "is-active" : undefined}
                  onClick={() => navigateSection("ledger")}
                >
                  {ledger.budget.name} · Claims &amp; priorities
                </button>
              )}
              {activeGroup &&
                ledger &&
                !activeGroup.archived &&
                ledger.role === "Member" && (
                  <button
                    type="button"
                    className={section === "submit" ? "is-active" : undefined}
                    onClick={() => navigateSection("submit")}
                  >
                    Submit claim
                  </button>
                )}
              {activeGroup && ledger && group?.manager && (
                <button
                  type="button"
                  className={section === "review" ? "is-active" : undefined}
                  onClick={() => navigateSection("review")}
                >
                  Review Desk{desk ? " · " + desk.claim.title : ""}
                </button>
              )}
              {activeGroup && ledger && (
                <button
                  type="button"
                  className={section === "history" ? "is-active" : undefined}
                  onClick={() => navigateSection("history")}
                >
                  Decision history
                </button>
              )}
            </nav>

            {(profile.notices?.length ?? 0) > 0 && (
              <section className="section-page" aria-label="Workspace actions and notifications">
                <h2>Member notices &amp; next actions</h2>
                <div className="workspace-cards">
                  {profile.notices?.map((n) => (
                    <article key={n.SK}>
                      <small>{n.type.replaceAll("_", " ")}</small>
                      <h3>{n.title}</h3>
                      <p>{n.detail}</p>
                      <div className="tools">
                        {n.groupId &&
                          profile.groups?.some(
                            (g) => g.id === n.groupId && g.allowed,
                          ) && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => {
                                pick(n.groupId!);
                                navigateSection("group", false, n.groupId!, "");
                              }}
                            >
                              Open group
                            </button>
                          )}
                        {(n.type === "GROUP_DELETED" ||
                          n.type === "JOIN_REJECTED") && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => navigateSection("groups", false, "", "")}
                          >
                            Browse &amp; join another group
                          </button>
                        )}
                        {n.type === "ROLE_UPDATED" && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => navigateSection("profile")}
                          >
                            Open My profile
                          </button>
                        )}
                        <button
                          type="button"
                          className="secondary-btn"
                          style={{ width: "auto", marginBottom: 0 }}
                          disabled={busy}
                          onClick={() =>
                            mutate("dismiss-notice", {
                              id: n.id || n.SK.split("#")[2],
                            })
                          }
                        >
                          Acknowledge &amp; dismiss
                        </button>
                      </div>
                    </article>
                  ))}
                </div>
              </section>
            )}

            {main && section === "oversight" && (
              <section className="section-page" key={section}>
                <h2>Club oversight</h2>
                <div className="workspace-cards">
                  <article>
                    <h3>Action queue</h3>
                    {pendingRoles.length === 0 &&
                      pendingMemberships.length === 0 && (
                        <p>No requests waiting for review.</p>
                      )}
                    {pendingRoles.map((account) => (
                      <div key={account.sub} style={{ marginBottom: 14 }}>
                        <p>
                          <b>
                            {account.displayName
                              ? account.displayName + " (" + account.email + ")"
                              : account.email}
                          </b>{" "}
                          · Sub-Treasurer application
                          {account.department ? " · " + account.department : ""}
                        </p>
                        {account.roleReason && (
                          <p className="guide-hint">{account.roleReason}</p>
                        )}
                        <div className="tools">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              mutate("assign-role", {
                                sub: account.sub,
                                role: "Sub-Treasurer",
                                reason: "Approved via Action queue",
                              })
                            }
                          >
                            Approve as Sub-Treasurer
                          </button>
                          <button
                            type="button"
                            className="secondary-btn"
                            style={{ width: "auto", marginBottom: 0 }}
                            disabled={busy}
                            onClick={() =>
                              mutate("assign-role", {
                                sub: account.sub,
                                role: "Member",
                                reason: "Kept as Member",
                              })
                            }
                          >
                            Decline
                          </button>
                        </div>
                      </div>
                    ))}
                    {pendingMemberships.map((r) => {
                      const targetGroupName =
                        profile.groups?.find((g) => g.id === r.group)?.name ||
                        "Group";
                      return (
                        <JoinDecisionItem
                          key={r.SK}
                          requestItem={r}
                          groupName={targetGroupName}
                          busy={busy}
                          onDecide={(status, reason) =>
                            mutate("decide", {
                              group: r.group,
                              sub: r.sub,
                              status,
                              reason,
                            })
                          }
                          onOpenGroup={() => {
                            pick(r.group);
                            navigateSection("group", false, r.group, "");
                          }}
                        />
                      );
                    })}
                  </article>
                  <article>
                    <h3>Oldest unresolved claims</h3>
                    {unresolved.length === 0 && <p>No unresolved claims.</p>}
                    {unresolved.map(({ group, event, claim }) => (
                      <p key={claim.id}>
                        <button
                          disabled={busy}
                          onClick={() => openDesk(group.id, event.id, claim.id)}
                        >
                          {claim.title}
                        </button>{" "}
                        · {group.name} · {claim.status} ·{" "}
                        {ageLabel(claim.createdAt)}
                      </p>
                    ))}
                  </article>
                </div>
                <div className="workspace-cards">
                  {club.map(({ group: g, events: list }) => {
                    const totals = list.reduce(
                      (t, e) => ({
                        allocated: t.allocated + e.budgetPaise,
                        available: t.available + e.remainingPaise,
                        pending: t.pending + e.pendingPaise,
                      }),
                      { allocated: 0, available: 0, pending: 0 },
                    );
                    return (
                      <article key={g.id}>
                        <h3>
                          {g.name}
                          {g.archived ? " (archived)" : ""}
                        </h3>
                        {g.leadManager && (
                          <p>
                            Lead{" "}
                            {g.leadManager.role === "Sub-Treasurer"
                              ? "Sub-Treasurer"
                              : "Manager"}
                            : <b>{g.leadManager.label}</b>
                          </p>
                        )}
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
                        <dl className="desk-stats">
                          <div>
                            <dt>Allocated</dt>
                            <dd>{money(totals.allocated)}</dd>
                          </div>
                          <div>
                            <dt>Approved</dt>
                            <dd>
                              {money(totals.allocated - totals.available)}
                            </dd>
                          </div>
                          <div>
                            <dt>Pending</dt>
                            <dd>{money(totals.pending)}</dd>
                          </div>
                          <div>
                            <dt>Available</dt>
                            <dd>{money(totals.available)}</dd>
                          </div>
                        </dl>
                        {totals.pending > totals.available && (
                          <p className="desk-warning">
                            Forecast based on pending claims:{" "}
                            {money(totals.pending - totals.available)} short.
                          </p>
                        )}
                        <button
                          disabled={busy}
                          onClick={() => {
                            pick(g.id);
                            navigateSection("group", false, g.id, "");
                          }}
                        >
                          Open group ledgers
                        </button>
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
                    );
                  })}
                </div>
                <details id="role-approvals">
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
                          <b>
                            {a.displayName
                              ? a.displayName + " (" + a.email + ")"
                              : a.email}
                          </b>{" "}
                          · {a.role || "No role"}
                          {a.department ? " · " + a.department : ""}
                          {a.roleRequest ? " · Applied for " + a.roleRequest : ""}
                        </p>
                        {a.roleReason && (
                          <p className="guide-hint">Application note: {a.roleReason}</p>
                        )}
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
            {section === "groups" && (
              <section className="section-page" key={section}>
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
                        onChange={(e) => {
                          pick(e.target.value);
                          if (e.target.value)
                            navigateSection("group", false, e.target.value, "");
                        }}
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
              {staff && !main && (
                <article style={{ marginBottom: 16 }}>
                  <h3>Assigned group join &amp; transfer queue</h3>
                  {pendingMemberships.length === 0 ? (
                    <p>No pending join requests in your assigned groups.</p>
                  ) : (
                    pendingMemberships.map((r) => {
                      const targetGroupName =
                        profile.groups?.find((g) => g.id === r.group)?.name ||
                        "Group";
                      return (
                        <JoinDecisionItem
                          key={r.SK}
                          requestItem={r}
                          groupName={targetGroupName}
                          busy={busy}
                          onDecide={(status, reason) =>
                            mutate("decide", {
                              group: r.group,
                              sub: r.sub,
                              status,
                              reason,
                            })
                          }
                          onOpenGroup={() => {
                            pick(r.group);
                            navigateSection("group", false, r.group, "");
                          }}
                        />
                      );
                    })
                  )}
                </article>
              )}
              {!profile.groups?.length && (
                <p>
                  No groups have been created yet. Wait for the Main Treasurer
                  or an assigned Sub-Treasurer to create a group.
                </p>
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
                      {g.leadManager && (
                        <p>
                          Lead{" "}
                          {g.leadManager.role === "Sub-Treasurer"
                            ? "Sub-Treasurer"
                            : "Manager"}
                          : <b>{g.leadManager.label}</b>
                        </p>
                      )}
                      {g.archived && <p>Archived</p>}
                      {g.allowed ? (
                        <button
                          disabled={busy}
                          onClick={() => {
                            pick(g.id);
                            navigateSection("group", false, g.id, "");
                          }}
                        >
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
            )}
            {section === "group" && activeGroup && group && (
              <section className="section-page" key={section}>
                <h2>{group.group.name}</h2>
                <p>{group.group.description}</p>
                {group.group.leadManager && (
                  <p className="guide-hint">
                    Lead{" "}
                    {group.group.leadManager.role === "Sub-Treasurer"
                      ? "Sub-Treasurer"
                      : "Manager"}
                    : <b>{group.group.leadManager.label}</b>
                  </p>
                )}
                {main && (
                  <details>
                    <summary>Managers and archive settings</summary>
                    <Form
                      key={
                        activeGroup.id +
                        (activeGroup.leadManager?.sub || "") +
                        activeGroup.managers?.join()
                      }
                      submit={(f) =>
                        mutate("manage-group", {
                          group: groupId,
                          archived: f.get("archived") === "on",
                          leadSub: String(f.get("leadSub") || ""),
                          managers: f.getAll("managers"),
                        })
                      }
                    >
                      <label>
                        Lead Sub-Treasurer / Manager
                        <select
                          name="leadSub"
                          defaultValue={
                            activeGroup.leadManager?.sub ||
                            activeGroup.managers?.[0] ||
                            ""
                          }
                        >
                          <option value="">Keep current lead</option>
                          {profile.accounts
                            ?.filter(
                              (a) =>
                                a.role === "Sub-Treasurer" ||
                                a.role === "Main Treasurer",
                            )
                            .map((a) => (
                              <option key={a.sub} value={a.sub}>
                                {(a.displayName || a.email) + " (" + a.role + ")"}
                              </option>
                            ))}
                        </select>
                      </label>
                      <label>
                        All assigned managers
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
                                {(a.displayName || a.email) + " (" + a.role + ")"}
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
                    <details id="membership-requests" open>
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
                          <form
                            key={r.SK}
                            onSubmit={(e) => {
                              e.preventDefault();
                              const f = new FormData(e.currentTarget);
                              const decision =
                                (
                                  e.nativeEvent as SubmitEvent
                                ).submitter?.getAttribute("value") || "Approved";
                              const reasonVal = String(
                                f.get("reason") || "",
                              ).trim();
                              mutate("decide", {
                                group: groupId,
                                sub: r.sub,
                                status: decision,
                                reason:
                                  reasonVal ||
                                  (decision === "Approved"
                                    ? "Approved for group access"
                                    : "Join request declined"),
                              });
                            }}
                          >
                            <p>
                              <b>{r.email}</b> ·{" "}
                              {r.source ? "Transfer" : "Join"} ·{" "}
                              {new Date(r.timestamp).toLocaleDateString()}
                            </p>
                            <label>
                              Note for member (optional)
                              <input
                                name="reason"
                                maxLength={500}
                                placeholder="Approved for group access"
                              />
                            </label>
                            <div className="tools">
                              <button
                                type="submit"
                                value="Approved"
                                disabled={busy || activeGroup.archived}
                              >
                                Approve join
                              </button>
                              <button
                                type="submit"
                                value="Rejected"
                                className="secondary-btn"
                                style={{ width: "auto", marginBottom: 0 }}
                                disabled={busy || activeGroup.archived}
                              >
                                Reject
                              </button>
                            </div>
                          </form>
                        ))}
                      {(profile.requests?.filter(
                        (r) => r.group === groupId && r.status !== "Pending",
                      ).length ?? 0) > 0 && (
                        <div style={{ marginTop: 14 }}>
                          <small>Handled membership decisions</small>
                          {profile.requests
                            ?.filter(
                              (r) =>
                                r.group === groupId && r.status !== "Pending",
                            )
                            .slice(0, 8)
                            .map((r) => (
                              <p key={r.SK}>
                                <b>{r.email}</b> ·{" "}
                                <span
                                  className={
                                    r.status === "Approved"
                                      ? "approved"
                                      : "pending"
                                  }
                                >
                                  {r.status}
                                </span>
                                {r.decidedByEmail
                                  ? " · Decided by " + r.decidedByEmail
                                  : ""}
                                {r.reason ? " · " + r.reason : ""}
                              </p>
                            ))}
                        </div>
                      )}
                    </details>
                    <details>
                      <summary>Group members</summary>
                      {group.members?.map((m) => (
                        <div className="tools" key={m.sub}>
                          <p>
                            <b>{m.displayName || m.email}</b>
                            {m.displayName ? " (" + m.email + ")" : ""}
                            {m.department ? " · " + m.department : ""}
                          </p>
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
                    <details>
                      <summary>Delete group &amp; notify members</summary>
                      <p className="desk-warning">
                        Deleting <b>{group.group.name}</b> permanently removes
                        the group, closes memberships and pending join requests,
                        and posts an action notification to every connected
                        member.
                      </p>
                      <Form
                        submit={(f) => {
                          if (f.get("confirmDelete") !== "on") {
                            setError(
                              "Check the confirmation box before deleting this group.",
                            );
                            return;
                          }
                          void run(async () => {
                            await request(token, "delete-group", {
                              group: groupId,
                              reason: f.get("reason"),
                            });
                            pick("");
                            await update(token);
                            setMessage(
                              "Group deleted and connected members notified.",
                            );
                            navigateSection(
                              main ? "oversight" : "groups",
                              false,
                              "",
                              "",
                            );
                          });
                        }}
                      >
                        <label>
                          Reason sent to connected members
                          <input
                            name="reason"
                            required
                            maxLength={500}
                            placeholder="e.g., Merged into Technical Events or event concluded"
                          />
                        </label>
                        <label className="desk-check">
                          <input type="checkbox" name="confirmDelete" /> I
                          confirm permanent deletion of {group.group.name} and
                          notification of all connected members.
                        </label>
                        <button disabled={busy}>Delete group permanently</button>
                      </Form>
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
                              setDesk(undefined);
                              setDeskReceipt(undefined);
                              setLedger(undefined);
                              setEvent(id);
                              navigateSection("ledger", false, groupId, id);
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
                            setDesk(undefined);
                            setDeskReceipt(undefined);
                            setLedger(undefined);
                            setEvent(event.id);
                          }
                          navigateSection("ledger", false, groupId, event.id);
                        }}
                      >
                        Open ledger
                      </button>
                    </article>
                  ))}
                </div>
              </section>
            )}
            {section === "group" && groupId && (!activeGroup || !group) && (
              <section className="section-page" key="group-loading">
                <p role="status">Loading group workspace…</p>
              </section>
            )}
            {["ledger", "submit", "review", "history"].includes(section) &&
              groupId &&
              eventId &&
              (!activeGroup || (!ledger && !desk)) && (
                <section className="section-page" key="ledger-loading">
                  <p role="status">Loading event ledger…</p>
                </section>
              )}
            {section === "ledger" && activeGroup && ledger && (
              <section className="section-page" key={section}>
                <div className="tools">
                  <h2>{ledger.budget.name}</h2>
                  <button
                    disabled={busy}
                    onClick={() =>
                      run(async () => {
                        setLedger(await request<Ledger>(token, eventBase));
                        if (desk) await loadDesk(eventBase, desk.claim.id);
                      })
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
                  <div className="tools" style={{ marginBottom: 14 }}>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => navigateSection("submit")}
                    >
                      Submit a new claim
                    </button>
                  </div>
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
                {group?.manager && (
                  <div className="tools">
                    <button
                      disabled={busy}
                      onClick={() =>
                        run(async () => {
                          const { csv } = await request<{ csv: string }>(
                            token,
                            eventBase + "/closeout",
                          );
                          download(
                            new Blob(["\uFEFF", csv], {
                              type: "text/csv;charset=utf-8",
                            }),
                            "event-closeout.csv",
                          );
                        })
                      }
                    >
                      Export approved expenses CSV
                    </button>
                  </div>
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
                    {group?.manager ? (
                      <button
                        disabled={busy}
                        onClick={() => openDesk(groupId, eventId, c.id)}
                      >
                        Open Review Desk
                      </button>
                    ) : (
                      <>
                        {c.receiptKey && (
                          <button
                            disabled={busy}
                            onClick={() =>
                              run(async () => {
                                const file = await request<Receipt>(
                                  token,
                                  eventBase + "/claims/" + c.id + "/receipt",
                                );
                                download(
                                  fileBlob(file),
                                  file.name || "receipt",
                                );
                              })
                            }
                          >
                            Download receipt
                          </button>
                        )}
                        {!activeGroup.archived &&
                          c.status === "Clarification requested" && (
                            <Form submit={(f) => review(c.id, "reply", f)}>
                              <label>
                                Reply
                                <input name="reason" required maxLength={500} />
                              </label>
                              <label>
                                Corrected receipt (optional)
                                <input name="file" type="file" />
                              </label>
                              <button disabled={busy}>Resubmit claim</button>
                            </Form>
                          )}
                      </>
                    )}
                  </article>
                ))}
              </section>
            )}
            {section === "submit" &&
              activeGroup &&
              ledger &&
              !activeGroup.archived &&
              ledger.role === "Member" && (
                <section className="section-page" key={section}>
                  <div className="section-page-head">
                    <h2>{ledger.budget.name} · Submit a claim</h2>
                    <button
                      type="button"
                      onClick={() => navigateSection("ledger")}
                    >
                      Back to ledger
                    </button>
                  </div>
                  <Form
                    submit={(f) =>
                      void run(async () => {
                        setLedger(
                          await request<Ledger>(token, eventBase + "/claims", {
                            title: f.get("title"),
                            amountPaise: paise(f.get("amount")),
                            category: f.get("category"),
                            deadline: f.get("deadline"),
                            purpose: f.get("purpose"),
                            ...(await receiptData(
                              f.get("file") as File | null,
                            )),
                          }),
                        );
                        await update(token);
                        setMessage("Claim submitted.");
                        navigateSection("ledger");
                      })
                    }
                  >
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
                </section>
              )}
            {section === "review" && activeGroup && ledger && group?.manager && !desk && (
              <section className="section-page" key={section}>
                <div className="section-page-head">
                  <h2>{ledger.budget.name} · Review Desk</h2>
                  <button
                    type="button"
                    onClick={() => navigateSection("ledger")}
                  >
                    Back to ledger
                  </button>
                </div>
                {!ledger.claims.length ? (
                  <p>No claims yet.</p>
                ) : (
                  ledger.claims.map((c) => (
                    <article key={c.id}>
                      <div className="tools">
                        <b>{c.title}</b>
                        <span>
                          {c.status} · {money(c.amountPaise)}
                        </span>
                      </div>
                      <button
                        disabled={busy}
                        onClick={() => openDesk(groupId, eventId, c.id)}
                      >
                        Open Review Desk
                      </button>
                    </article>
                  ))
                )}
              </section>
            )}
            {section === "review" && activeGroup && ledger && desk && group?.manager && (
              <section
                className="review-desk section-page"
                id="review-desk"
                aria-label="Treasurer Review Desk"
              >
                    <div className="tools">
                      <div>
                        <small>TREASURER REVIEW DESK</small>
                        <h2>{desk.claim.title}</h2>
                        <p>
                          {desk.claim.status} · {money(desk.claim.amountPaise)}
                          {desk.claim.category
                            ? " · " + desk.claim.category
                            : ""}
                          {desk.claim.deadline
                            ? " · Due " + desk.claim.deadline
                            : ""}
                        </p>
                        {desk.claim.purpose && <p>{desk.claim.purpose}</p>}
                      </div>
                      <div className="tools">
                        <button
                          disabled={busy}
                          onClick={() =>
                            run(() => loadDesk(eventBase, desk.claim.id))
                          }
                        >
                          Refresh preview
                        </button>
                        <button
                          disabled={busy}
                          onClick={() => {
                            setDesk(undefined);
                            setDeskReceipt(undefined);
                            navigateSection("ledger");
                          }}
                        >
                          Close
                        </button>
                      </div>
                    </div>
                    <dl className="desk-stats">
                      {[
                        ["Allocated", desk.allocatedPaise],
                        ["Approved", desk.approvedPaise],
                        ["Pending", desk.pendingPaise],
                        ["Available", desk.availablePaise],
                        ["Other pending", desk.otherPendingPaise],
                      ].map(([label, value]) => (
                        <div key={label}>
                          <dt>{label}</dt>
                          <dd>{money(Number(value))}</dd>
                        </div>
                      ))}
                    </dl>
                    {desk.projectedPaise !== null && (
                      <p
                        className={
                          desk.projectedPaise < 0
                            ? "desk-warning"
                            : "desk-estimate"
                        }
                      >
                        {money(desk.availablePaise)} available.{" "}
                        {desk.projectedPaise < 0
                          ? "This approval would exceed the budget by " +
                            money(-desk.projectedPaise)
                          : "This " +
                            money(desk.claim.amountPaise) +
                            " approval would leave " +
                            money(desk.projectedPaise)}
                        . This is an estimate.
                      </p>
                    )}
                    <div className="workspace-cards">
                      <article>
                        <h3>Receipt</h3>
                        {!desk.claim.receiptKey ? (
                          <p>No receipt attached.</p>
                        ) : deskReceipt ? (
                          <>
                            {previewUrl ? (
                              deskReceipt.type === "application/pdf" ? (
                                <iframe
                                  className="desk-receipt"
                                  src={previewUrl}
                                  title="Private PDF receipt"
                                  sandbox=""
                                />
                              ) : (
                                <img
                                  className="desk-receipt"
                                  src={previewUrl}
                                  alt="Private receipt attached to this claim"
                                />
                              )
                            ) : (
                              <pre className="desk-text-preview">
                                {(() => {
                                  try {
                                    const raw = atob(deskReceipt.data);
                                    return raw.slice(0, 2000);
                                  } catch {
                                    return (
                                      "Binary attachment (" +
                                      (deskReceipt.name || "receipt") +
                                      ")"
                                    );
                                  }
                                })()}
                              </pre>
                            )}
                            <button
                              disabled={busy}
                              onClick={() =>
                                download(
                                  fileBlob(deskReceipt),
                                  deskReceipt.name || "receipt",
                                )
                              }
                            >
                              Download receipt
                            </button>
                          </>
                        ) : (
                          <p>Receipt preview unavailable.</p>
                        )}
                      </article>
                      <article>
                        <h3>Exact file matches</h3>
                        {!desk.claim.receiptKey ? (
                          <p>No receipt attached.</p>
                        ) : desk.receiptCheckStatus === "UNCHECKED_LEGACY" ? (
                          <p className="desk-warning">
                            Unchecked — this legacy receipt was uploaded before
                            SHA-256 fingerprinting and has not been backfilled.
                          </p>
                        ) : !desk.matches.length ? (
                          <>
                            <p>No indexed exact file match found in this group.</p>
                            {(desk.uncheckedReceiptsCount ?? 0) > 0 && (
                              <p className="desk-warning">
                                {desk.uncheckedReceiptsCount} older claim(s) in
                                this event have no SHA-256 fingerprint and
                                remain unchecked.
                              </p>
                            )}
                          </>
                        ) : (
                          <>
                            <p className="desk-warning">
                              Exact file match — the receipt bytes match a
                              submitted version of another claim in this group.
                            </p>
                            <ul>
                              {desk.matches.map((match) => (
                                <li key={match.claimId}>
                                  <button
                                    disabled={busy}
                                    onClick={() =>
                                      openDesk(
                                        groupId,
                                        match.eventId,
                                        match.claimId,
                                      )
                                    }
                                  >
                                    {match.title}
                                  </button>{" "}
                                  ·{" "}
                                  {new Date(
                                    match.submittedAt,
                                  ).toLocaleDateString()}
                                </li>
                              ))}
                            </ul>
                          </>
                        )}
                      </article>
                    </div>
                    {!activeGroup.archived &&
                      desk.claim.status === "Pending" && (
                        <Form
                          key={desk.claim.id + "-" + desk.version}
                          submit={(f) =>
                            review(
                              desk.claim.id,
                              String(f.get("action")),
                              f,
                              desk.version,
                            )
                          }
                        >
                          <label>
                            Decision
                            <select name="action">
                              <option value="clarify">
                                Request clarification
                              </option>
                              <option value="reject">Reject</option>
                              {desk.eligible && (
                                <option value="approve">Approve funding</option>
                              )}
                            </select>
                          </label>
                          <label>
                            Reason
                            <input required name="reason" maxLength={500} />
                          </label>
                          {desk.matches.length > 0 && desk.eligible && (
                            <label className="desk-check">
                              <input type="checkbox" name="acknowledge" /> I
                              reviewed the exact file match and have documented
                              why approval is appropriate.
                            </label>
                          )}
                          {desk.claim.status === "Pending" &&
                            desk.projectedPaise !== null && (
                              <p
                                className={
                                  desk.projectedPaise < 0
                                    ? "desk-warning"
                                    : "desk-estimate"
                                }
                              >
                                {money(desk.availablePaise)} available.{" "}
                                {desk.projectedPaise < 0
                                  ? "Approving this " +
                                    money(desk.claim.amountPaise) +
                                    " claim would exceed the budget by " +
                                    money(-desk.projectedPaise)
                                  : "Approving this " +
                                    money(desk.claim.amountPaise) +
                                    " claim would leave " +
                                    money(desk.projectedPaise)}
                                .
                              </p>
                            )}
                          {!desk.eligible && (
                            <p className="desk-warning">
                              Approve funding is unavailable until higher-ranked
                              claims are reviewed or remaining budget covers this
                              amount.
                            </p>
                          )}
                          <button disabled={busy}>Save decision</button>
                        </Form>
                      )}
                    <h3>Claim timeline</h3>
                    <History rows={[...desk.audit].reverse()} />
                  </section>
                )}
            {section === "profile" && (
              <section className="section-page" key={section}>
                <h2>My profile &amp; role</h2>
                <p className="guide-hint">
                  Signed in as <b>{profile.email}</b> · Current role:{" "}
                  <span className="approved">{profile.role}</span>
                </p>
                <div className="workspace-cards">
                  <article>
                    <h3>Update member details</h3>
                    <Form
                      key={
                        (profile.displayName || "") +
                        "|" +
                        (profile.department || "") +
                        "|" +
                        (profile.bio || "")
                      }
                      submit={(f) =>
                        mutate("update-profile", {
                          displayName: f.get("displayName"),
                          department: f.get("department"),
                          bio: f.get("bio"),
                        })
                      }
                    >
                      <label>
                        Display name
                        <input
                          name="displayName"
                          required
                          maxLength={100}
                          defaultValue={profile.displayName || ""}
                          placeholder="e.g., Arthit Sen"
                        />
                      </label>
                      <label>
                        Department or club role
                        <input
                          name="department"
                          maxLength={120}
                          defaultValue={profile.department || ""}
                          placeholder="e.g., Computer Science · Year 3"
                        />
                      </label>
                      <label>
                        Bio / Responsibilities
                        <input
                          name="bio"
                          maxLength={300}
                          defaultValue={profile.bio || ""}
                          placeholder="Optional notes for treasurers"
                        />
                      </label>
                      <button disabled={busy}>Save profile info</button>
                    </Form>
                  </article>
                  <article>
                    <h3>Sub-Treasurer promotion</h3>
                    {profile.role === "Main Treasurer" ? (
                      <p>
                        You are the <b>Main Treasurer</b> with full club-wide
                        oversight and role approval authority.
                      </p>
                    ) : profile.role === "Sub-Treasurer" ? (
                      <p>
                        <span className="approved">Approved Sub-Treasurer</span>{" "}
                        — You can create groups, review group join requests,
                        manage events, and approve claims in your assigned
                        groups.
                      </p>
                    ) : profile.roleRequest === "Sub-Treasurer" ? (
                      <>
                        <p>
                          <span className="pending">Pending approval</span> —
                          Your Sub-Treasurer application is awaiting Main
                          Treasurer review.
                        </p>
                        {profile.roleReason && (
                          <p className="guide-hint">
                            Application note: {profile.roleReason}
                          </p>
                        )}
                      </>
                    ) : (
                      <Form
                        submit={(f) =>
                          mutate("request-role", {
                            reason: f.get("reason"),
                          })
                        }
                      >
                        <p>
                          Apply to become a <b>Sub-Treasurer</b> so you can
                          create groups, manage events, and review claims once
                          approved by the Main Treasurer.
                        </p>
                        <label>
                          Reason for Sub-Treasurer access
                          <input
                            name="reason"
                            required
                            maxLength={500}
                            placeholder="e.g., Elected co-treasurer for Typhoon Coder"
                          />
                        </label>
                        <button disabled={busy}>Apply for Sub-Treasurer</button>
                      </Form>
                    )}
                  </article>
                </div>
              </section>
            )}
            {section === "history" && activeGroup && ledger && (
              <section className="section-page" key={section}>
                <div className="section-page-head">
                  <h2>{ledger.budget.name} · Decision history</h2>
                  <button
                    type="button"
                    onClick={() => navigateSection("ledger")}
                  >
                    Back to ledger
                  </button>
                </div>
                <History rows={ledger.audit} />
              </section>
            )}
          </>
        )}
      </div>
    </main>
    <HowItWorksModal open={howOpen} onClose={() => setHowOpen(false)} />
    </>
  );
}

function JoinDecisionItem({
  requestItem,
  groupName,
  busy,
  onDecide,
  onOpenGroup,
}: {
  requestItem: Join;
  groupName: string;
  busy: boolean;
  onDecide: (status: "Approved" | "Rejected", reason: string) => void;
  onOpenGroup: () => void;
}) {
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        const rawDecision =
          (e.nativeEvent as SubmitEvent).submitter?.getAttribute("value") ||
          "Approved";
        const decision: "Approved" | "Rejected" =
          rawDecision === "Rejected" ? "Rejected" : "Approved";
        const reasonInput = String(f.get("reason") || "").trim();
        onDecide(
          decision,
          reasonInput ||
            (decision === "Approved"
              ? "Approved for " + groupName
              : "Declined for " + groupName),
        );
      }}
    >
      <p>
        <b>{requestItem.email}</b> ·{" "}
        {requestItem.source ? "Transfer to " : "Join "}
        <b>{groupName}</b> · {ageLabel(requestItem.timestamp)}
      </p>
      <label>
        Note for member (optional)
        <input
          name="reason"
          maxLength={500}
          placeholder="Approved for group access"
        />
      </label>
      <div className="tools">
        <button type="submit" value="Approved" disabled={busy}>
          Approve join
        </button>
        <button
          type="submit"
          value="Rejected"
          className="secondary-btn"
          style={{ width: "auto", marginBottom: 0 }}
          disabled={busy}
        >
          Reject
        </button>
        <button
          type="button"
          className="secondary-btn"
          style={{ width: "auto", marginBottom: 0 }}
          disabled={busy}
          onClick={onOpenGroup}
        >
          Open group
        </button>
      </div>
    </form>
  );
}

function History({ rows }: { rows: Audit[] }) {
  return rows.length ? (
    <ul>
      {rows.map((row) => (
        <li key={row.SK}>
          <b>{row.action}</b> · {new Date(row.timestamp).toLocaleString()}
          {row.reason && " · " + row.reason}
          {(row.reviewerEmail || row.actor || row.approver) &&
            " · Actor " + (row.reviewerEmail || row.actor || row.approver)}
          {row.affected && " · Affected " + row.affected}
          {row.acknowledgedDuplicate &&
            " · Exact file match acknowledged" +
              (row.matchedClaimIds?.length
                ? " (" + row.matchedClaimIds.join(", ") + ")"
                : "")}
        </li>
      ))}
    </ul>
  ) : (
    <p>No activity recorded yet.</p>
  );
}
