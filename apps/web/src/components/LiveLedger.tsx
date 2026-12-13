"use client";
import {
  Landmark,
  ShieldCheck,
  ArrowRight,
  Eye,
  EyeOff,
  ReceiptText,
  CheckCheck,
  Copy,
  Check,
  Bell,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState, FormEvent } from "react";
import { HowItWorksModal } from "@/components/HowItWorksModal";
import { GitHubRepoLink } from "@/components/GitHubRepoLink";
import {
  ActionNotificationsPopup,
  type ActionNotificationItem,
} from "@/components/ActionNotificationsPopup";
import {
  ReceiptFileField,
  encodeValidatedReceipt,
} from "@/components/ReceiptFileField";
import {
  AnimatedMoney,
  BudgetProgressBar,
  LiveAmountImpact,
} from "@/components/BudgetVisuals";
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
    acknowledgedDuplicate?: boolean;
    matchedClaimIds?: string[];
  }[];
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
  blockingClaim?: { id: string; title: string } | null;
  receiptCheckStatus?: "NO_RECEIPT" | "CHECKED" | "UNCHECKED_LEGACY";
  uncheckedReceiptsCount?: number;
  matches: {
    claimId: string;
    eventId: string;
    title: string;
    submittedAt: string;
  }[];
  audit: {
    SK: string;
    action: string;
    reason?: string;
    claimId?: string;
    timestamp: string;
    approver: string;
    acknowledgedDuplicate?: boolean;
    matchedClaimIds?: string[];
  }[];
};
type Receipt = { data: string; type?: string; name?: string };
function downloadBlob(data: Blob, name: string) {
  const url = URL.createObjectURL(data);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function receiptBlob(receipt: Receipt) {
  return new Blob(
    [Uint8Array.from(atob(receipt.data), (c) => c.charCodeAt(0))],
    { type: receipt.type || "application/octet-stream" },
  );
}
function parseJwtClaims(jwt: string): Record<string, unknown> {
  try {
    return JSON.parse(
      atob(jwt.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")),
    ) as Record<string, unknown>;
  } catch {
    return {};
  }
}
export default function LiveLedger() {
  const [event, setEvent] = useState(""),
    [token, login] = useState(""),
    [ledger, set] = useState<Ledger>(),
    [busy, setBusy] = useState(false),
    [msg, say] = useState("");
  const [showPassword, show] = useState(false);
  const [usernameInput, setUsernameInput] = useState("treasurer");
  const [quickUser, setQuickUser] = useState("");
  const refreshInFlightRef = useRef<Promise<string> | null>(null);
  const [preview, openPreview] = useState(false),
    [winner, approvePreview] = useState("");
  const [directory, setDirectory] = useState<{ id: string; name: string }[]>(
    [],
  );
  const [portfolio, setPortfolio] = useState<Priority[]>([]);
  const [desk, setDesk] = useState<ReviewDesk>();
  const [deskReceipt, setDeskReceipt] = useState<Receipt>();
  const [deskPreviewUrl, setDeskPreviewUrl] = useState("");
  const [howOpen, setHowOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const seenNotifSigRef = useRef("");
  const [submitFile, setSubmitFile] = useState<File | null>(null);
  const [replyFiles, setReplyFiles] = useState<Record<string, File | null>>({});
  const [targetClaimId, setTargetClaimId] = useState("");
  const [copiedLink, setCopiedLink] = useState(false);
  const [claimRupeesInput, setClaimRupeesInput] = useState("");
  const [budgetRupeesInput, setBudgetRupeesInput] = useState("");
  const autoDeskRef = useRef("");
  type LiveSection =
    | "overview"
    | "claims"
    | "submit"
    | "priorities"
    | "review"
    | "controls"
    | "history";
  const [section, setSection] = useState<LiveSection>("overview");
  const shellRef = useRef<HTMLElement>(null);
  const tokenClaims = token ? parseJwtClaims(token) : {};
  const groups: string[] = Array.isArray(tokenClaims["cognito:groups"])
    ? (tokenClaims["cognito:groups"] as string[])
    : [];
  const activeUsername =
    typeof tokenClaims.username === "string"
      ? tokenClaims.username
      : typeof tokenClaims["cognito:username"] === "string"
        ? (tokenClaims["cognito:username"] as string)
        : "";
  const navigateSection = useCallback((next: LiveSection, replace = false) => {
    setSection(next);
    if (typeof window === "undefined") return;
    const url = new URL(location.href);
    if (next === "overview") url.searchParams.delete("section");
    else url.searchParams.set("section", next);
    history[replace ? "replaceState" : "pushState"](null, "", url.toString());
  }, []);
  useEffect(() => {
    const el = shellRef.current as (HTMLElement & { inert: boolean }) | null;
    if (el) el.inert = howOpen || notifOpen;
  }, [howOpen, notifOpen]);
  useEffect(() => {
    const syncSection = () => {
      const params = new URLSearchParams(location.search);
      const s = params.get("section");
      const c = params.get("claim") || "";
      if (c) setTargetClaimId(c);
      if (
        s === "overview" ||
        s === "claims" ||
        s === "submit" ||
        s === "priorities" ||
        s === "review" ||
        s === "controls" ||
        s === "history"
      ) {
        setSection(s);
      } else {
        setSection("overview");
      }
    };
    setEvent(
      new URLSearchParams(location.search).get("event") ||
        process.env.NEXT_PUBLIC_DEMO_EVENT!,
    );
    const savedToken = sessionStorage.getItem("treasury-token") || "";
    const savedQuickUser = sessionStorage.getItem("treasury-quick-user") || "";
    if (savedQuickUser) {
      setQuickUser(savedQuickUser);
      setUsernameInput(savedQuickUser);
    }
    if (savedToken) {
      const exp = Number(parseJwtClaims(savedToken).exp || 0);
      const hasRefresh = Boolean(sessionStorage.getItem("treasury-refresh"));
      if (exp > 0 && exp * 1000 <= Date.now() + 60_000 && hasRefresh) {
        void refreshDemoToken()
          .then(() => {})
          .catch(() => {
            sessionStorage.removeItem("treasury-token");
            sessionStorage.removeItem("treasury-refresh");
            login("");
          });
      } else {
        login(savedToken);
      }
    }
    syncSection();
    window.addEventListener("popstate", syncSection);
    return () => window.removeEventListener("popstate", syncSection);
  }, []);
  async function refreshDemoToken(overrideRefreshToken?: string): Promise<string> {
    if (!overrideRefreshToken && refreshInFlightRef.current) {
      return refreshInFlightRef.current;
    }
    const rt =
      overrideRefreshToken ||
      sessionStorage.getItem("treasury-refresh") ||
      "";
    if (!rt) throw Error("No refresh token available.");
    const task = (async () => {
      const r = await fetch(
        "https://cognito-idp.ap-southeast-2.amazonaws.com/",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/x-amz-json-1.1",
            "X-Amz-Target": "AWSCognitoIdentityProviderService.InitiateAuth",
          },
          body: JSON.stringify({
            AuthFlow: "REFRESH_TOKEN_AUTH",
            ClientId: client,
            AuthParameters: {
              REFRESH_TOKEN: rt,
            },
          }),
        },
      );
      const d = await r.json();
      if (!r.ok || !d.AuthenticationResult?.AccessToken) {
        throw Error(d.message || "Unable to refresh demo session.");
      }
      const nextToken = String(d.AuthenticationResult.AccessToken);
      const effectiveRefresh = String(d.AuthenticationResult.RefreshToken || rt);
      sessionStorage.setItem("treasury-token", nextToken);
      sessionStorage.setItem("treasury-refresh", effectiveRefresh);
      sessionStorage.removeItem("treasury-quick-refresh");
      const claims = parseJwtClaims(nextToken);
      const resumedUser =
        (typeof claims.username === "string" && claims.username) ||
        (typeof claims["cognito:username"] === "string" &&
          (claims["cognito:username"] as string)) ||
        sessionStorage.getItem("treasury-quick-user") ||
        "";
      if (resumedUser) {
        sessionStorage.setItem("treasury-user", resumedUser);
        sessionStorage.setItem("treasury-quick-user", resumedUser);
        setQuickUser(resumedUser);
        setUsernameInput(resumedUser);
      }
      login(nextToken);
      return nextToken;
    })();
    if (!overrideRefreshToken) {
      refreshInFlightRef.current = task.finally(() => {
        refreshInFlightRef.current = null;
      });
    }
    return task;
  }
  useEffect(() => {
    if (!token) return;
    const exp = Number(parseJwtClaims(token).exp || 0);
    if (!exp || !sessionStorage.getItem("treasury-refresh")) return;
    const delayMs = Math.max(
      15_000,
      Math.min(exp * 1000 - Date.now() - 180_000, 21_600_000),
    );
    const timer = window.setTimeout(() => {
      void refreshDemoToken().catch(() => {});
    }, delayMs);
    return () => window.clearTimeout(timer);
  }, [token]);
  async function request(path = "", body?: object, target = event) {
    let activeToken = token || sessionStorage.getItem("treasury-token") || "";
    const exp = Number(parseJwtClaims(activeToken).exp || 0);
    if (
      activeToken &&
      exp > 0 &&
      exp * 1000 <= Date.now() + 90_000 &&
      sessionStorage.getItem("treasury-refresh")
    ) {
      try {
        activeToken = await refreshDemoToken();
      } catch {
        // Proceed with current token and let the 401 handler reset cleanly if rejected.
      }
    }
    const callFetch = (bearer: string) =>
      fetch(base + "/events/" + encodeURIComponent(target) + path, {
        method: body ? "POST" : "GET",
        headers: {
          Authorization: "Bearer " + bearer,
          ...(body ? { "Content-Type": "application/json" } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        cache: "no-store",
      });
    let r = await callFetch(activeToken);
    if (r.status === 401 && sessionStorage.getItem("treasury-refresh")) {
      try {
        const refreshed = await refreshDemoToken();
        r = await callFetch(refreshed);
      } catch {
        // Fall through to standard 401 cleanup below.
      }
    }
    const data = await r.json();
    if (!r.ok) {
      if (r.status === 401) {
        sessionStorage.removeItem("treasury-token");
        sessionStorage.removeItem("treasury-refresh");
        login("");
        set(undefined);
        setDesk(undefined);
        setDeskReceipt(undefined);
      }
      throw Object.assign(Error(data.error || data.message || "Request failed"), {
        status: r.status,
      });
    }
    return data;
  }
  useEffect(() => {
    setDeskPreviewUrl("");
    if (
      !deskReceipt ||
      !["image/png", "image/jpeg", "application/pdf"].includes(
        deskReceipt.type || "",
      )
    )
      return;
    const url = URL.createObjectURL(receiptBlob(deskReceipt));
    setDeskPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [deskReceipt]);
  async function loadLiveDesk(targetEvent: string, claimId: string) {
    const data = (await request(
      "/claims/" + claimId + "/review",
      undefined,
      targetEvent,
    )) as ReviewDesk;
    setDesk(data);
    setDeskReceipt(undefined);
    if (data.claim.receiptKey) {
      setDeskReceipt(
        (await request(
          "/claims/" + claimId + "/receipt",
          undefined,
          targetEvent,
        )) as Receipt,
      );
    }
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
    const enteredUser = String(f.get("username") || "").trim();
    const enteredPass = String(f.get("password") || "");
    if (!enteredUser) {
      say("Enter a demo username (e.g. treasurer, member, reviewer-a).");
      return;
    }
    if (enteredUser === "judge") {
      if (enteredPass !== "CodeQuestDemo" && enteredPass !== "CodeQuest#2026") {
        say("Use public password CodeQuest#2026 (or CodeQuestDemo for offline rehearsal).");
        return;
      }
      say("");
      approvePreview("");
      openPreview(true);
      return;
    }
    await run(async () => {
      const quickRefresh =
        sessionStorage.getItem("treasury-quick-refresh") || "";
      if (!enteredPass && quickRefresh && quickUser === enteredUser) {
        await refreshDemoToken(quickRefresh);
        return;
      }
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
              USERNAME: enteredUser,
              PASSWORD: enteredPass,
            },
          }),
        },
      );
      const d = await r.json();
      if (!d.AuthenticationResult)
        throw Error(
          d.__type?.includes("NotAuthorized")
            ? "Invalid username or password. Use one of treasurer, member, reviewer-a, reviewer-b with public judge password CodeQuest#2026."
            : d.message || "Unable to sign in. Please try again.",
        );
      const t = d.AuthenticationResult.AccessToken;
      sessionStorage.setItem("treasury-token", t);
      if (d.AuthenticationResult.RefreshToken) {
        sessionStorage.setItem(
          "treasury-refresh",
          d.AuthenticationResult.RefreshToken,
        );
      }
      sessionStorage.setItem("treasury-user", enteredUser);
      sessionStorage.setItem("treasury-quick-user", enteredUser);
      sessionStorage.removeItem("treasury-quick-refresh");
      setQuickUser(enteredUser);
      login(t);
    });
  }
  const pending = ledger?.claims.filter((c) => c.status === "Pending") || [];
  const clarificationNeeded =
    ledger?.claims.filter((c) => c.status === "Clarification requested") || [];
  const topPriorityClaimId =
    desk?.claim.id ||
    ledger?.ranking?.[0]?.id ||
    pending[0]?.id ||
    ledger?.claims?.[0]?.id ||
    "";
  async function copyDemoLink(claimOverride?: string) {
    if (typeof window === "undefined" || !event) return;
    const url = new URL(location.origin + "/");
    url.searchParams.set("event", event);
    url.searchParams.set("section", "review");
    const chosenClaim = claimOverride || topPriorityClaimId;
    if (chosenClaim) url.searchParams.set("claim", chosenClaim);
    const link = url.toString();
    try {
      await navigator.clipboard.writeText(link);
      setCopiedLink(true);
      say("Shareable Review Desk link copied: " + link);
      setTimeout(() => setCopiedLink(false), 2500);
    } catch {
      say("Copy this Review Desk demo link: " + link);
    }
  }
  useEffect(() => {
    if (!ledger) return;
    if (ledger.role === "Member" && ["priorities", "review", "controls"].includes(section)) {
      navigateSection("overview", true);
    } else if (ledger.role === "Approver" && ["submit", "controls"].includes(section)) {
      navigateSection("overview", true);
    } else if (ledger.role === "Treasurer" && section === "submit") {
      navigateSection("overview", true);
    }
  }, [ledger, section, navigateSection]);
  useEffect(() => {
    if (!token || !ledger || ledger.role === "Member" || section !== "review")
      return;
    const preferredClaim =
      (targetClaimId &&
        ledger.claims.some((c) => c.id === targetClaimId) &&
        targetClaimId) ||
      ledger.ranking?.[0]?.id ||
      ledger.claims?.[0]?.id;
    if (!preferredClaim) return;
    const key = event + ":" + preferredClaim;
    if (desk?.claim.id === preferredClaim || autoDeskRef.current === key) return;
    autoDeskRef.current = key;
    void run(() => loadLiveDesk(event, preferredClaim));
  }, [token, ledger, section, targetClaimId, event, desk?.claim.id]);
  const eventNotifications: ActionNotificationItem[] = (() => {
    if (!ledger) return [];
    const items: ActionNotificationItem[] = [];
    const pendingTotalPaise = ledger.claims
      .filter((c) => c.status === "Pending" || c.status === "Clarification requested")
      .reduce((sum, c) => sum + c.amountPaise, 0);
    if (
      ledger.role !== "Member" &&
      (pendingTotalPaise > ledger.budget.remainingPaise ||
        (ledger.budget.budgetPaise > 0 &&
          ledger.budget.remainingPaise / ledger.budget.budgetPaise <= 0.25))
    ) {
      items.push({
        id: "budget-alert-" + event + "-" + ledger.budget.version,
        severity:
          pendingTotalPaise > ledger.budget.remainingPaise ? "urgent" : "action",
        badge:
          pendingTotalPaise > ledger.budget.remainingPaise
            ? "Budget limit warning"
            : "Low budget warning",
        title: `${ledger.budget.name}: ${money(pendingTotalPaise)} pending vs ${money(ledger.budget.remainingPaise)} remaining`,
        detail:
          pendingTotalPaise > ledger.budget.remainingPaise
            ? `Pending claims exceed available remaining funds by ${money(pendingTotalPaise - ledger.budget.remainingPaise)}. Only claims within ${money(ledger.budget.remainingPaise)} can be approved.`
            : "Less than 25% of event allocation remains available.",
        actions: [
          {
            label:
              ledger.role === "Treasurer"
                ? "Open Treasurer controls"
                : "Open Funding order",
            onClick: () => {
              setNotifOpen(false);
              navigateSection(
                ledger.role === "Treasurer" ? "controls" : "priorities",
              );
            },
          },
        ],
      });
    }
    if (ledger.role !== "Member") {
      const rankOrder = ledger.ranking.length
        ? ledger.ranking.map((r) => ({
            claim: ledger.claims.find((c) => c.id === r.id),
            rank: r,
          }))
        : pending.map((c) => ({ claim: c, rank: undefined }));
      for (const { claim, rank } of rankOrder) {
        if (!claim || claim.status !== "Pending") continue;
        items.push({
          id: "pending-" + claim.id + "-" + ledger.budget.version,
          severity:
            claim.amountPaise > ledger.budget.remainingPaise
              ? "urgent"
              : "action",
          badge: rank
            ? rank.fund
              ? "Priority fundable claim"
              : "Deferred / over remaining"
            : "Pending claim",
          title: `${claim.title} (${money(claim.amountPaise)})`,
          detail:
            (rank ? `${rank.reason} · Score ${rank.score} · ` : "") +
            `${money(ledger.budget.remainingPaise)} available.`,
          actions: [
            {
              label: "Open Review Desk",
              onClick: () => {
                setNotifOpen(false);
                void run(async () => {
                  await loadLiveDesk(event, claim.id);
                  navigateSection("review");
                });
              },
            },
            {
              label: "Open Claims page",
              variant: "secondary",
              onClick: () => {
                setNotifOpen(false);
                navigateSection("claims");
              },
            },
          ],
        });
      }
      for (const clar of clarificationNeeded) {
        items.push({
          id: "awaiting-clarify-" + clar.id,
          severity: "info",
          badge: "Awaiting member reply",
          title: `${clar.title} (${money(clar.amountPaise)})`,
          detail: clar.reason
            ? `Waiting on member clarification: "${clar.reason}"`
            : "Waiting on member clarification.",
          actions: [
            {
              label: "Open Review Desk",
              variant: "secondary",
              onClick: () => {
                setNotifOpen(false);
                void run(async () => {
                  await loadLiveDesk(event, clar.id);
                  navigateSection("review");
                });
              },
            },
          ],
        });
      }
    } else {
      for (const clar of clarificationNeeded) {
        items.push({
          id: "member-clarify-" + clar.id + "-" + (clar.reason || ""),
          severity: "urgent",
          badge: "Clarification requested",
          title: `Action needed: ${clar.title} (${money(clar.amountPaise)})`,
          detail: clar.reason
            ? `Reviewer note: "${clar.reason}". Open Claims to reply or attach a corrected receipt.`
            : "Open Claims to reply or attach a corrected receipt.",
          actions: [
            {
              label: "Reply to clarification",
              onClick: () => {
                setNotifOpen(false);
                navigateSection("claims");
              },
            },
          ],
        });
      }
      for (const decided of ledger.claims.filter(
        (c) => c.status === "Approved" || c.status === "Rejected",
      )) {
        items.push({
          id: "member-decided-" + decided.id + "-" + decided.status,
          severity: decided.status === "Approved" ? "success" : "urgent",
          badge: `Claim ${decided.status}`,
          title: `${decided.title} · ${money(decided.amountPaise)}`,
          detail: decided.reason
            ? `Reviewer note: "${decided.reason}"`
            : `Claim marked ${decided.status}.`,
          actions: [
            {
              label: "View in Claims",
              variant: "secondary",
              onClick: () => {
                setNotifOpen(false);
                navigateSection("claims");
              },
            },
          ],
        });
      }
    }
    return items;
  })();
  const eventNotifSig = eventNotifications.map((i) => i.id).join("|");
  useEffect(() => {
    if (!token || !ledger || !eventNotifSig) return;
    if (section === "review") return;
    if (seenNotifSigRef.current === eventNotifSig) return;
    seenNotifSigRef.current = eventNotifSig;
    setNotifOpen(true);
  }, [token, ledger, eventNotifSig, section]);
  async function mutate(
    path: string,
    fields: object,
    refreshDeskClaimId?: string,
  ) {
    await run(async () => {
      try {
        const next = await request(path, {
          ...fields,
          version: ledger?.budget.version,
        });
        set(next);
        if (next.role === "Treasurer")
          setPortfolio((await request("/portfolio")).ranking);
        if (refreshDeskClaimId) await loadLiveDesk(event, refreshDeskClaimId);
        say("Ledger updated.");
      } catch (err) {
        if ((err as { status?: number }).status === 409) {
          try {
            const refreshed = await request();
            set(refreshed);
            if (refreshed.role === "Treasurer")
              setPortfolio((await request("/portfolio")).ranking);
            if (refreshDeskClaimId) await loadLiveDesk(event, refreshDeskClaimId);
          } catch {}
        }
        throw err;
      }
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
    <>
    <main className="live" ref={shellRef} aria-hidden={howOpen || notifOpen}>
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
          {process.env.NEXT_PUBLIC_COMMUNITY_CLIENT_ID ? (
            <a href="/community/">Community workspace</a>
          ) : (
            <>
              CodeQuest <em>/</em> AWS GLITCH
            </>
          )}
          <GitHubRepoLink compact />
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
          {["Mandatory safety permit", "Optional souvenir gifts"].map((title) => (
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
            <div className="cover-badges">
              <span>SHA-256 Receipt Dedup</span>
              <span>DynamoDB Atomic Lock</span>
              <span>Zero Money Movement</span>
            </div>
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
              Select a demo role below and enter <code>CodeQuest#2026</code> to
              open{" "}
              <b>
                {event === "replay-techfest-demo"
                  ? "Campus TechFest — Fresh Replay"
                  : event === "recording-16a9ac8a552c49869c70c3f58c54e012"
                    ? "Campus TechFest — Judge Demo"
                    : "your live AWS demo event"}
              </b>{" "}
              with all judge accounts pre-assigned.
            </p>
            <div className="role-pills">
              {[
                ["treasurer", "Treasurer"],
                ["member", "Member"],
                ["reviewer-a", "Reviewer A"],
                ["reviewer-b", "Reviewer B"],
              ].map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  className={usernameInput === id ? "is-active" : undefined}
                  onClick={() => {
                    setUsernameInput(id);
                    say("");
                  }}
                >
                  {label} ({id})
                </button>
              ))}
            </div>
            <p className="guide-hint">
              {usernameInput === "treasurer"
                ? "Treasurer: creates events, assigns member/reviewer access, adjusts budgets, opens the Review Desk for final approvals, and exports Closeout CSV."
                : usernameInput === "member"
                  ? "Member: submits claims with optional private S3 receipts, tracks status, and replies to clarification requests."
                  : "Approver: opens the Review Desk, inspects receipts and exact-match warnings, and requests clarification or rejects claims (cannot finalize funding)."}
            </p>
            <label htmlFor="demo-username">
              Username
              <input
                id="demo-username"
                name="username"
                value={usernameInput}
                autoComplete="username"
                required
                onChange={(e) => {
                  setUsernameInput(e.target.value);
                  say("");
                }}
              />
            </label>
            <label htmlFor="demo-password">
              Public judge password: <code>CodeQuest#2026</code>
            </label>
            <div className="passwordBox">
              <input
                id="demo-password"
                name="password"
                autoComplete="current-password"
                type={showPassword ? "text" : "password"}
                placeholder={
                  quickUser && usernameInput.trim() === quickUser
                    ? "Leave blank to quick-resume or enter CodeQuest#2026"
                    : "Enter CodeQuest#2026"
                }
                required={!quickUser || usernameInput.trim() !== quickUser}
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
            {quickUser && (
              <button
                type="button"
                className="enter"
                disabled={busy}
                onClick={() => {
                  const quickRt =
                    sessionStorage.getItem("treasury-quick-refresh") || "";
                  if (!quickRt) {
                    setUsernameInput(quickUser);
                    say("Saved browser-tab quick session cleared; enter CodeQuest#2026 to sign in.");
                    return;
                  }
                  void run(async () => {
                    await refreshDemoToken(quickRt);
                  });
                }}
              >
                {busy
                  ? "Signing in…"
                  : `Sign in automatically as ${quickUser}`}
                <ArrowRight size={18} />
              </button>
            )}
            <button
              className={quickUser ? "secondary-btn" : "enter"}
              disabled={busy}
            >
              {busy ? "Signing in…" : "Open live workspace"}
              <ArrowRight size={18} />
            </button>
            <button
              type="button"
              className="secondary-btn"
              onClick={() => {
                say("");
                approvePreview("");
                openPreview(true);
              }}
            >
              Or open offline practice simulation (no sign-in)
            </button>
            <details>
              <summary>Public judge credentials &amp; roles</summary>
              <p>
                Single public judge password for all AWS Cognito demo accounts:{" "}
                <b>CodeQuest#2026</b>. Roles: <b>treasurer</b> (events, budget,
                Review Desk approvals, closeout CSV), <b>member</b> (submit
                claims &amp; receipts), <b>reviewer-a</b> / <b>reviewer-b</b>{" "}
                (review &amp; request clarification).
              </p>
            </details>
          </form>
        </div>
      ) : (
        <>
          <section className="ledgerTitle">
            <small>EVENT WORKSPACE</small>
            <h1>Reimbursement ledger</h1>
            <p className="guide-hint">
              Signed in via Amazon Cognito as{" "}
              <b>{groups.join(" / ") || "User"}</b>.{" "}
              {ledger?.role === "Treasurer"
                ? "You can manage event access, adjust budgets, open the Review Desk to finalize approvals, and download the approved Closeout CSV."
                : ledger?.role === "Approver"
                  ? "You can open the Review Desk to inspect receipts, exact-match warnings, and request clarification or reject claims. Only Treasurer can finalize funding."
                  : "You can submit claims with private receipts and respond to clarification requests. Your claims stay private from other unassigned members."}{" "}
              <button
                type="button"
                className="guide-trigger"
                onClick={() => setHowOpen(true)}
              >
                Open How it works guide
              </button>
            </p>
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
                  setDesk(undefined);
                  setDeskReceipt(undefined);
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
              type="button"
              className={
                "notif-trigger " +
                (eventNotifications.length > 0 ? "has-updates" : "")
              }
              disabled={busy || !ledger}
              onClick={() => setNotifOpen(true)}
            >
              <Bell size={16} aria-hidden="true" />
              Notifications &amp; actions
              <span className="notif-count">{eventNotifications.length}</span>
            </button>
            <button
              type="button"
              disabled={busy || !event}
              onClick={() => void copyDemoLink()}
            >
              {copiedLink ? <Check size={16} /> : <Copy size={16} />}
              {copiedLink ? "Demo link copied!" : "Copy demo link"}
            </button>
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
                  if (desk) await loadLiveDesk(event, desk.claim.id);
                })
              }
            >
              Refresh ledger
            </button>
            <button
              disabled={busy}
              onClick={() => {
                const rt = sessionStorage.getItem("treasury-refresh") || "";
                const signedOutUser =
                  activeUsername ||
                  sessionStorage.getItem("treasury-user") ||
                  usernameInput ||
                  "treasurer";
                if (rt) sessionStorage.setItem("treasury-quick-refresh", rt);
                if (signedOutUser) {
                  sessionStorage.setItem("treasury-quick-user", signedOutUser);
                  setQuickUser(signedOutUser);
                  setUsernameInput(signedOutUser);
                }
                sessionStorage.removeItem("treasury-token");
                sessionStorage.removeItem("treasury-refresh");
                sessionStorage.removeItem("treasury-user");
                seenNotifSigRef.current = "";
                login("");
                set(undefined);
                setDesk(undefined);
                setDeskReceipt(undefined);
                navigateSection("overview", true);
              }}
            >
              Sign out
            </button>
          </div>
          {(busy || msg) && (
            <p role="status" className="status-banner">
              {busy ? "Loading ledger…" : msg}
            </p>
          )}
          {ledger && (
            <>
              <nav className="page-nav" aria-label="Workspace pages">
                <button
                  type="button"
                  className={section === "overview" ? "is-active" : undefined}
                  onClick={() => navigateSection("overview")}
                >
                  Overview
                </button>
                {ledger.role === "Member" && (
                  <button
                    type="button"
                    className={section === "submit" ? "is-active" : undefined}
                    onClick={() => navigateSection("submit")}
                  >
                    Submit claim
                  </button>
                )}
                <button
                  type="button"
                  className={section === "claims" ? "is-active" : undefined}
                  onClick={() => navigateSection("claims")}
                >
                  Claims ({ledger.claims.length})
                </button>
                {ledger.role !== "Member" && (
                  <button
                    type="button"
                    className={section === "priorities" ? "is-active" : undefined}
                    onClick={() => navigateSection("priorities")}
                  >
                    Funding order
                  </button>
                )}
                {ledger.role !== "Member" && (
                  <button
                    type="button"
                    className={section === "review" ? "is-active" : undefined}
                    onClick={() => navigateSection("review")}
                  >
                    Review desk{desk ? " · " + desk.claim.title : ""}
                  </button>
                )}
                {ledger.role === "Treasurer" && (
                  <button
                    type="button"
                    className={section === "controls" ? "is-active" : undefined}
                    onClick={() => navigateSection("controls")}
                  >
                    Treasurer controls
                  </button>
                )}
                <button
                  type="button"
                  className={section === "history" ? "is-active" : undefined}
                  onClick={() => navigateSection("history")}
                >
                  Decision history ({ledger.audit.length})
                </button>
              </nav>

              {section === "overview" && (
                <section className="section-page" key="overview">
                  <div className="section-page-head">
                    <h2>{ledger.budget.name} · Budget overview</h2>
                    <button
                      type="button"
                      disabled={busy || !event}
                      onClick={() => void copyDemoLink()}
                    >
                      {copiedLink ? <Check size={16} /> : <Copy size={16} />}
                      {copiedLink ? "Demo link copied!" : "Copy demo link"}
                    </button>
                  </div>
                  <div className="next-action-card">
                    <div>
                      <small>NEXT ACTION FOR {ledger.role.toUpperCase()}</small>
                      {ledger.role === "Member" ? (
                        clarificationNeeded.length > 0 ? (
                          <>
                            <h3>Reply to clarification</h3>
                            <p>
                              <b>{clarificationNeeded[0].title}</b> needs your
                              response
                              {clarificationNeeded[0].reason
                                ? `: "${clarificationNeeded[0].reason}"`
                                : "."}
                            </p>
                          </>
                        ) : (
                          <>
                            <h3>Submit expense</h3>
                            <p>
                              {money(ledger.budget.remainingPaise)} remaining in{" "}
                              {ledger.budget.name}. Upload a PDF, PNG, JPG, or
                              TXT receipt up to 1 MB.
                            </p>
                          </>
                        )
                      ) : topPriorityClaimId && pending.length > 0 ? (
                        <>
                          <h3>Review next claim</h3>
                          <p>
                            <b>
                              {ledger.ranking[0]?.title || pending[0]?.title}
                            </b>{" "}
                            (
                            {money(
                              ledger.ranking[0]?.amountPaise ||
                                pending[0]?.amountPaise ||
                                0,
                            )}
                            ) is waiting against{" "}
                            {money(ledger.budget.remainingPaise)} available.
                          </p>
                        </>
                      ) : (
                        <>
                          <h3>All claims reviewed</h3>
                          <p>
                            No pending claims remain in {ledger.budget.name}.
                            {ledger.role === "Treasurer"
                              ? " Export Closeout CSV or switch to the fresh replay event."
                              : " Inspect decision history or switch events."}
                          </p>
                        </>
                      )}
                    </div>
                    <div className="tools">
                      {ledger.role === "Member" ? (
                        clarificationNeeded.length > 0 ? (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => navigateSection("claims")}
                          >
                            Reply to clarification
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => navigateSection("submit")}
                          >
                            Submit expense
                          </button>
                        )
                      ) : topPriorityClaimId && pending.length > 0 ? (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            run(async () => {
                              await loadLiveDesk(event, topPriorityClaimId);
                              navigateSection("review");
                            })
                          }
                        >
                          Open Review Desk
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => navigateSection("claims")}
                        >
                          View claims
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="metrics">
                    <article>
                      <small>Budget</small>
                      <strong><AnimatedMoney paise={ledger.budget.budgetPaise} /></strong>
                    </article>
                    <article>
                      <small>Remaining</small>
                      <strong><AnimatedMoney paise={ledger.budget.remainingPaise} /></strong>
                    </article>
                    <article>
                      <small>Pending claims</small>
                      <strong>{pending.length}</strong>
                    </article>
                  </div>
                  <BudgetProgressBar
                    allocatedPaise={ledger.budget.budgetPaise}
                    approvedPaise={
                      ledger.budget.budgetPaise - ledger.budget.remainingPaise
                    }
                    pendingPaise={ledger.claims
                      .filter(
                        (c) =>
                          c.status === "Pending" ||
                          c.status === "Clarification requested",
                      )
                      .reduce((sum, c) => sum + c.amountPaise, 0)}
                    label={`${ledger.budget.name} budget utilization`}
                  />
                  <div className="overview-cards">
                    <article>
                      <h3>Claims ledger</h3>
                      <p>
                        View all {ledger.claims.length} claim(s) for this event,
                        download receipts, or reply to clarifications.
                      </p>
                      <button
                        type="button"
                        onClick={() => navigateSection("claims")}
                      >
                        Open Claims page
                      </button>
                    </article>
                    {ledger.role === "Member" ? (
                      <article>
                        <h3>Submit expense claim</h3>
                        <p>
                          Upload a fictional receipt (up to 1 MiB) and submit a
                          new reimbursement claim.
                        </p>
                        <button
                          type="button"
                          onClick={() => navigateSection("submit")}
                        >
                          Open Submit claim page
                        </button>
                      </article>
                    ) : (
                      <>
                        <article>
                          <h3>Funding priority &amp; Review Desk</h3>
                          <p>
                            Inspect Naive Bayes priority rankings, exact-match
                            SHA-256 warnings, and per-claim budget projections.
                          </p>
                          <button
                            type="button"
                            onClick={() => navigateSection("priorities")}
                          >
                            Open Funding order page
                          </button>
                        </article>
                        {ledger.role === "Treasurer" && (
                          <article>
                            <h3>Treasurer controls &amp; CSV</h3>
                            <p>
                              Create events, assign member/approver accounts,
                              adjust budgets, and export Closeout CSV.
                            </p>
                            <button
                              type="button"
                              onClick={() => navigateSection("controls")}
                            >
                              Open Treasurer controls page
                            </button>
                          </article>
                        )}
                      </>
                    )}
                    <article>
                      <h3>Decision history</h3>
                      <p>
                        Inspect all {ledger.audit.length} immutable{" "}
                        <code>AUDIT#</code> records for this event.
                      </p>
                      <button
                        type="button"
                        onClick={() => navigateSection("history")}
                      >
                        Open Decision history page
                      </button>
                    </article>
                  </div>
                </section>
              )}

              {section === "controls" && ledger.role === "Treasurer" && (
                <section className="section-page" key={event}>
                  <h2>Treasurer controls</h2>
                  <p className="guide-hint">
                    Every budget update, access change, and approval increments
                    the event&apos;s optimistic lock version in DynamoDB. Cuts
                    below already-approved spending are rejected.
                  </p>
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
                              amountPaise: Math.round(
                                Number(f.get("amount")) * 100,
                              ),
                            },
                            id,
                          );
                          set(undefined);
                          setDesk(undefined);
                          const url = new URL(location.href);
                          url.searchParams.set("event", id);
                          url.searchParams.delete("section");
                          history.pushState(null, "", url.toString());
                          setEvent(id);
                          setSection("overview");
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
                  <details>
                    <summary>Manage assigned accounts</summary>
                    <p className="guide-hint">
                      Both Cognito group membership and explicit event
                      assignment here must match before any member or reviewer
                      can view this event or its receipts.
                    </p>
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
                          value={budgetRupeesInput}
                          onChange={(e) => setBudgetRupeesInput(e.target.value)}
                          required
                        />
                      </label>
                      <LiveAmountImpact
                        allocatedPaise={ledger.budget.budgetPaise}
                        availablePaise={ledger.budget.remainingPaise}
                        enteredRupees={Number(budgetRupeesInput)}
                        mode="budget"
                      />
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
                  <div className="tools">
                    <button
                      disabled={busy}
                      onClick={() =>
                        run(async () => {
                          const { csv } = (await request("/closeout")) as {
                            csv: string;
                          };
                          downloadBlob(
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
                  <p className="guide-hint">
                    Exports strictly <b>Approved</b> expenses with amount,
                    reviewer, and UTC decision timestamp—omitting private S3
                    receipt keys and bank details, and neutralizing spreadsheet
                    formulas.
                  </p>
                </section>
              )}
              {section === "review" && ledger.role !== "Member" && !desk && (
                <section className="section-page">
                  <div className="section-page-head">
                    <h2>Treasurer Review Desk</h2>
                    <button
                      type="button"
                      onClick={() => navigateSection("claims")}
                    >
                      Back to Claims
                    </button>
                  </div>
                  <p className="guide-hint">
                    Select any claim below to open it inside the Review Desk:
                  </p>
                  {!ledger.claims.length ? (
                    <p>No claims in this event yet.</p>
                  ) : (
                    ledger.claims.map((c) => (
                      <article className="entry" key={c.id}>
                        <div>
                          <b>{c.title}</b>
                          <p>
                            {c.status} · {money(c.amountPaise)}
                          </p>
                        </div>
                        <button
                          disabled={busy}
                          onClick={() => run(() => loadLiveDesk(event, c.id))}
                        >
                          Open Review Desk
                        </button>
                      </article>
                    ))
                  )}
                </section>
              )}
              {section === "review" && desk && ledger.role !== "Member" && (
                <section
                  className="review-desk section-page"
                  id="live-review-desk"
                  aria-label="Treasurer Review Desk"
                >
                  <p className="guide-hint">
                    <b>How the Review Desk works:</b> Amounts are calculated
                    server-side in integer paise (counting this claim once).
                    Receipts are fingerprinted with SHA-256 on upload so exact
                    file duplicates are flagged even when renamed. Approval
                    runs an atomic DynamoDB transaction checking version,
                    pending status, and remaining budget together.
                  </p>
                  <div className="tools">
                    <div>
                      <small>TREASURER REVIEW DESK</small>
                      <h2>{desk.claim.title}</h2>
                      <p>
                        {desk.claim.status} · {money(desk.claim.amountPaise)}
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
                          run(() => loadLiveDesk(event, desk.claim.id))
                        }
                      >
                        Refresh preview
                      </button>
                      <button
                        disabled={busy}
                        onClick={() => {
                          setDesk(undefined);
                          setDeskReceipt(undefined);
                          navigateSection("claims");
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
                        <dd><AnimatedMoney paise={Number(value)} /></dd>
                      </div>
                    ))}
                  </dl>
                  <BudgetProgressBar
                    allocatedPaise={desk.allocatedPaise}
                    approvedPaise={desk.approvedPaise}
                    pendingPaise={desk.pendingPaise}
                    candidatePaise={
                      desk.claim.status === "Pending"
                        ? desk.claim.amountPaise
                        : 0
                    }
                    label="Review Desk live budget impact"
                  />
                  <div className="accessLayout">
                    <article>
                      <h3>Receipt</h3>
                      {!desk.claim.receiptKey ? (
                        <p>No receipt attached.</p>
                      ) : deskReceipt ? (
                        <>
                          {deskPreviewUrl ? (
                            deskReceipt.type === "application/pdf" ? (
                              <iframe
                                className="desk-receipt"
                                src={deskPreviewUrl}
                                title="Private PDF receipt"
                                sandbox=""
                              />
                            ) : (
                              <img
                                className="desk-receipt"
                                src={deskPreviewUrl}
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
                                  return "Binary attachment (" + (deskReceipt.name || "receipt") + ")";
                                }
                              })()}
                            </pre>
                          )}
                          <button
                            disabled={busy}
                            onClick={() =>
                              downloadBlob(
                                receiptBlob(deskReceipt),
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
                          <p>
                            No indexed exact file match found across demo
                            events.
                          </p>
                          {(desk.uncheckedReceiptsCount ?? 0) > 0 && (
                            <p className="desk-warning">
                              {desk.uncheckedReceiptsCount} older claim(s) in
                              this event have no SHA-256 fingerprint and remain
                              unchecked.
                            </p>
                          )}
                        </>
                      ) : (
                        <>
                          <p className="desk-warning">
                            Exact file match — the receipt bytes match a
                            submitted version of another claim.
                          </p>
                          <ul>
                            {desk.matches.map((match) => (
                              <li key={match.claimId}>
                                {match.title} ({match.eventId}) ·{" "}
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
                  {desk.claim.status === "Pending" && (
                    <form
                      key={desk.claim.id + "-" + desk.version}
                      onSubmit={(e) => {
                        e.preventDefault();
                        const f = new FormData(e.currentTarget);
                        const op = (
                          e.nativeEvent as SubmitEvent
                        ).submitter?.getAttribute("value");
                        if (op)
                          void mutate(
                            "/claims/" + desk.claim.id + "/" + op,
                            {
                              reason: f.get("reason"),
                              acknowledgeDuplicate:
                                f.get("acknowledge") === "on",
                            },
                            desk.claim.id,
                          );
                      }}
                    >
                      <label>
                        Decision reason
                        <input name="reason" required maxLength={500} />
                      </label>
                      {desk.matches.length > 0 &&
                        desk.eligible &&
                        ledger.role === "Treasurer" && (
                          <label className="desk-check">
                            <input type="checkbox" name="acknowledge" /> I
                            reviewed the exact file match and have documented
                            why approval is appropriate.
                          </label>
                        )}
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
                      {ledger.role === "Treasurer" &&
                        (!desk.eligible ||
                          desk.claim.amountPaise > desk.availablePaise) && (
                          <div className="desk-warning">
                            {desk.claim.amountPaise > desk.availablePaise ? (
                              <>
                                <b>Approve funding is locked:</b> Only{" "}
                                {money(desk.availablePaise)} remains, which
                                cannot cover this{" "}
                                {money(desk.claim.amountPaise)} claim (short by{" "}
                                {money(
                                  desk.claim.amountPaise - desk.availablePaise,
                                )}
                                ).
                              </>
                            ) : desk.blockingClaim ? (
                              <>
                                <b>Approve funding is queued:</b> Higher-ranked
                                claim <b>{desk.blockingClaim.title}</b> must be
                                decided first.{" "}
                                <button
                                  type="button"
                                  className="secondary-btn"
                                  style={{
                                    width: "auto",
                                    marginBottom: 0,
                                    marginTop: 8,
                                  }}
                                  disabled={busy}
                                  onClick={() =>
                                    void run(() =>
                                      loadLiveDesk(event, desk.blockingClaim!.id),
                                    )
                                  }
                                >
                                  Open {desk.blockingClaim.title}
                                </button>
                              </>
                            ) : (
                              "Approve funding is locked because remaining funds are insufficient."
                            )}
                          </div>
                        )}
                      <div className="tools">
                        {ledger.role === "Treasurer" && (
                          <button
                            value="approve"
                            disabled={
                              busy ||
                              !desk.eligible ||
                              desk.claim.amountPaise > desk.availablePaise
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
                    </form>
                  )}
                  <h3>Claim timeline</h3>
                  {desk.audit.length === 0
                    ? "No claim events yet."
                    : desk.audit.map((a) => (
                        <p key={a.SK}>
                          {a.action} · {a.reason}{" "}
                          {new Date(a.timestamp).toLocaleString()} · Recorded by{" "}
                          {a.approver}
                          {a.acknowledgedDuplicate
                            ? " · Exact file match acknowledged"
                            : ""}
                        </p>
                      ))}
                </section>
              )}
              {section === "priorities" && ledger.role !== "Member" && (
                <section className="section-page" key="priorities">
                  <h2>Event funding order</h2>
                  <p>
                    The text classifier estimates operational importance. Nearer
                    deadlines add urgency. Review the evidence before deciding.
                  </p>
                  {ranking(ledger.ranking)}
                </section>
              )}
              {section === "submit" && ledger.role === "Member" && (
                <section className="section-page" key="submit">
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const form = e.currentTarget,
                        f = new FormData(form);
                      void run(async () => {
                        try {
                          const receiptFields = await encodeValidatedReceipt(
                            submitFile,
                            "claim",
                          );
                          await request("/claims", {
                            title: f.get("title"),
                            purpose: f.get("purpose"),
                            deadline: f.get("deadline"),
                            amountPaise: Math.round(
                              Number(f.get("amount")) * 100,
                            ),
                            ...receiptFields,
                          });
                          set(await request());
                          form.reset();
                          setSubmitFile(null);
                          setClaimRupeesInput("");
                          say("Claim submitted and saved.");
                          navigateSection("claims");
                        } catch (err) {
                          const baseMsg = (err as Error).message;
                          throw Error(
                            /not saved/i.test(baseMsg)
                              ? baseMsg
                              : `${baseMsg} Your claim was not saved — check the form or receipt and try again.`,
                          );
                        }
                      });
                    }}
                  >
                    <h2>Submit a claim</h2>
                    <p className="guide-hint">
                      Uploaded receipts go straight to private S3 and receive a
                      server-side SHA-256 fingerprint. Our built-in Naive Bayes
                      classifier ranks safety/essential needs ahead of optional
                      items without using identity or timestamps.
                    </p>
                    <label>
                      Description
                      <input
                        name="title"
                        required
                        maxLength={100}
                        placeholder="e.g., Mandatory safety permit"
                      />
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
                        value={claimRupeesInput}
                        onChange={(e) => setClaimRupeesInput(e.target.value)}
                      />
                    </label>
                    <LiveAmountImpact
                      allocatedPaise={ledger.budget.budgetPaise}
                      availablePaise={ledger.budget.remainingPaise}
                      enteredRupees={Number(claimRupeesInput)}
                      mode="claim"
                    />
                    <ReceiptFileField
                      label="Fictional receipt (optional)"
                      inputName="receipt"
                      disabled={busy}
                      contextLabel="claim"
                      file={submitFile}
                      onChange={setSubmitFile}
                    />
                    <button disabled={busy}>Submit claim</button>
                  </form>
                </section>
              )}
              {section === "claims" && (
                <section className="section-page" key="claims">
                  <h2>Claims</h2>
                  {!ledger.claims.length && <p>No claims yet.</p>}
                {ledger.claims.map((c) => (
                  <article className="entry" key={c.id}>
                    <div>
                      <b>{c.title}</b>
                      <p>
                        <span
                          className={
                            c.status === "Approved"
                              ? "approved"
                              : c.status === "Rejected"
                                ? "rejected"
                                : "pending"
                          }
                        >
                          {c.status}
                        </span>{" "}
                        · {money(c.amountPaise)}
                      </p>
                    </div>
                    {ledger.role !== "Member" && (
                      <button
                        disabled={busy}
                        onClick={() =>
                          run(async () => {
                            await loadLiveDesk(event, c.id);
                            navigateSection("review");
                          })
                        }
                      >
                        Open Review Desk
                      </button>
                    )}
                    {c.receiptKey && (
                      <button
                        disabled={busy}
                        onClick={() =>
                          run(async () => {
                            const file = (await request(
                              "/claims/" + c.id + "/receipt",
                            )) as Receipt;
                            downloadBlob(
                              receiptBlob(file),
                              file.name || "demo-receipt",
                            );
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
                            void (async () => {
                              try {
                                const extraReceipt =
                                  op === "reply"
                                    ? await encodeValidatedReceipt(
                                        replyFiles[c.id] || null,
                                        "clarification reply",
                                      )
                                    : {};
                                await mutate("/claims/" + c.id + "/" + op, {
                                  reason: f.get("reason"),
                                  ...extraReceipt,
                                });
                                if (op === "reply") {
                                  setReplyFiles((prev) => ({
                                    ...prev,
                                    [c.id]: null,
                                  }));
                                }
                              } catch (err) {
                                const baseMsg = (err as Error).message;
                                say(
                                  /not saved/i.test(baseMsg)
                                    ? baseMsg
                                    : `${baseMsg} Your clarification reply was not saved — fix or remove the attachment and try again.`,
                                );
                              }
                            })();
                        }}
                      >
                        <label>
                          {ledger.role === "Member"
                            ? "Your clarification"
                            : "Decision reason"}
                          <input name="reason" required maxLength={500} />
                        </label>
                        {ledger.role === "Member" ? (
                          <>
                            <ReceiptFileField
                              label="Corrected receipt (optional)"
                              inputName="file"
                              disabled={busy}
                              contextLabel="clarification reply"
                              file={replyFiles[c.id] || null}
                              onChange={(nextFile) =>
                                setReplyFiles((prev) => ({
                                  ...prev,
                                  [c.id]: nextFile,
                                }))
                              }
                            />
                            <button value="reply" disabled={busy}>
                              Send clarification
                            </button>
                          </>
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
              )}
              {section === "history" && (
                <section className="section-page" key="history">
                  <h2>Decision history</h2>
                  <p className="guide-hint">
                    Every creation, budget edit, approval, clarification,
                    duplicate acknowledgement, and rejection writes an append-only
                    AUDIT# record inside the same DynamoDB transaction.
                  </p>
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
              )}
            </>
          )}
        </>
      )}
    </main>
    <HowItWorksModal open={howOpen} onClose={() => setHowOpen(false)} />
    <ActionNotificationsPopup
      open={notifOpen}
      onClose={() => setNotifOpen(false)}
      title={
        ledger
          ? `${ledger.budget.name} · Notifications & Actions`
          : "Event Notifications"
      }
      subtitle="Pending claim reviews, funding warnings, clarification requests, and decision updates appear here with direct action buttons."
      items={eventNotifications}
      busy={busy}
    />
    </>
  );
}
