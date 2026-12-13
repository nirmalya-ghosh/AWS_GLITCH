"use client";

import { PdfReceiptPreview } from "@/components/PdfReceiptPreview";
import {
  ArrowRight,
  Bell,
  Check,
  CheckCheck,
  Copy,
  Eye,
  EyeOff,
  Landmark,
  ReceiptText,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Users,
  Wallet,
} from "lucide-react";
import {
  FormEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ActionNotificationsPopup,
  type ActionNotificationItem,
} from "@/components/ActionNotificationsPopup";
import {
  AnimatedMoney,
  BudgetProgressBar,
  LiveAmountImpact,
} from "@/components/BudgetVisuals";
import { GitHubRepoLink } from "@/components/GitHubRepoLink";
import { HowItWorksModal } from "@/components/HowItWorksModal";
import {
  ReceiptFileField,
  validateReceiptFile,
} from "@/components/ReceiptFileField";
import {
  buildReviewPreview,
  canManageGroup,
  canViewGroup,
  createInitialSandboxState,
  generateCloseoutCsv,
  loadSandboxState,
  PERSONA_META,
  rankEventClaims,
  saveSandboxState,
  sha256HexFromBytes,
  type PersonaId,
  type SandboxAudit,
  type SandboxEvent,
  type SandboxReceipt,
  type SandboxRole,
  type SandboxState,
} from "@/lib/demo-sandbox";

type SectionId =
  | "oversight"
  | "groups"
  | "profile"
  | "group"
  | "ledger"
  | "submit"
  | "review"
  | "history";

const SESSION_PERSONA_KEY = "demo-active-persona-v1";
const QUICK_PERSONA_KEY = "demo-quick-persona-v1";
const PUBLIC_JUDGE_PASSWORD = "CodeQuest#2026";

const money = (paise: number) =>
  (paise / 100).toLocaleString("en-IN", {
    style: "currency",
    currency: "INR",
  });

const ageLabel = (iso: string) => {
  const mins = Math.max(
    1,
    Math.round((Date.now() - new Date(iso).getTime()) / 60_000),
  );
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 48) return `${hrs}h ago`;
  return `${Math.round(hrs / 24)}d ago`;
};

function downloadBlob(data: Blob, filename: string) {
  const url = URL.createObjectURL(data);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function receiptBlob(receipt: SandboxReceipt) {
  const raw = atob(receipt.dataBase64);
  const bytes = Uint8Array.from(raw, (c) => c.charCodeAt(0));
  return new Blob([bytes], { type: receipt.type || "application/octet-stream" });
}

async function readSandboxReceipt(
  file: File | null,
  contextLabel = "claim",
): Promise<SandboxReceipt | undefined> {
  if (!file || !file.name) return undefined;
  const err = validateReceiptFile(file, contextLabel);
  if (err) throw new Error(err);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const sha256 = await sha256HexFromBytes(bytes);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return {
    key: `demo/${crypto.randomUUID()}-${file.name}`,
    name: file.name,
    type: file.type || "application/octet-stream",
    dataBase64: btoa(binary),
    sha256,
  };
}

export default function LiveLedger() {
  const [sandbox, setSandbox] = useState<SandboxState>(() =>
    createInitialSandboxState("preloaded"),
  );
  const [sandboxRestored, setSandboxRestored] = useState(false);
  const [activePersona, setActivePersona] = useState<PersonaId | null>(null);
  const [quickPersona, setQuickPersona] = useState<PersonaId | null>(null);
  const [selectedRoleInput, setSelectedRoleInput] =
    useState<PersonaId>("treasurer");
  const [showPassword, setShowPassword] = useState(false);
  const [authError, setAuthError] = useState("");
  const [statusMessage, setStatusMessage] = useState("");

  const [section, setSection] = useState<SectionId>("oversight");
  const [groupId, setGroupId] = useState("grp-tech");
  const [eventId, setEventId] = useState("evt-techfest");
  const [reviewClaimId, setReviewClaimId] = useState("");
  const [copiedLink, setCopiedLink] = useState(false);
  const [passwordCopy, setPasswordCopy] = useState<"idle" | "copied" | "error">("idle");
  const [howOpen, setHowOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const seenNotifSigRef = useRef("");
  const shellRef = useRef<HTMLElement>(null);

  const [submitFile, setSubmitFile] = useState<File | null>(null);
  const [replyFiles, setReplyFiles] = useState<Record<string, File | null>>({});
  const [claimRupeesInput, setClaimRupeesInput] = useState("");
  const [budgetRupeesInput, setBudgetRupeesInput] = useState("");
  const [receiptPreviewUrl, setReceiptPreviewUrl] = useState("");

  useEffect(() => {
    const loaded = loadSandboxState();
    setSandbox(loaded);
    setSandboxRestored(true);
    const savedActive = sessionStorage.getItem(
      SESSION_PERSONA_KEY,
    ) as PersonaId | null;
    const savedQuick = sessionStorage.getItem(
      QUICK_PERSONA_KEY,
    ) as PersonaId | null;
    if (savedQuick && PERSONA_META[savedQuick]) {
      setQuickPersona(savedQuick);
      setSelectedRoleInput(savedQuick);
    }
    if (savedActive && PERSONA_META[savedActive]) {
      setActivePersona(savedActive);
      const acct = loaded.accounts.find((a) => a.personaId === savedActive);
      setSection(acct?.role === "Main Treasurer" ? "oversight" : "groups");
    }
    const params = new URLSearchParams(location.search);
    const paramGroup = params.get("group");
    const paramEvent = params.get("event");
    if (paramGroup && loaded.groups.some((g) => g.id === paramGroup)) {
      setGroupId(paramGroup);
    } else if (loaded.groups[0]) {
      setGroupId(loaded.groups[0].id);
    }
    if (paramEvent && loaded.events.some((e) => e.id === paramEvent)) {
      setEventId(paramEvent);
    } else if (loaded.events[0]) {
      setEventId(loaded.events[0].id);
    }
  }, []);

  useEffect(() => {
    if (sandboxRestored) saveSandboxState(sandbox);
  }, [sandbox, sandboxRestored]);

  useEffect(() => {
    const el = shellRef.current as (HTMLElement & { inert: boolean }) | null;
    if (el) el.inert = howOpen || notifOpen;
  }, [howOpen, notifOpen]);

  const currentAccount = useMemo(() => {
    if (!activePersona) return null;
    return (
      sandbox.accounts.find((a) => a.personaId === activePersona) ||
      sandbox.accounts[0]
    );
  }, [sandbox.accounts, activePersona]);

  const isMainTreasurer = currentAccount?.role === "Main Treasurer";
  const isStaff =
    currentAccount?.role === "Main Treasurer" ||
    currentAccount?.role === "Sub-Treasurer";

  const activeGroup = useMemo(
    () => sandbox.groups.find((g) => g.id === groupId),
    [sandbox.groups, groupId],
  );

  const canViewActiveGroup = Boolean(
    currentAccount &&
      activeGroup &&
      canViewGroup(sandbox, currentAccount, activeGroup),
  );
  const canManageActiveGroup = Boolean(
    currentAccount && activeGroup && canManageGroup(currentAccount, activeGroup),
  );

  const activeGroupEvents = useMemo(
    () =>
      canViewActiveGroup
        ? sandbox.events.filter((e) => e.groupId === groupId)
        : [],
    [canViewActiveGroup, sandbox.events, groupId],
  );

  const activeEvent = useMemo(
    () =>
      canViewActiveGroup
        ? sandbox.events.find(
            (e) => e.id === eventId && e.groupId === groupId,
          )
        : undefined,
    [canViewActiveGroup, sandbox.events, eventId, groupId],
  );

  const activeEventClaims = useMemo(
    () =>
      activeEvent
        ? sandbox.claims.filter((c) => c.eventId === activeEvent.id)
        : [],
    [activeEvent, sandbox.claims],
  );

  const activeEventRanking = useMemo(
    () => (activeEvent ? rankEventClaims(activeEvent, activeEventClaims) : []),
    [activeEvent, activeEventClaims],
  );

  const reviewPreview = useMemo(() => {
    if (!currentAccount || !reviewClaimId) return null;
    return buildReviewPreview(sandbox, currentAccount, reviewClaimId);
  }, [sandbox, currentAccount, reviewClaimId]);

  useEffect(() => {
    if (activeEvent) {
      setBudgetRupeesInput((activeEvent.budgetPaise / 100).toFixed(2));
    }
  }, [activeEvent?.id, activeEvent?.budgetPaise]);

  useEffect(() => {
    setReceiptPreviewUrl("");
    const rec = reviewPreview?.claim.receipt;
    if (!rec) return;
    if (
      !["image/png", "image/jpeg", "application/pdf"].includes(rec.type || "")
    )
      return;
    const url = URL.createObjectURL(receiptBlob(rec));
    setReceiptPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [reviewPreview?.claim.id, reviewPreview?.claim.receipt?.key]);

  const navigateSection = useCallback(
    (next: SectionId, nextGroup?: string, nextEvent?: string) => {
      if (nextGroup !== undefined) setGroupId(nextGroup);
      if (nextEvent !== undefined) setEventId(nextEvent);
      setSection(next);
    },
    [],
  );

  function enterWorkspace(persona: PersonaId, startMode?: "preloaded" | "scratch") {
    if (startMode) {
      const fresh = createInitialSandboxState(startMode);
      setSandbox(fresh);
      setGroupId(fresh.groups[0]?.id || "");
      setEventId(fresh.events[0]?.id || "");
      setReviewClaimId("");
    }
    sessionStorage.setItem(SESSION_PERSONA_KEY, persona);
    sessionStorage.setItem(QUICK_PERSONA_KEY, persona);
    setQuickPersona(persona);
    setActivePersona(persona);
    setSelectedRoleInput(persona);
    setAuthError("");
    seenNotifSigRef.current = "";
    const targetAcct = (
      startMode ? createInitialSandboxState(startMode) : sandbox
    ).accounts.find((a) => a.personaId === persona);
    setSection(targetAcct?.role === "Main Treasurer" ? "oversight" : "groups");
    setStatusMessage(
      `Active persona: ${PERSONA_META[persona].label} (${targetAcct?.displayName || persona}).`,
    );
  }

  function handleSignOut() {
    if (activePersona) {
      sessionStorage.setItem(QUICK_PERSONA_KEY, activePersona);
      setQuickPersona(activePersona);
      setSelectedRoleInput(activePersona);
    }
    sessionStorage.removeItem(SESSION_PERSONA_KEY);
    seenNotifSigRef.current = "";
    setActivePersona(null);
    setNotifOpen(false);
    setReviewClaimId("");
    setStatusMessage("");
  }

  function handleSigninSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const rawUser = String(f.get("username") || "")
      .trim()
      .toLowerCase();
    const rawPass = String(f.get("password") || "");
    const mapped: PersonaId | null =
      rawUser === "treasurer" || rawUser === "main-treasurer"
        ? "treasurer"
        : rawUser === "sub-treasurer" || rawUser === "reviewer"
          ? "sub-treasurer"
          : rawUser === "member"
            ? "member"
            : null;
    if (!mapped) {
      setAuthError(
        "Use one of: treasurer, sub-treasurer, or member.",
      );
      return;
    }
    if (!rawPass && quickPersona === mapped) {
      enterWorkspace(mapped);
      return;
    }
    if (rawPass !== PUBLIC_JUDGE_PASSWORD) {
      setAuthError(
        "Incorrect judge password. Enter CodeQuest#2026 (or leave blank to resume your previous signed-out persona).",
      );
      return;
    }
    enterWorkspace(mapped);
  }

  function switchPersona(persona: PersonaId) {
    sessionStorage.setItem(SESSION_PERSONA_KEY, persona);
    sessionStorage.setItem(QUICK_PERSONA_KEY, persona);
    setActivePersona(persona);
    setQuickPersona(persona);
    setSelectedRoleInput(persona);
    seenNotifSigRef.current = "";
    setReviewClaimId("");
    const targetAcct = sandbox.accounts.find((a) => a.personaId === persona);
    if (section === "oversight" && targetAcct?.role !== "Main Treasurer") {
      setSection("groups");
    } else if (
      section === "submit" &&
      targetAcct?.role !== "Member"
    ) {
      setSection("ledger");
    } else if (
      section === "review" &&
      (!activeGroup || !targetAcct || !canManageGroup(targetAcct, activeGroup))
    ) {
      setSection("groups");
    }
    setStatusMessage(
      `Switched to ${targetAcct?.role || PERSONA_META[persona].label} (${targetAcct?.displayName || persona}).`,
    );
  }

  function resetScenario(mode: "preloaded" | "scratch") {
    const fresh = createInitialSandboxState(mode);
    setSandbox(fresh);
    setGroupId(fresh.groups[0]?.id || "");
    setEventId(fresh.events[0]?.id || "");
    setReviewClaimId("");
    seenNotifSigRef.current = "";
    setSection(isMainTreasurer ? "oversight" : "groups");
    setStatusMessage(
      mode === "scratch"
        ? "Reset to clean from-scratch club (0 groups, 0 events, 0 claims)."
        : "Loaded pre-seeded judge scenario (Technical Events & Cultural Events).",
    );
  }

  async function copyDemoLink() {
    const url = new URL(location.href);
    if (groupId) url.searchParams.set("group", groupId);
    if (eventId) url.searchParams.set("event", eventId);
    await navigator.clipboard.writeText(url.toString());
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2200);
  }

  async function copyJudgePassword() {
    try {
      await navigator.clipboard.writeText(PUBLIC_JUDGE_PASSWORD);
      setPasswordCopy("copied");
    } catch {
      setPasswordCopy("error");
    }
  }

  // --- Sandbox Domain Mutations ---

  function commitSandbox(updater: (prev: SandboxState) => SandboxState, feedback: string) {
    setSandbox((prev) => updater(prev));
    setStatusMessage(feedback);
  }

  function approveOrRejectRole(
    sub: string,
    role: SandboxRole,
    noteReason: string,
  ) {
    if (!currentAccount || currentAccount.role !== "Main Treasurer") return;
    commitSandbox((prev) => {
      const target = prev.accounts.find((a) => a.sub === sub);
      if (!target) return prev;
      const nowIso = new Date().toISOString();
      const notice: SandboxState["notices"][number] = {
        id: `not-${crypto.randomUUID()}`,
        targetSub: sub,
        type: "ROLE_UPDATED",
        title: `Role updated to ${role}`,
        detail: `${noteReason || "Updated via Club Oversight"} · By ${currentAccount.email}`,
        timestamp: nowIso,
      };
      const auditEntry: SandboxAudit = {
        id: `aud-${crypto.randomUUID()}`,
        scope: "club",
        action: `Role set to ${role}`,
        reason: noteReason || `Updated ${target.email} role`,
        actor: currentAccount.email,
        actorRole: currentAccount.role,
        affected: target.email,
        timestamp: nowIso,
      };
      return {
        ...prev,
        accounts: prev.accounts.map((a) =>
          a.sub === sub
            ? { ...a, role, roleRequest: undefined, roleReason: undefined }
            : a,
        ),
        notices: [notice, ...prev.notices],
        audit: [auditEntry, ...prev.audit],
      };
    }, `Updated ${role} role assignment.`);
  }

  function decideJoinRequest(
    gId: string,
    memberSub: string,
    decision: "Approved" | "Rejected",
    reasonText: string,
  ) {
    if (!currentAccount) return;
    const grp = sandbox.groups.find((g) => g.id === gId);
    if (!grp || !canManageGroup(currentAccount, grp)) return;
    if (grp.archived) {
      setStatusMessage("Archived group is read-only.");
      return;
    }
    commitSandbox((prev) => {
      const targetReq = prev.memberships.find(
        (m) => m.groupId === gId && m.sub === memberSub,
      );
      if (!targetReq || targetReq.status !== "Pending") return prev;
      const nowIso = new Date().toISOString();
      const cleanReason =
        reasonText.trim() ||
        (decision === "Approved"
          ? `Approved for ${grp.name}`
          : `Declined for ${grp.name}`);
      let nextMemberships = prev.memberships.map((m) =>
        m.groupId === gId && m.sub === memberSub
          ? {
              ...m,
              status: decision,
              reason: cleanReason,
              decidedBy: currentAccount.email,
              timestamp: nowIso,
            }
          : m,
      );
      if (decision === "Approved" && targetReq.sourceGroupId) {
        nextMemberships = nextMemberships.filter(
          (m) => !(m.groupId === targetReq.sourceGroupId && m.sub === memberSub),
        );
      }
      const notice: SandboxState["notices"][number] = {
        id: `not-${crypto.randomUUID()}`,
        targetSub: memberSub,
        type: decision === "Approved" ? "JOIN_APPROVED" : "JOIN_REJECTED",
        title:
          decision === "Approved"
            ? `Access approved: ${grp.name}`
            : `Request declined: ${grp.name}`,
        detail: cleanReason,
        groupId: gId,
        timestamp: nowIso,
      };
      const auditEntry: SandboxAudit = {
        id: `aud-${crypto.randomUUID()}`,
        scope: "group",
        groupId: gId,
        action:
          decision === "Approved" ? "Membership approved" : "Membership rejected",
        reason: cleanReason,
        actor: currentAccount.email,
        actorRole: currentAccount.role,
        affected: targetReq.email,
        timestamp: nowIso,
      };
      return {
        ...prev,
        memberships: nextMemberships,
        notices: [notice, ...prev.notices],
        audit: [auditEntry, ...prev.audit],
      };
    }, `Membership ${decision.toLowerCase()} for ${grp.name}.`);
  }

  function decideClaimAction(
    targetClaimId: string,
    op: "approve" | "clarify" | "reject" | "reply",
    rawReason: string,
    acknowledgeDuplicate = false,
    replyReceipt?: SandboxReceipt,
  ) {
    if (!currentAccount) return;
    const claim = sandbox.claims.find((c) => c.id === targetClaimId);
    if (!claim) throw new Error("Claim not found.");
    const grp = sandbox.groups.find((g) => g.id === claim.groupId);
    const evt = sandbox.events.find((e) => e.id === claim.eventId);
    if (!grp || !evt) throw new Error("Group or event missing.");
    if (grp.archived) throw new Error("Archived group is read-only.");

    const cleanReason = rawReason.trim();
    if (!cleanReason) {
      throw new Error("Enter a decision reason or explanation.");
    }

    if (op === "reply") {
      if (
        claim.submitterSub !== currentAccount.sub ||
        claim.status !== "Clarification requested"
      ) {
        throw new Error("Only the submitting member can reply to a clarification.");
      }
      const nowIso = new Date().toISOString();
      commitSandbox((prev) => {
        const nextClaims = prev.claims.map((c) =>
          c.id === claim.id
            ? {
                ...c,
                status: "Pending" as const,
                reason: cleanReason,
                receipt: replyReceipt || c.receipt,
                updatedAt: nowIso,
              }
            : c,
        );
        const auditEntry: SandboxAudit = {
          id: `aud-${crypto.randomUUID()}`,
          scope: "event",
          groupId: grp.id,
          eventId: evt.id,
          claimId: claim.id,
          action: replyReceipt
            ? "Clarification resubmitted with receipt"
            : "Clarification answered",
          reason: cleanReason,
          actor: currentAccount.email,
          actorRole: currentAccount.role,
          timestamp: nowIso,
        };
        return {
          ...prev,
          claims: nextClaims,
          audit: [auditEntry, ...prev.audit],
        };
      }, "Clarification reply submitted; claim is back in Pending review.");
      return;
    }

    if (!canManageGroup(currentAccount, grp)) {
      throw new Error("Assigned treasurer permission required for this group.");
    }
    if (claim.status !== "Pending") {
      throw new Error("Claim is no longer pending.");
    }

    const nowIso = new Date().toISOString();
    if (op === "approve") {
      const preview = buildReviewPreview(sandbox, currentAccount, claim.id);
      if (!preview) throw new Error("Unable to load budget preview.");
      if (preview.matches.length > 0 && !acknowledgeDuplicate) {
        throw new Error(
          "Exact file match detected. Open Review Desk to inspect and acknowledge the duplicate warning before approving.",
        );
      }
      if (evt.remainingPaise < claim.amountPaise) {
        throw new Error(
          `Insufficient remaining budget (${money(evt.remainingPaise)} available) for this ${money(claim.amountPaise)} claim.`,
        );
      }
      if (!preview.eligible) {
        throw new Error(
          preview.blockingClaim
            ? `Review higher-ranked claim "${preview.blockingClaim.title}" first.`
            : "Claim is not eligible for approval against remaining funds.",
        );
      }
      commitSandbox((prev) => {
        const currentEvt = prev.events.find((e) => e.id === evt.id);
        const currentClaim = prev.claims.find((c) => c.id === claim.id);
        if (
          !currentEvt ||
          !currentClaim ||
          currentClaim.status !== "Pending" ||
          currentEvt.remainingPaise < currentClaim.amountPaise
        ) {
          return prev;
        }
        const matchedIds = preview.matches.map((m) => m.claimId);
        return {
          ...prev,
          events: prev.events.map((e) =>
            e.id === evt.id
              ? {
                  ...e,
                  remainingPaise: e.remainingPaise - claim.amountPaise,
                  version: e.version + 1,
                }
              : e,
          ),
          claims: prev.claims.map((c) =>
            c.id === claim.id
              ? {
                  ...c,
                  status: "Approved" as const,
                  reason: cleanReason,
                  updatedAt: nowIso,
                }
              : c,
          ),
          audit: [
            {
              id: `aud-${crypto.randomUUID()}`,
              scope: "event",
              groupId: grp.id,
              eventId: evt.id,
              claimId: claim.id,
              action: "Approved",
              reason: cleanReason,
              actor: currentAccount.email,
              actorRole: currentAccount.role,
              timestamp: nowIso,
              acknowledgedDuplicate: matchedIds.length > 0,
              matchedClaimIds: matchedIds.length ? matchedIds : undefined,
            },
            ...prev.audit,
          ],
        };
      }, `Approved ${claim.title} (${money(claim.amountPaise)} deducted atomically).`);
      return;
    }

    const nextStatus =
      op === "reject" ? ("Rejected" as const) : ("Clarification requested" as const);
    commitSandbox((prev) => ({
      ...prev,
      claims: prev.claims.map((c) =>
        c.id === claim.id
          ? { ...c, status: nextStatus, reason: cleanReason, updatedAt: nowIso }
          : c,
      ),
      audit: [
        {
          id: `aud-${crypto.randomUUID()}`,
          scope: "event",
          groupId: grp.id,
          eventId: evt.id,
          claimId: claim.id,
          action: nextStatus,
          reason: cleanReason,
          actor: currentAccount.email,
          actorRole: currentAccount.role,
          timestamp: nowIso,
        },
        ...prev.audit,
      ],
    }), `Claim updated: ${nextStatus}.`);
  }

  // --- Computed Aggregates & Club Oversight ---

  const clubSummary = useMemo(() => {
    return sandbox.groups.map((g) => {
      const evts = sandbox.events.filter((e) => e.groupId === g.id);
      const allocated = evts.reduce((s, e) => s + e.budgetPaise, 0);
      const available = evts.reduce((s, e) => s + e.remainingPaise, 0);
      const pending = sandbox.claims
        .filter(
          (c) =>
            c.groupId === g.id &&
            (c.status === "Pending" || c.status === "Clarification requested"),
        )
        .reduce((s, c) => s + c.amountPaise, 0);
      const leadAcct = sandbox.accounts.find((a) => a.sub === g.leadSub);
      return {
        group: g,
        events: evts,
        allocated,
        available,
        approved: allocated - available,
        pending,
        shortfall: Math.max(0, pending - available),
        leadLabel: leadAcct
          ? `${leadAcct.displayName} (${leadAcct.role})`
          : "Unassigned",
      };
    });
  }, [sandbox.groups, sandbox.events, sandbox.claims, sandbox.accounts]);

  const atRiskGroups = useMemo(
    () =>
      clubSummary
        .filter((x) => !x.group.archived && x.shortfall > 0)
        .sort((a, b) => b.shortfall - a.shortfall),
    [clubSummary],
  );

  const pendingRoleApps = useMemo(
    () => sandbox.accounts.filter((a) => Boolean(a.roleRequest)),
    [sandbox.accounts],
  );

  const pendingJoinsForUser = useMemo(() => {
    if (!currentAccount) return [];
    return sandbox.memberships.filter((m) => {
      if (m.status !== "Pending") return false;
      const g = sandbox.groups.find((x) => x.id === m.groupId);
      return Boolean(g && canManageGroup(currentAccount, g));
    });
  }, [currentAccount, sandbox.memberships, sandbox.groups]);

  const unresolvedForUser = useMemo(() => {
    if (!currentAccount) return [];
    return sandbox.claims
      .filter((c) => {
        if (c.status !== "Pending" && c.status !== "Clarification requested")
          return false;
        const g = sandbox.groups.find((x) => x.id === c.groupId);
        return Boolean(g && canManageGroup(currentAccount, g));
      })
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }, [currentAccount, sandbox.claims, sandbox.groups]);

  const memberClarifications = useMemo(() => {
    if (!currentAccount) return [];
    return sandbox.claims.filter(
      (c) =>
        c.submitterSub === currentAccount.sub &&
        c.status === "Clarification requested",
    );
  }, [currentAccount, sandbox.claims]);

  const personalNotices = useMemo(() => {
    if (!currentAccount) return [];
    return sandbox.notices.filter((n) => n.targetSub === currentAccount.sub);
  }, [currentAccount, sandbox.notices]);

  // --- Notifications Popup Items ---
  const notifications: ActionNotificationItem[] = useMemo(() => {
    if (!currentAccount) return [];
    const items: ActionNotificationItem[] = [];

    if (isMainTreasurer && atRiskGroups[0]) {
      const top = atRiskGroups[0];
      const riskClaim = unresolvedForUser.find(
        (c) => c.groupId === top.group.id,
      );
      items.push({
        id: `risk-${top.group.id}-${top.pending}-${top.available}`,
        severity: "urgent",
        badge: "Budget overspend risk",
        title: `${top.group.name}: pending claims exceed available budget`,
        detail: `${money(top.pending)} pending vs ${money(top.available)} available (${money(top.shortfall)} potential shortfall).`,
        metaChips: [
          `Shortfall ${money(top.shortfall)}`,
          `${top.events.length} event(s)`,
        ],
        actions: [
          ...(riskClaim
            ? [
                {
                  label: "Open Review Desk",
                  onClick: () => {
                    setNotifOpen(false);
                    setReviewClaimId(riskClaim.id);
                    navigateSection(
                      "review",
                      riskClaim.groupId,
                      riskClaim.eventId,
                    );
                  },
                },
              ]
            : []),
          {
            label: "View group",
            variant: riskClaim ? ("secondary" as const) : ("primary" as const),
            onClick: () => {
              setNotifOpen(false);
              navigateSection("group", top.group.id, top.events[0]?.id || "");
            },
          },
        ],
      });
    }

    if (isMainTreasurer) {
      for (const acc of pendingRoleApps) {
        items.push({
          id: `role-${acc.sub}`,
          severity: "action",
          badge: "Sub-Treasurer application",
          title: `${acc.displayName} (${acc.email}) requested Sub-Treasurer role`,
          detail: `${acc.department} · ${acc.roleReason || "Requested group management access."}`,
          metaChips: ["Role promotion"],
          noteLabel: "Note for applicant (required to decline)",
          notePlaceholder: "Explain the decision to the applicant",
          actions: [
            {
              label: "Approve as Sub-Treasurer",
              confirm: true,
              onClick: (noteVal) =>
                approveOrRejectRole(
                  acc.sub,
                  "Sub-Treasurer",
                  noteVal || "Approved via Notifications popup",
                ),
            },
            {
              label: "Decline",
              variant: "danger",
              confirm: true,
              requireNote: true,
              onClick: (noteVal) =>
                approveOrRejectRole(
                  acc.sub,
                  "Member",
                  noteVal || "Kept as Member",
                ),
            },
          ],
        });
      }
    }

    for (const req of pendingJoinsForUser) {
      const grp = sandbox.groups.find((g) => g.id === req.groupId);
      if (!grp || grp.archived) continue;
      items.push({
        id: `join-${req.groupId}-${req.sub}`,
        severity: "action",
        badge: req.sourceGroupId ? "Transfer request" : "Group join request",
        title: `${req.displayName} (${req.email}) requested ${req.sourceGroupId ? "transfer to" : "to join"} ${grp.name}`,
        detail: `Submitted ${ageLabel(req.timestamp)}. Approve to unlock group events and expense claims.`,
        timestamp: req.timestamp,
        metaChips: [grp.name],
        noteLabel: "Note for member (required to decline)",
        notePlaceholder: "Explain the decision to the member",
        actions: [
          {
            label: req.sourceGroupId ? "Approve transfer" : "Approve join",
            confirm: true,
            onClick: (noteVal) =>
              decideJoinRequest(grp.id, req.sub, "Approved", noteVal || ""),
          },
          {
            label: "Decline request",
            variant: "danger",
            confirm: true,
            requireNote: true,
            onClick: (noteVal) =>
              decideJoinRequest(grp.id, req.sub, "Rejected", noteVal || ""),
          },
          {
            label: "Open group",
            variant: "secondary",
            onClick: () => {
              setNotifOpen(false);
              navigateSection("group", grp.id, "");
            },
          },
        ],
      });
    }

    for (const c of unresolvedForUser) {
      const grp = sandbox.groups.find((g) => g.id === c.groupId);
      const evt = sandbox.events.find((e) => e.id === c.eventId);
      if (!grp || !evt) continue;
      const preview = buildReviewPreview(sandbox, currentAccount, c.id);
      const hasDup = (preview?.matches.length ?? 0) > 0;
      items.push({
        id: `claim-${c.id}-${c.status}-${evt.version}`,
        severity: hasDup || (preview && c.amountPaise > evt.remainingPaise) ? "urgent" : "action",
        badge:
          c.status === "Clarification requested"
            ? "Awaiting member reply"
            : hasDup
              ? "Pending · Duplicate match"
              : "Pending claim review",
        title: `${c.title} · ${grp.name}`,
        detail: `${evt.name} · Requested ${money(c.amountPaise)} · ${money(evt.remainingPaise)} remaining.${hasDup ? " Exact SHA-256 file match flagged — inspect in Review Desk." : ""}`,
        timestamp: c.createdAt,
        metaChips: [money(c.amountPaise), ageLabel(c.createdAt)],
        guidance: c.status !== "Pending" || grp.archived ? undefined
          : c.amountPaise > evt.remainingPaise
            ? "Approval is blocked because this claim exceeds the available budget."
            : hasDup
              ? "Open the Review Desk to inspect the exact receipt match before approving."
              : !preview?.eligible
                ? "Open the Review Desk to see which claim has funding priority."
                : undefined,
        noteLabel: "Decision reason (required to clarify or reject)",
        notePlaceholder:
          c.status === "Pending"
            ? "Verified invoice / specify clarification or rejection reason"
            : undefined,
        actions: [
          ...(c.status === "Pending" &&
          !grp.archived &&
          Boolean(preview?.eligible) &&
          !hasDup
            ? [
                {
                  label: "Approve funding",
                  confirm: true,
                  onClick: (noteVal?: string) =>
                    decideClaimAction(
                      c.id,
                      "approve",
                      noteVal || "Approved via Notifications center",
                      false,
                    ),
                },
              ]
            : []),
          ...(c.status === "Pending" && !grp.archived
            ? [
                {
                  label: "Request clarification",
                  variant: "secondary" as const,
                  confirm: true,
                  requireNote: true,
                  onClick: (noteVal?: string) =>
                    decideClaimAction(c.id, "clarify", noteVal || ""),
                },
                {
                  label: "Reject claim",
                  variant: "danger" as const,
                  confirm: true,
                  requireNote: true,
                  onClick: (noteVal?: string) =>
                    decideClaimAction(c.id, "reject", noteVal || ""),
                },
              ]
            : []),
          {
            label: "Open Review Desk",
            variant:
              c.status === "Pending" && preview?.eligible && !hasDup
                ? ("secondary" as const)
                : ("primary" as const),
            onClick: () => {
              setNotifOpen(false);
              setReviewClaimId(c.id);
              navigateSection("review", grp.id, evt.id);
            },
          },
        ],
      });
    }

    for (const mc of memberClarifications) {
      const grp = sandbox.groups.find((g) => g.id === mc.groupId);
      const evt = sandbox.events.find((e) => e.id === mc.eventId);
      items.push({
        id: `member-clarify-${mc.id}-${mc.updatedAt}`,
        severity: "urgent",
        badge: "Clarification requested",
        title: `Action needed: ${mc.title}`,
        detail: `${grp?.name || "Group"} · ${evt?.name || "Event"}${mc.reason ? ` — Reviewer note: "${mc.reason}"` : ""}`,
        metaChips: [money(mc.amountPaise)],
        noteLabel: "Your quick clarification reply",
        notePlaceholder: "Explain invoice details or attach replacement inside Ledger",
        actions: [
          {
            label: "Send reply",
            requireNote: true,
            onClick: (noteVal) =>
              decideClaimAction(mc.id, "reply", noteVal || ""),
          },
          {
            label: "Attach corrected receipt",
            variant: "secondary",
            onClick: () => {
              setNotifOpen(false);
              navigateSection("ledger", mc.groupId, mc.eventId);
            },
          },
        ],
      });
    }

    for (const n of personalNotices) {
      items.push({
        id: `notice-${n.id}`,
        severity:
          n.type === "JOIN_REJECTED" || n.type === "GROUP_DELETED" || n.type === "MEMBER_REMOVED"
            ? "urgent"
            : n.type === "JOIN_APPROVED" || n.type === "ROLE_UPDATED"
              ? "success"
              : "info",
        badge: n.type.replaceAll("_", " "),
        title: n.title,
        detail: n.detail,
        timestamp: n.timestamp,
        actions: [
          ...(n.groupId && sandbox.groups.some((g) => g.id === n.groupId)
            ? [
                {
                  label: "Open group",
                  onClick: () => {
                    setNotifOpen(false);
                    navigateSection("group", n.groupId!, "");
                  },
                },
              ]
            : []),
          {
            label: "Acknowledge & dismiss",
            variant: "secondary" as const,
            onClick: () =>
              commitSandbox(
                (prev) => ({
                  ...prev,
                  notices: prev.notices.filter((x) => x.id !== n.id),
                }),
                "Notice dismissed.",
              ),
          },
        ],
      });
    }

    return items;
  }, [
    currentAccount,
    isMainTreasurer,
    atRiskGroups,
    unresolvedForUser,
    pendingRoleApps,
    pendingJoinsForUser,
    memberClarifications,
    personalNotices,
    sandbox,
    navigateSection,
  ]);

  const notifSig = notifications.map((n) => n.id).join("|");
  useEffect(() => {
    if (!currentAccount || !notifSig || section === "review") return;
    if (seenNotifSigRef.current === notifSig) return;
    seenNotifSigRef.current = notifSig;
    setNotifOpen(true);
  }, [currentAccount, notifSig, section]);

  // Guided Judge Checklist tracking real milestones inside the sandbox
  const judgeChecklist = useMemo(() => {
    const hasGroup = sandbox.groups.length > 0;
    const hasApprovedMember = sandbox.memberships.some(
      (m) => m.status === "Approved",
    );
    const hasEvent = sandbox.events.length > 0;
    const hasDuplicateCheck = sandbox.claims.some(
      (c) =>
        c.receipt?.sha256 &&
        sandbox.claims.some(
          (other) =>
            other.id !== c.id &&
            other.groupId === c.groupId &&
            other.receipt?.sha256 === c.receipt?.sha256,
        ),
    );
    const hasApprovedClaim = sandbox.claims.some((c) => c.status === "Approved");
    const hasClarificationOrBudgetHistory = sandbox.audit.some(
      (a) =>
        a.action === "Clarification answered" ||
        a.action === "Clarification resubmitted with receipt" ||
        a.action === "Role set to Sub-Treasurer" ||
        a.action === "Membership approved",
    );
    return [
      { label: "Create club group & assign lead", done: hasGroup },
      { label: "Approve member join request", done: hasApprovedMember },
      { label: "Allocate event budget", done: hasEvent },
      { label: "Trigger SHA-256 exact-match warning", done: hasDuplicateCheck },
      { label: "Approve claim atomically (paise)", done: hasApprovedClaim },
      {
        label: "Complete clarification or role promo",
        done: hasClarificationOrBudgetHistory,
      },
    ];
  }, [sandbox]);

  // Visible Claims on Event Ledger
  const visibleLedgerClaims = useMemo(() => {
    if (!activeEvent || !currentAccount) return [];
    if (canManageActiveGroup) return activeEventClaims;
    return activeEventClaims.filter(
      (c) => c.submitterSub === currentAccount.sub,
    );
  }, [activeEvent, activeEventClaims, currentAccount, canManageActiveGroup]);

  return (
    <>
      <main
        className="live workspace"
        ref={shellRef}
        aria-hidden={howOpen || notifOpen}
      >
        <div className="treasury-atmosphere" aria-hidden="true">
          <span />
          <span />
        </div>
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
              <a href="/community/">Community workspace (Live AWS)</a>
            ) : (
              <>
                CodeQuest <em>/</em> AWS GLITCH
              </>
            )}
            <GitHubRepoLink compact />
          </span>
        </header>

        {!currentAccount ? (
          <div className="accessLayout">
            <section className="cover">
              <small>INTERACTIVE JUDGE SANDBOX · END-TO-END DEMO</small>
              <h1>
                Club Treasury <br />
                Judge Workspace
              </h1>
              <p>
                Practice every Community &amp; Event feature from scratch across
                all 3 personas—Main Treasurer, Sub-Treasurer, and Member—with
                zero setup.
              </p>
              <div className="cover-badges">
                <span>3 Live Personas</span>
                <span>WebCrypto SHA-256 Dedup</span>
                <span>Atomic Paise Lock</span>
              </div>
              <div
                className="treasury-scene"
                aria-hidden="true"
                onPointerMove={(e) => {
                  if (
                    e.pointerType !== "mouse" ||
                    matchMedia("(prefers-reduced-motion: reduce)").matches
                  )
                    return;
                  const box = e.currentTarget.getBoundingClientRect();
                  e.currentTarget.style.setProperty(
                    "--pitch",
                    `${(0.5 - (e.clientY - box.top) / box.height) * 18}deg`,
                  );
                  e.currentTarget.style.setProperty(
                    "--yaw",
                    `${((e.clientX - box.left) / box.width - 0.5) * 24}deg`,
                  );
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
                      <div className="treasury-receipt-icon">
                        <ReceiptText size={24} />
                      </div>
                      <strong>3-Persona Sandbox</strong>
                      <div className="treasury-bars">
                        <i />
                        <i />
                        <i />
                        <i />
                        <i />
                      </div>
                    </div>
                    <div className="treasury-stamp">
                      <CheckCheck size={22} />
                    </div>
                  </div>
                </div>
              </div>
            </section>

            <form
              className="accessForm"
              method="post"
              onSubmit={handleSigninSubmit}
            >
              <ShieldCheck size={27} aria-hidden="true" />
              <h2>Open Interactive Club Demo</h2>
              <p>
                Choose a persona and enter public judge password{" "}
                <code>CodeQuest#2026</code>—or start immediately with the
                pre-loaded or from-scratch scenario. Once inside, you can switch
                between all 3 roles in one click.
              </p>

              <div className="role-pills">
                {(["treasurer", "sub-treasurer", "member"] as PersonaId[]).map(
                  (id) => (
                    <button
                      key={id}
                      type="button"
                      className={
                        selectedRoleInput === id ? "is-active" : undefined
                      }
                      onClick={() => {
                        setSelectedRoleInput(id);
                        setAuthError("");
                      }}
                    >
                      {PERSONA_META[id].label}
                    </button>
                  ),
                )}
              </div>

              <p className="guide-hint">
                <b>{PERSONA_META[selectedRoleInput].label}:</b>{" "}
                {PERSONA_META[selectedRoleInput].summary}
              </p>

              <label htmlFor="demo-username">
                Demo persona username
                <input
                  id="demo-username"
                  name="username"
                  value={selectedRoleInput}
                  autoComplete="username"
                  required
                  onChange={(e) => {
                    const v = e.target.value.trim().toLowerCase();
                    if (
                      v === "treasurer" ||
                      v === "sub-treasurer" ||
                      v === "member"
                    ) {
                      setSelectedRoleInput(v);
                    }
                    setAuthError("");
                  }}
                />
              </label>

              <div className="judge-password-card">
                <label htmlFor="demo-password">Public judge password</label>
                <div className="judge-password-copy">
                  <code>{PUBLIC_JUDGE_PASSWORD}</code>
                  <button type="button" onClick={() => void copyJudgePassword()}
                    aria-label={passwordCopy === "copied" ? "Judge password copied" : "Copy judge password"}>
                    {passwordCopy === "copied" ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
                    {passwordCopy === "copied" ? "Copied" : "Copy"}
                  </button>
                </div>
                <span className={passwordCopy === "error" ? "judge-password-error" : "sr-only"} role="status">
                  {passwordCopy === "copied" ? "Password copied to clipboard." :
                    passwordCopy === "error" ? "Copy failed. Select and copy the password above." : ""}
                </span>
              </div>
              <div className="passwordBox">
                <input
                  id="demo-password"
                  name="password"
                  autoComplete="current-password"
                  type={showPassword ? "text" : "password"}
                  placeholder={
                    quickPersona === selectedRoleInput
                      ? "Leave blank to resume automatically or enter CodeQuest#2026"
                      : "Enter CodeQuest#2026"
                  }
                  required={quickPersona !== selectedRoleInput}
                  onChange={() => setAuthError("")}
                />
                <button
                  type="button"
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  onClick={() => setShowPassword(!showPassword)}
                >
                  {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>

              {authError && (
                <p id="signin-message" role="alert">
                  {authError}
                </p>
              )}

              {quickPersona && (
                <button
                  type="button"
                  className="enter"
                  onClick={() => enterWorkspace(quickPersona)}
                >
                  Sign in automatically as {PERSONA_META[quickPersona].label}
                  <ArrowRight size={18} />
                </button>
              )}

              <button
                type="submit"
                className={quickPersona ? "secondary-btn" : "enter"}
              >
                Open {PERSONA_META[selectedRoleInput].label} demo
                <ArrowRight size={18} />
              </button>

              <div className="tools" style={{ marginTop: 4 }}>
                <button
                  type="button"
                  className="ghost-btn"
                  onClick={() => enterWorkspace(selectedRoleInput, "scratch")}
                >
                  Start fresh from scratch (0 groups)
                </button>
                <button
                  type="button"
                  className="ghost-btn"
                  onClick={() => enterWorkspace(selectedRoleInput, "preloaded")}
                >
                  Load pre-seeded scenario
                </button>
              </div>
            </form>
          </div>
        ) : (
          <>
            {/* 1-Click Live Persona Switcher & Demo Mode Controls */}
            <div className="demo-ribbon" aria-label="Judge demo switcher">
              <div className="persona-tabs">
                <small style={{ marginRight: 6 }}>
                  <Sparkles
                    size={13}
                    style={{ display: "inline", verticalAlign: -2, marginRight: 4 }}
                  />
                  SWITCH PERSONA:
                </small>
                {(["treasurer", "sub-treasurer", "member"] as PersonaId[]).map(
                  (pid) => {
                    const acct = sandbox.accounts.find(
                      (a) => a.personaId === pid,
                    );
                    return (
                      <button
                        key={pid}
                        type="button"
                        className={activePersona === pid ? "is-active" : undefined}
                        onClick={() => switchPersona(pid)}
                      >
                        {acct?.role || PERSONA_META[pid].label} ·{" "}
                        {acct?.displayName || pid}
                      </button>
                    );
                  },
                )}
              </div>
              <div className="workspace-action-group">
                <button
                  type="button"
                  className="ghost-btn"
                  onClick={() => resetScenario("scratch")}
                >
                  <RotateCcw size={14} /> Start from scratch
                </button>
                <button
                  type="button"
                  className="ghost-btn"
                  onClick={() => resetScenario("preloaded")}
                >
                  Load sample scenario
                </button>
              </div>
            </div>

            {/* Structured Workspace Command Bar */}
            <section className="workspace-bar">
              <div className="workspace-bar-left">
                <div className="workspace-role-row">
                  <span className="role-chip">{currentAccount.role}</span>
                  <small>
                    {currentAccount.displayName} ·{" "}
                    {sandbox.mode === "scratch"
                      ? "FROM-SCRATCH SANDBOX"
                      : "JUDGE SCENARIO"}
                  </small>
                </div>
                <h1>
                  {activeGroup ? activeGroup.name : "Club Treasury Demo"}
                </h1>
                <p className="workspace-bar-sub">
                  {PERSONA_META[activePersona!].summary}
                </p>
              </div>

              <div className="workspace-bar-right">
                {sandbox.groups.some((g) =>
                  canViewGroup(sandbox, currentAccount, g),
                ) && (
                  <label className="workspace-switcher">
                    Active group
                    <select
                      value={groupId}
                      onChange={(e) => {
                        const nextG = e.target.value;
                        const firstEvt = sandbox.events.find(
                          (ev) => ev.groupId === nextG,
                        );
                        setGroupId(nextG);
                        setEventId(firstEvt?.id || "");
                        setReviewClaimId("");
                        if (nextG) navigateSection("group", nextG, firstEvt?.id || "");
                      }}
                    >
                      <option value="">Select group…</option>
                      {sandbox.groups
                        .filter((g) => canViewGroup(sandbox, currentAccount, g))
                        .map((g) => (
                          <option key={g.id} value={g.id}>
                            {g.name}
                            {g.archived ? " (Archived)" : ""}
                          </option>
                        ))}
                    </select>
                  </label>
                )}

                <div className="workspace-action-group">
                  <button
                    type="button"
                    className={
                      "notif-trigger " +
                      (notifications.length > 0 ? "has-updates" : "")
                    }
                    onClick={() => setNotifOpen(true)}
                  >
                    <Bell size={15} />
                    Notifications &amp; actions
                    <span className="notif-count">{notifications.length}</span>
                  </button>
                  <button
                    type="button"
                    className="ghost-btn"
                    onClick={() => void copyDemoLink()}
                  >
                    {copiedLink ? <Check size={15} /> : <Copy size={15} />}
                    {copiedLink ? "Copied!" : "Copy link"}
                  </button>
                  <button
                    type="button"
                    className="ghost-btn"
                    onClick={handleSignOut}
                  >
                    Sign out
                  </button>
                </div>
              </div>
            </section>

            {statusMessage && (
              <p role="status" className="status-banner">
                {statusMessage}
              </p>
            )}

            {/* Guided Walkthrough Progress */}
            <details>
              <summary>
                Judge Walkthrough Checklist (
                {judgeChecklist.filter((s) => s.done).length}/
                {judgeChecklist.length} completed)
              </summary>
              <div className="judge-checklist">
                {judgeChecklist.map((step, i) => (
                  <div
                    key={step.label}
                    className={`judge-step ${step.done ? "is-done" : ""}`}
                  >
                    <span className="judge-step-dot">
                      {step.done ? "✓" : i + 1}
                    </span>
                    <span>{step.label}</span>
                  </div>
                ))}
              </div>
            </details>

            {/* Primary Navigation Bar */}
            <nav className="page-nav" aria-label="Workspace sections">
              {isMainTreasurer && (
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
                Club groups ({sandbox.groups.length})
              </button>
              <button
                type="button"
                className={section === "profile" ? "is-active" : undefined}
                onClick={() => navigateSection("profile")}
              >
                My profile{currentAccount.roleRequest ? " · Pending role" : ""}
              </button>
              {activeGroup && canViewActiveGroup && (
                <button
                  type="button"
                  className={section === "group" ? "is-active" : undefined}
                  onClick={() => navigateSection("group")}
                >
                  {activeGroup.name} · Events ({activeGroupEvents.length})
                </button>
              )}
              {activeGroup && canViewActiveGroup && activeEvent && (
                <button
                  type="button"
                  className={section === "ledger" ? "is-active" : undefined}
                  onClick={() => navigateSection("ledger")}
                >
                  {activeEvent.name} · Ledger
                </button>
              )}
              {activeGroup &&
                canViewActiveGroup &&
                activeEvent &&
                !activeGroup.archived &&
                currentAccount.role === "Member" && (
                  <button
                    type="button"
                    className={section === "submit" ? "is-active" : undefined}
                    onClick={() => navigateSection("submit")}
                  >
                    Submit claim
                  </button>
                )}
              {activeGroup && canManageActiveGroup && activeEvent && (
                <button
                  type="button"
                  className={section === "review" ? "is-active" : undefined}
                  onClick={() => navigateSection("review")}
                >
                  Review Desk
                  {reviewPreview ? ` · ${reviewPreview.claim.title}` : ""}
                </button>
              )}
              <button
                type="button"
                className={section === "history" ? "is-active" : undefined}
                onClick={() => navigateSection("history")}
              >
                Decision history ({sandbox.audit.length})
              </button>
            </nav>

            {/* SECTION 1: MAIN TREASURER CLUB OVERSIGHT */}
            {isMainTreasurer && section === "oversight" && (
              <section className="section-page" key="oversight">
                <div className="section-page-head">
                  <h2>Club-wide Treasurer Oversight</h2>
                  <button
                    type="button"
                    className="ghost-btn"
                    onClick={() => navigateSection("groups")}
                  >
                    Browse all groups
                  </button>
                </div>

                {atRiskGroups[0] ? (
                  <div className="next-action-card is-risk">
                    <div>
                      <small>NEXT ACTION · OVERSPEND RISK FORECAST</small>
                      <h3>
                        {atRiskGroups[0].group.name}: pending claims exceed
                        available budget
                      </h3>
                      <p>
                        {money(atRiskGroups[0].pending)} pending against{" "}
                        {money(atRiskGroups[0].available)} available (
                        {money(atRiskGroups[0].shortfall)} potential shortfall).
                      </p>
                    </div>
                    <div className="tools">
                      {(() => {
                        const c = unresolvedForUser.find(
                          (u) => u.groupId === atRiskGroups[0].group.id,
                        );
                        return c ? (
                          <button
                            type="button"
                            onClick={() => {
                              setReviewClaimId(c.id);
                              navigateSection("review", c.groupId, c.eventId);
                            }}
                          >
                            Review at-risk claim
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() =>
                              navigateSection(
                                "group",
                                atRiskGroups[0].group.id,
                                "",
                              )
                            }
                          >
                            Inspect group
                          </button>
                        );
                      })()}
                    </div>
                  </div>
                ) : unresolvedForUser[0] ? (
                  <div className="next-action-card">
                    <div>
                      <small>NEXT ACTION · OLDEST UNRESOLVED CLAIM</small>
                      <h3>
                        Review {unresolvedForUser[0].title} (
                        {ageLabel(unresolvedForUser[0].createdAt)})
                      </h3>
                      <p>
                        Waiting in{" "}
                        {sandbox.groups.find(
                          (g) => g.id === unresolvedForUser[0].groupId,
                        )?.name || "Group"}{" "}
                        · {money(unresolvedForUser[0].amountPaise)}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setReviewClaimId(unresolvedForUser[0].id);
                        navigateSection(
                          "review",
                          unresolvedForUser[0].groupId,
                          unresolvedForUser[0].eventId,
                        );
                      }}
                    >
                      Open Review Desk
                    </button>
                  </div>
                ) : null}

                <div className="controls-grid">
                  <article>
                    <h3>Action queue (Roles &amp; Joins)</h3>
                    {pendingRoleApps.length === 0 &&
                      pendingJoinsForUser.length === 0 && (
                        <p>
                          No pending role or membership requests across the
                          club.
                        </p>
                      )}
                    {pendingRoleApps.map((acct) => (
                      <div key={acct.sub} style={{ marginBottom: 14 }}>
                        <p>
                          <b>{acct.displayName}</b> ({acct.email}) · Applied for{" "}
                          <b>Sub-Treasurer</b>
                        </p>
                        {acct.roleReason && (
                          <p className="guide-hint">{acct.roleReason}</p>
                        )}
                        <div className="tools">
                          <button
                            type="button"
                            onClick={() =>
                              approveOrRejectRole(
                                acct.sub,
                                "Sub-Treasurer",
                                "Approved via Club Oversight",
                              )
                            }
                          >
                            Approve as Sub-Treasurer
                          </button>
                          <button
                            type="button"
                            className="danger-btn"
                            onClick={() =>
                              approveOrRejectRole(
                                acct.sub,
                                "Member",
                                "Kept as Member",
                              )
                            }
                          >
                            Decline
                          </button>
                        </div>
                      </div>
                    ))}
                    {pendingJoinsForUser.map((req) => {
                      const g = sandbox.groups.find((x) => x.id === req.groupId);
                      return (
                        <div
                          key={`${req.groupId}-${req.sub}`}
                          style={{ marginBottom: 14 }}
                        >
                          <p>
                            <b>{req.displayName}</b> ({req.email}) ·{" "}
                            {req.sourceGroupId ? "Transfer to " : "Join "}
                            <b>{g?.name}</b> ({ageLabel(req.timestamp)})
                          </p>
                          <div className="tools">
                            <button
                              type="button"
                              onClick={() =>
                                decideJoinRequest(
                                  req.groupId,
                                  req.sub,
                                  "Approved",
                                  `Approved for ${g?.name}`,
                                )
                              }
                            >
                              Approve join
                            </button>
                            <button
                              type="button"
                              className="danger-btn"
                              onClick={() =>
                                decideJoinRequest(
                                  req.groupId,
                                  req.sub,
                                  "Rejected",
                                  `Declined for ${g?.name}`,
                                )
                              }
                            >
                              Reject
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </article>

                  <article>
                    <h3>Oldest unresolved claims</h3>
                    {unresolvedForUser.length === 0 ? (
                      <p>All event claims are resolved.</p>
                    ) : (
                      <div className="claim-list">
                        {unresolvedForUser.map((c) => {
                          const g = sandbox.groups.find(
                            (x) => x.id === c.groupId,
                          );
                          return (
                            <div className="entry" key={c.id}>
                              <div>
                                <b>{c.title}</b>
                                <p>
                                  {g?.name} · {c.status} ·{" "}
                                  {ageLabel(c.createdAt)} ·{" "}
                                  {money(c.amountPaise)}
                                </p>
                              </div>
                              <button
                                type="button"
                                className="ghost-btn"
                                onClick={() => {
                                  setReviewClaimId(c.id);
                                  navigateSection("review", c.groupId, c.eventId);
                                }}
                              >
                                Review
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </article>
                </div>

                <h3>Group budget comparison</h3>
                {!clubSummary.length ? (
                  <p className="guide-hint">
                    No groups exist yet. Open <b>Club groups</b> to create your
                    first club group.
                  </p>
                ) : (
                  <div className="workspace-cards">
                    {clubSummary.map((item) => (
                      <article key={item.group.id}>
                        <h3>
                          {item.group.name}
                          {item.group.archived ? " (Archived)" : ""}
                        </h3>
                        <p>
                          Lead: <b>{item.leadLabel}</b>
                        </p>
                        <dl className="desk-stats">
                          <div>
                            <dt>Allocated</dt>
                            <dd>{money(item.allocated)}</dd>
                          </div>
                          <div>
                            <dt>Approved</dt>
                            <dd>{money(item.approved)}</dd>
                          </div>
                          <div>
                            <dt>Pending</dt>
                            <dd>{money(item.pending)}</dd>
                          </div>
                          <div>
                            <dt>Available</dt>
                            <dd>{money(item.available)}</dd>
                          </div>
                        </dl>
                        {item.shortfall > 0 && (
                          <p className="desk-warning">
                            Forecast: pending claims exceed remaining by{" "}
                            {money(item.shortfall)}.
                          </p>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            navigateSection(
                              "group",
                              item.group.id,
                              item.events[0]?.id || "",
                            )
                          }
                        >
                          Open group ledger
                        </button>
                      </article>
                    ))}
                  </div>
                )}

                <details>
                  <summary>Role management &amp; Sub-Treasurer grants</summary>
                  <div className="controls-grid" style={{ marginTop: 12 }}>
                    {sandbox.accounts
                      .filter((a) => a.sub !== currentAccount.sub)
                      .map((a) => (
                        <form
                          key={a.sub}
                          onSubmit={(e) => {
                            e.preventDefault();
                            const f = new FormData(e.currentTarget);
                            approveOrRejectRole(
                              a.sub,
                              String(f.get("role")) as SandboxRole,
                              "Updated via Role directory",
                            );
                          }}
                        >
                          <p>
                            <b>{a.displayName}</b> ({a.email}) · Current:{" "}
                            <span className="approved">{a.role}</span>
                          </p>
                          <label>
                            Assigned role
                            <select
                              name="role"
                              defaultValue={a.roleRequest || a.role}
                            >
                              <option value="Member">Member</option>
                              <option value="Sub-Treasurer">Sub-Treasurer</option>
                              <option value="Main Treasurer">
                                Main Treasurer
                              </option>
                            </select>
                          </label>
                          <button type="submit">Save role</button>
                        </form>
                      ))}
                  </div>
                </details>
              </section>
            )}

            {/* SECTION 2: CLUB GROUPS DIRECTORY */}
            {section === "groups" && (
              <section className="section-page" key="groups">
                {currentAccount.role === "Member" && (
                  <div className="next-action-card">
                    <div>
                      <small>MEMBER NEXT ACTION</small>
                      {memberClarifications[0] ? (
                        <>
                          <h3>Reply to clarification</h3>
                          <p>
                            <b>{memberClarifications[0].title}</b> requires your
                            reply
                            {memberClarifications[0].reason
                              ? `: "${memberClarifications[0].reason}"`
                              : "."}
                          </p>
                        </>
                      ) : (() => {
                          const approvedGrp = sandbox.groups.find(
                            (g) =>
                              !g.archived &&
                              canViewGroup(sandbox, currentAccount, g),
                          );
                          const targetEvt = approvedGrp
                            ? sandbox.events.find(
                                (e) => e.groupId === approvedGrp.id,
                              )
                            : undefined;
                          if (approvedGrp && targetEvt) {
                            return (
                              <>
                                <h3>Submit expense</h3>
                                <p>
                                  Ready in <b>{approvedGrp.name}</b> ·{" "}
                                  {targetEvt.name} (
                                  {money(targetEvt.remainingPaise)} remaining).
                                </p>
                              </>
                            );
                          }
                          return (
                            <>
                              <h3>Request group access</h3>
                              <p>
                                Choose an active group below to request
                                membership before submitting expenses.
                              </p>
                            </>
                          );
                        })()}
                    </div>
                    {memberClarifications[0] ? (
                      <button
                        type="button"
                        onClick={() =>
                          navigateSection(
                            "ledger",
                            memberClarifications[0].groupId,
                            memberClarifications[0].eventId,
                          )
                        }
                      >
                        Reply to clarification
                      </button>
                    ) : (() => {
                        const approvedGrp = sandbox.groups.find(
                          (g) =>
                            !g.archived &&
                            canViewGroup(sandbox, currentAccount, g),
                        );
                        const targetEvt = approvedGrp
                          ? sandbox.events.find(
                              (e) => e.groupId === approvedGrp.id,
                            )
                          : undefined;
                        return approvedGrp && targetEvt ? (
                          <button
                            type="button"
                            onClick={() =>
                              navigateSection(
                                "submit",
                                approvedGrp.id,
                                targetEvt.id,
                              )
                            }
                          >
                            Submit expense
                          </button>
                        ) : null;
                      })()}
                  </div>
                )}

                {currentAccount.role === "Sub-Treasurer" && (
                  <div className="next-action-card">
                    <div>
                      <small>SUB-TREASURER NEXT ACTION</small>
                      {unresolvedForUser[0] ? (
                        <>
                          <h3>Review next claim</h3>
                          <p>
                            <b>{unresolvedForUser[0].title}</b> (
                            {money(unresolvedForUser[0].amountPaise)}) waiting{" "}
                            {ageLabel(unresolvedForUser[0].createdAt)}.
                          </p>
                        </>
                      ) : pendingJoinsForUser[0] ? (
                        <>
                          <h3>Handle join request</h3>
                          <p>
                            <b>{pendingJoinsForUser[0].email}</b> requested
                            group access.
                          </p>
                        </>
                      ) : (
                        <>
                          <h3>Assigned groups up to date</h3>
                          <p>
                            All assigned group claims and membership requests
                            are handled.
                          </p>
                        </>
                      )}
                    </div>
                    {unresolvedForUser[0] ? (
                      <button
                        type="button"
                        onClick={() => {
                          setReviewClaimId(unresolvedForUser[0].id);
                          navigateSection(
                            "review",
                            unresolvedForUser[0].groupId,
                            unresolvedForUser[0].eventId,
                          );
                        }}
                      >
                        Open Review Desk
                      </button>
                    ) : pendingJoinsForUser[0] ? (
                      <button
                        type="button"
                        onClick={() =>
                          navigateSection(
                            "group",
                            pendingJoinsForUser[0].groupId,
                            "",
                          )
                        }
                      >
                        Review join request
                      </button>
                    ) : null}
                  </div>
                )}

                <div className="section-page-head">
                  <h2>
                    <Users
                      size={20}
                      style={{
                        display: "inline",
                        marginRight: 8,
                        verticalAlign: -3,
                        color: "#34d399",
                      }}
                    />
                    Club groups directory
                  </h2>
                </div>

                {isStaff && (
                  <details open={!sandbox.groups.length}>
                    <summary>Create a new club group</summary>
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        const f = new FormData(e.currentTarget);
                        const name = String(f.get("name") || "").trim();
                        const desc = String(f.get("description") || "").trim();
                        if (!name || !desc) return;
                        const newId = `grp-${crypto.randomUUID().slice(0, 8)}`;
                        const lead = isMainTreasurer
                          ? String(f.get("leadSub") || currentAccount.sub)
                          : currentAccount.sub;
                        const nowIso = new Date().toISOString();
                        const managers = Array.from(
                          new Set([currentAccount.sub, lead]),
                        );
                        commitSandbox(
                          (prev) => ({
                            ...prev,
                            groups: [
                              ...prev.groups,
                              {
                                id: newId,
                                name,
                                description: desc,
                                createdAt: nowIso,
                                leadSub: lead,
                                managers,
                                archived: false,
                              },
                            ],
                            audit: [
                              {
                                id: `aud-${crypto.randomUUID()}`,
                                scope: "group",
                                groupId: newId,
                                action: "Group created",
                                reason: `Created group "${name}"`,
                                actor: currentAccount.email,
                                actorRole: currentAccount.role,
                                timestamp: nowIso,
                              },
                              ...prev.audit,
                            ],
                          }),
                          `Created group "${name}".`,
                        );
                        (e.currentTarget as HTMLFormElement).reset();
                        navigateSection("group", newId, "");
                      }}
                    >
                      <label>
                        Group name
                        <input
                          name="name"
                          required
                          maxLength={100}
                          placeholder="e.g., Robotics & AI Club"
                        />
                      </label>
                      <label>
                        Description
                        <input
                          name="description"
                          required
                          maxLength={500}
                          placeholder="Autonomous rovers, workshops, and national competitions"
                        />
                      </label>
                      {isMainTreasurer && (
                        <label>
                          Assign Lead Sub-Treasurer
                          <select name="leadSub" defaultValue="acc-sub-treasurer">
                            {sandbox.accounts
                              .filter(
                                (a) =>
                                  a.role === "Sub-Treasurer" ||
                                  a.role === "Main Treasurer",
                              )
                              .map((a) => (
                                <option key={a.sub} value={a.sub}>
                                  {a.displayName} ({a.role})
                                </option>
                              ))}
                          </select>
                        </label>
                      )}
                      <button type="submit">Create group</button>
                    </form>
                  </details>
                )}

                {!sandbox.groups.length ? (
                  <article>
                    <h3>No club groups created yet</h3>
                    <p>
                      {isStaff
                        ? "Create the club’s first group above to get started."
                        : "Switch to Main Treasurer or Sub-Treasurer above to create the first group, then return as Member to request access."}
                    </p>
                  </article>
                ) : (
                  <div className="workspace-cards">
                    {sandbox.groups.map((g) => {
                      const allowed = canViewGroup(sandbox, currentAccount, g);
                      const req = sandbox.memberships.find(
                        (m) =>
                          m.groupId === g.id && m.sub === currentAccount.sub,
                      );
                      const lead = sandbox.accounts.find(
                        (a) => a.sub === g.leadSub,
                      );
                      const evCount = sandbox.events.filter(
                        (e) => e.groupId === g.id,
                      ).length;
                      return (
                        <article key={g.id}>
                          <div>
                            <div className="claim-card-meta">
                              <span>{evCount} event(s)</span>
                              {g.archived && (
                                <span className="pending">Archived</span>
                              )}
                            </div>
                            <h3>{g.name}</h3>
                            <p>{g.description}</p>
                            <p style={{ marginTop: 8 }}>
                              Lead:{" "}
                              <b>
                                {lead
                                  ? `${lead.displayName} (${lead.role})`
                                  : "Main Treasurer"}
                              </b>
                            </p>
                          </div>

                          {allowed ? (
                            <button
                              type="button"
                              onClick={() => {
                                const firstEvt = sandbox.events.find(
                                  (e) => e.groupId === g.id,
                                );
                                navigateSection(
                                  "group",
                                  g.id,
                                  firstEvt?.id || "",
                                );
                              }}
                            >
                              Open group workspace
                            </button>
                          ) : req?.status === "Pending" ? (
                            <p className="guide-hint" style={{ margin: 0 }}>
                              <span className="pending">Pending approval</span>{" "}
                              — Waiting for {g.name} lead or Main Treasurer.
                            </p>
                          ) : (
                            <form
                              style={{ margin: 0, padding: 0, border: 0, background: "transparent", boxShadow: "none" }}
                              onSubmit={(e) => {
                                e.preventDefault();
                                const f = new FormData(e.currentTarget);
                                const src = String(f.get("source") || "");
                                const nowIso = new Date().toISOString();
                                commitSandbox((prev) => {
                                  const existing = prev.memberships.find(
                                    (m) =>
                                      m.groupId === g.id &&
                                      m.sub === currentAccount.sub,
                                  );
                                  const filtered = existing
                                    ? prev.memberships.filter(
                                        (m) =>
                                          !(
                                            m.groupId === g.id &&
                                            m.sub === currentAccount.sub
                                          ),
                                      )
                                    : prev.memberships;
                                  return {
                                    ...prev,
                                    memberships: [
                                      ...filtered,
                                      {
                                        groupId: g.id,
                                        sub: currentAccount.sub,
                                        email: currentAccount.email,
                                        displayName: currentAccount.displayName,
                                        status: "Pending",
                                        sourceGroupId: src || undefined,
                                        timestamp: nowIso,
                                      },
                                    ],
                                    audit: [
                                      {
                                        id: `aud-${crypto.randomUUID()}`,
                                        scope: "group",
                                        groupId: g.id,
                                        action: src
                                          ? "Transfer requested"
                                          : "Join requested",
                                        reason: `Requested access to ${g.name}`,
                                        actor: currentAccount.email,
                                        actorRole: currentAccount.role,
                                        timestamp: nowIso,
                                      },
                                      ...prev.audit,
                                    ],
                                  };
                                }, `Join request submitted for ${g.name}.`);
                              }}
                            >
                              {req?.status === "Rejected" && (
                                <p className="desk-warning">
                                  Declined: {req.reason || "Request rejected."}
                                </p>
                              )}
                              <label>
                                Access option
                                <select name="source">
                                  <option value="">
                                    Join as additional group
                                  </option>
                                  {sandbox.groups
                                    .filter(
                                      (other) =>
                                        other.id !== g.id &&
                                        canViewGroup(
                                          sandbox,
                                          currentAccount,
                                          other,
                                        ) &&
                                        !canManageGroup(currentAccount, other),
                                    )
                                    .map((other) => (
                                      <option key={other.id} value={other.id}>
                                        Transfer from {other.name}
                                      </option>
                                    ))}
                                </select>
                              </label>
                              <button type="submit" disabled={g.archived}>
                                Request access
                              </button>
                            </form>
                          )}
                        </article>
                      );
                    })}
                  </div>
                )}
              </section>
            )}

            {/* SECTION 3: MY PROFILE & ROLE PROMOTION */}
            {section === "profile" && (
              <section className="section-page" key="profile">
                <h2>My profile &amp; role application</h2>
                <p className="guide-hint">
                  Signed in as <b>{currentAccount.email}</b> · Active role:{" "}
                  <span className="approved">{currentAccount.role}</span>
                </p>
                <div className="controls-grid">
                  <article>
                    <h3>Profile details</h3>
                    <form
                      key={currentAccount.sub + currentAccount.displayName}
                      style={{
                        border: 0,
                        padding: 0,
                        margin: 0,
                        background: "transparent",
                        boxShadow: "none",
                      }}
                      onSubmit={(e) => {
                        e.preventDefault();
                        const f = new FormData(e.currentTarget);
                        const dn = String(f.get("displayName") || "").trim();
                        const dept = String(f.get("department") || "").trim();
                        const bio = String(f.get("bio") || "").trim();
                        if (!dn) return;
                        commitSandbox(
                          (prev) => ({
                            ...prev,
                            accounts: prev.accounts.map((a) =>
                              a.sub === currentAccount.sub
                                ? {
                                    ...a,
                                    displayName: dn,
                                    department: dept,
                                    bio,
                                  }
                                : a,
                            ),
                          }),
                          "Profile details saved.",
                        );
                      }}
                    >
                      <label>
                        Display name
                        <input
                          name="displayName"
                          required
                          defaultValue={currentAccount.displayName}
                        />
                      </label>
                      <label>
                        Department / club committee
                        <input
                          name="department"
                          defaultValue={currentAccount.department}
                        />
                      </label>
                      <label>
                        Responsibilities / bio
                        <input name="bio" defaultValue={currentAccount.bio} />
                      </label>
                      <button type="submit">Save profile</button>
                    </form>
                  </article>

                  <article>
                    <h3>Sub-Treasurer promotion</h3>
                    {currentAccount.role === "Main Treasurer" ? (
                      <p>
                        You are the <b>Main Treasurer</b> with full club-wide
                        oversight and role approval authority.
                      </p>
                    ) : currentAccount.role === "Sub-Treasurer" ? (
                      <p>
                        <span className="approved">Approved Sub-Treasurer</span>{" "}
                        — You can lead assigned groups, approve member joins,
                        create events, and review claims.
                      </p>
                    ) : currentAccount.roleRequest ? (
                      <p className="guide-hint">
                        <span className="pending">Pending approval</span> —{" "}
                        {currentAccount.roleReason}
                      </p>
                    ) : (
                      <form
                        style={{
                          border: 0,
                          padding: 0,
                          margin: 0,
                          background: "transparent",
                          boxShadow: "none",
                        }}
                        onSubmit={(e) => {
                          e.preventDefault();
                          const f = new FormData(e.currentTarget);
                          const reason = String(f.get("reason") || "").trim();
                          if (!reason) return;
                          const nowIso = new Date().toISOString();
                          commitSandbox(
                            (prev) => ({
                              ...prev,
                              accounts: prev.accounts.map((a) =>
                                a.sub === currentAccount.sub
                                  ? {
                                      ...a,
                                      roleRequest: "Sub-Treasurer",
                                      roleReason: reason,
                                    }
                                  : a,
                              ),
                              audit: [
                                {
                                  id: `aud-${crypto.randomUUID()}`,
                                  scope: "club",
                                  action: "Sub-Treasurer requested",
                                  reason,
                                  actor: currentAccount.email,
                                  actorRole: currentAccount.role,
                                  timestamp: nowIso,
                                },
                                ...prev.audit,
                              ],
                            }),
                            "Sub-Treasurer application sent to Main Treasurer Action Queue & Notifications!",
                          );
                        }}
                      >
                        <p>
                          Apply for Sub-Treasurer access. Switch to{" "}
                          <b>Main Treasurer</b> above to approve or decline it
                          live from the Notifications popup!
                        </p>
                        <label>
                          Reason for Sub-Treasurer access
                          <input
                            name="reason"
                            required
                            placeholder="e.g., Elected co-treasurer for Spring TechFest"
                          />
                        </label>
                        <button type="submit">Apply for Sub-Treasurer</button>
                      </form>
                    )}
                  </article>
                </div>
              </section>
            )}

            {/* SECTION 4: GROUP EVENTS & MANAGEMENT */}
            {section === "group" && activeGroup && canViewActiveGroup && (
              <section className="section-page" key={`grp-${activeGroup.id}`}>
                <div className="section-page-head">
                  <h2>
                    {activeGroup.name}
                    {activeGroup.archived ? " (Archived · Read-only)" : ""}
                  </h2>
                  <button
                    type="button"
                    className="ghost-btn"
                    onClick={() => navigateSection("groups")}
                  >
                    Back to groups
                  </button>
                </div>
                <p>{activeGroup.description}</p>

                {activeGroup.archived && (
                  <div className="archive-banner">
                    <b>Archived group (read-only mode):</b> New joins, events,
                    and edits are stopped. Past ledgers, receipts, Closeout CSV,
                    and audit logs remain readable.
                  </div>
                )}

                {canManageActiveGroup && (
                  <div className="controls-grid">
                    {!activeGroup.archived && (
                      <details open={!activeGroupEvents.length}>
                        <summary>Create event &amp; allocate budget</summary>
                        <form
                          style={{
                            border: 0,
                            padding: "12px 0 0",
                            margin: 0,
                            background: "transparent",
                            boxShadow: "none",
                          }}
                          onSubmit={(e) => {
                            e.preventDefault();
                            const f = new FormData(e.currentTarget);
                            const name = String(f.get("name") || "").trim();
                            const amt = Math.round(
                              Number(f.get("budget") || 0) * 100,
                            );
                            if (!name || amt <= 0) return;
                            const newEvtId = `evt-${crypto.randomUUID().slice(0, 8)}`;
                            const nowIso = new Date().toISOString();
                            commitSandbox(
                              (prev) => ({
                                ...prev,
                                events: [
                                  ...prev.events,
                                  {
                                    id: newEvtId,
                                    groupId: activeGroup.id,
                                    name,
                                    budgetPaise: amt,
                                    remainingPaise: amt,
                                    version: 1,
                                    createdAt: nowIso,
                                  },
                                ],
                                audit: [
                                  {
                                    id: `aud-${crypto.randomUUID()}`,
                                    scope: "event",
                                    groupId: activeGroup.id,
                                    eventId: newEvtId,
                                    action: "Event created",
                                    reason: `Allocated ${money(amt)} for "${name}"`,
                                    actor: currentAccount.email,
                                    actorRole: currentAccount.role,
                                    timestamp: nowIso,
                                  },
                                  ...prev.audit,
                                ],
                              }),
                              `Created event "${name}" with ${money(amt)}.`,
                            );
                            (e.currentTarget as HTMLFormElement).reset();
                            navigateSection("ledger", activeGroup.id, newEvtId);
                          }}
                        >
                          <label>
                            Event name
                            <input
                              name="name"
                              required
                              placeholder="e.g., Robotics Arena Finals"
                            />
                          </label>
                          <label>
                            Allocated budget (₹)
                            <input
                              name="budget"
                              type="number"
                              min="1"
                              step="0.01"
                              required
                              placeholder="3000"
                            />
                          </label>
                          <button type="submit">Create event</button>
                        </form>
                      </details>
                    )}

                    <details open={pendingJoinsForUser.some((r) => r.groupId === activeGroup.id)}>
                      <summary>
                        Membership requests &amp; roster (
                        {
                          sandbox.memberships.filter(
                            (m) =>
                              m.groupId === activeGroup.id &&
                              m.status === "Pending",
                          ).length
                        }{" "}
                        pending)
                      </summary>
                      <div style={{ marginTop: 10 }}>
                        {sandbox.memberships
                          .filter(
                            (m) =>
                              m.groupId === activeGroup.id &&
                              m.status === "Pending",
                          )
                          .map((r) => (
                            <div
                              className="entry"
                              key={`${r.groupId}-${r.sub}`}
                            >
                              <div>
                                <b>{r.displayName}</b>
                                <p>{r.email}</p>
                              </div>
                              <div className="claim-actions">
                                <button
                                  type="button"
                                  disabled={activeGroup.archived}
                                  onClick={() =>
                                    decideJoinRequest(
                                      activeGroup.id,
                                      r.sub,
                                      "Approved",
                                      `Approved for ${activeGroup.name}`,
                                    )
                                  }
                                >
                                  Approve
                                </button>
                                <button
                                  type="button"
                                  className="danger-btn"
                                  disabled={activeGroup.archived}
                                  onClick={() =>
                                    decideJoinRequest(
                                      activeGroup.id,
                                      r.sub,
                                      "Rejected",
                                      `Declined for ${activeGroup.name}`,
                                    )
                                  }
                                >
                                  Reject
                                </button>
                              </div>
                            </div>
                          ))}
                        {sandbox.memberships.filter(
                          (m) =>
                            m.groupId === activeGroup.id &&
                            m.status === "Approved",
                        ).length === 0 ? (
                          <p>No approved members yet.</p>
                        ) : (
                          sandbox.memberships
                            .filter(
                              (m) =>
                                m.groupId === activeGroup.id &&
                                m.status === "Approved",
                            )
                            .map((m) => (
                              <div
                                className="tools"
                                style={{ marginTop: 8 }}
                                key={m.sub}
                              >
                                <span>
                                  <b>{m.displayName}</b> ({m.email})
                                </span>
                                <button
                                  type="button"
                                  className="danger-btn"
                                  disabled={activeGroup.archived}
                                  onClick={() => {
                                    const nowIso = new Date().toISOString();
                                    commitSandbox(
                                      (prev) => ({
                                        ...prev,
                                        memberships: prev.memberships.filter(
                                          (x) =>
                                            !(
                                              x.groupId === activeGroup.id &&
                                              x.sub === m.sub
                                            ),
                                        ),
                                        notices: [
                                          {
                                            id: `not-${crypto.randomUUID()}`,
                                            targetSub: m.sub,
                                            type: "MEMBER_REMOVED",
                                            title: `Removed from ${activeGroup.name}`,
                                            detail: `Access updated by ${currentAccount.email}.`,
                                            timestamp: nowIso,
                                          },
                                          ...prev.notices,
                                        ],
                                      }),
                                      `Removed ${m.displayName} from ${activeGroup.name}.`,
                                    );
                                  }}
                                >
                                  Remove access
                                </button>
                              </div>
                            ))
                        )}
                      </div>
                    </details>

                    <details className="danger-zone">
                      <summary>
                        Archive group (default) or delete empty group
                      </summary>
                      <div style={{ marginTop: 10 }}>
                        <p className="guide-hint">
                          Archiving stops new claims and joins while preserving
                          all budgets, receipts, CSV exports, and history in
                          read-only mode.
                        </p>
                        <div className="claim-actions">
                          {!activeGroup.archived ? (
                            <button
                              type="button"
                              className="secondary-btn"
                              onClick={() => {
                                const nowIso = new Date().toISOString();
                                commitSandbox(
                                  (prev) => ({
                                    ...prev,
                                    groups: prev.groups.map((g) =>
                                      g.id === activeGroup.id
                                        ? {
                                            ...g,
                                            archived: true,
                                            archiveReason:
                                              "Archived by treasurer",
                                          }
                                        : g,
                                    ),
                                    audit: [
                                      {
                                        id: `aud-${crypto.randomUUID()}`,
                                        scope: "group",
                                        groupId: activeGroup.id,
                                        action: "Group archived",
                                        reason: "Moved to read-only archive",
                                        actor: currentAccount.email,
                                        actorRole: currentAccount.role,
                                        timestamp: nowIso,
                                      },
                                      ...prev.audit,
                                    ],
                                  }),
                                  `Archived ${activeGroup.name}.`,
                                );
                              }}
                            >
                              Archive group
                            </button>
                          ) : (
                            isMainTreasurer && (
                              <button
                                type="button"
                                onClick={() =>
                                  commitSandbox(
                                    (prev) => ({
                                      ...prev,
                                      groups: prev.groups.map((g) =>
                                        g.id === activeGroup.id
                                          ? {
                                              ...g,
                                              archived: false,
                                              archiveReason: undefined,
                                            }
                                          : g,
                                      ),
                                    }),
                                    `Reopened ${activeGroup.name}.`,
                                  )
                                }
                              >
                                Reopen group
                              </button>
                            )
                          )}
                          <button
                            type="button"
                            className="danger-btn"
                            disabled={
                              activeGroupEvents.length > 0 ||
                              sandbox.memberships.some(
                                (m) => m.groupId === activeGroup.id,
                              )
                            }
                            onClick={() => {
                              commitSandbox(
                                (prev) => ({
                                  ...prev,
                                  groups: prev.groups.filter(
                                    (g) => g.id !== activeGroup.id,
                                  ),
                                }),
                                `Permanently deleted empty group ${activeGroup.name}.`,
                              );
                              navigateSection("groups", "", "");
                            }}
                          >
                            Delete permanently (empty only)
                          </button>
                        </div>
                      </div>
                    </details>
                  </div>
                )}

                <h3>Group events</h3>
                {!activeGroupEvents.length ? (
                  <p className="guide-hint">
                    No events created in {activeGroup.name} yet.
                  </p>
                ) : (
                  <div className="workspace-cards">
                    {activeGroupEvents.map((ev) => {
                      const evPending = sandbox.claims
                        .filter(
                          (c) =>
                            c.eventId === ev.id &&
                            (c.status === "Pending" ||
                              c.status === "Clarification requested"),
                        )
                        .reduce((s, c) => s + c.amountPaise, 0);
                      return (
                        <article key={ev.id}>
                          <div>
                            <Wallet
                              size={18}
                              style={{ color: "#34d399", marginBottom: 6 }}
                            />
                            <h3>{ev.name}</h3>
                            <p>
                              <AnimatedMoney paise={ev.remainingPaise} />{" "}
                              remaining · <AnimatedMoney paise={evPending} />{" "}
                              pending
                            </p>
                            <BudgetProgressBar
                              allocatedPaise={ev.budgetPaise}
                              approvedPaise={ev.budgetPaise - ev.remainingPaise}
                              pendingPaise={evPending}
                              label={`${ev.name} budget`}
                            />
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              navigateSection("ledger", activeGroup.id, ev.id)
                            }
                          >
                            Open event ledger
                          </button>
                        </article>
                      );
                    })}
                  </div>
                )}
              </section>
            )}

            {/* SECTION 5: EVENT LEDGER, PRIORITIES, CLAIMS & CLOSEOUT CSV */}
            {section === "ledger" &&
              activeGroup &&
              canViewActiveGroup &&
              activeEvent && (
                <section className="section-page" key={`evt-${activeEvent.id}`}>
                  <div className="section-page-head">
                    <h2>
                      {activeEvent.name} · Budget &amp; Claims
                    </h2>
                    <div className="claim-actions">
                      {!activeGroup.archived &&
                        currentAccount.role === "Member" && (
                          <button
                            type="button"
                            onClick={() => navigateSection("submit")}
                          >
                            Submit a new claim
                          </button>
                        )}
                      {canManageActiveGroup && (
                        <button
                          type="button"
                          onClick={() => {
                            const csv = generateCloseoutCsv(
                              sandbox,
                              activeEvent,
                            );
                            downloadBlob(
                              new Blob(["\uFEFF", csv], {
                                type: "text/csv;charset=utf-8",
                              }),
                              `${activeEvent.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-closeout.csv`,
                            );
                            setStatusMessage(
                              "Exported official Closeout CSV (approved expenses only, bank details omitted, spreadsheet formulas neutralized).",
                            );
                          }}
                        >
                          Export Closeout CSV
                        </button>
                      )}
                      <button
                        type="button"
                        className="ghost-btn"
                        onClick={() => navigateSection("group")}
                      >
                        Back to group
                      </button>
                    </div>
                  </div>

                  {/* Enclosed Telemetry Panel */}
                  <div className="telemetry-panel">
                    <div className="metrics">
                      <article>
                        <small>Allocated budget</small>
                        <strong>
                          <AnimatedMoney paise={activeEvent.budgetPaise} />
                        </strong>
                      </article>
                      <article>
                        <small>Remaining available</small>
                        <strong>
                          <AnimatedMoney paise={activeEvent.remainingPaise} />
                        </strong>
                      </article>
                      <article>
                        <small>Approved / spent</small>
                        <strong>
                          <AnimatedMoney
                            paise={
                              activeEvent.budgetPaise -
                              activeEvent.remainingPaise
                            }
                          />
                        </strong>
                      </article>
                      <article>
                        <small>Pending committed</small>
                        <strong>
                          <AnimatedMoney
                            paise={activeEventClaims
                              .filter(
                                (c) =>
                                  c.status === "Pending" ||
                                  c.status === "Clarification requested",
                              )
                              .reduce((s, c) => s + c.amountPaise, 0)}
                          />
                        </strong>
                      </article>
                    </div>
                    <BudgetProgressBar
                      allocatedPaise={activeEvent.budgetPaise}
                      approvedPaise={
                        activeEvent.budgetPaise - activeEvent.remainingPaise
                      }
                      pendingPaise={activeEventClaims
                        .filter(
                          (c) =>
                            c.status === "Pending" ||
                            c.status === "Clarification requested",
                        )
                        .reduce((s, c) => s + c.amountPaise, 0)}
                      label={`${activeEvent.name} utilization`}
                    />
                  </div>

                  {canManageActiveGroup && (
                    <div className="controls-grid">
                      {!activeGroup.archived && (
                        <details>
                          <summary>Adjust event allocation</summary>
                          <form
                            style={{
                              border: 0,
                              padding: "12px 0 0",
                              margin: 0,
                              background: "transparent",
                              boxShadow: "none",
                            }}
                            onSubmit={(e) => {
                              e.preventDefault();
                              const f = new FormData(e.currentTarget);
                              const nextPaise = Math.round(
                                Number(budgetRupeesInput || 0) * 100,
                              );
                              const spent =
                                activeEvent.budgetPaise -
                                activeEvent.remainingPaise;
                              if (nextPaise < spent) {
                                setStatusMessage(
                                  `Budget cannot be reduced below ${money(spent)} already approved.`,
                                );
                                return;
                              }
                              const reason = String(
                                f.get("reason") || "",
                              ).trim();
                              const nowIso = new Date().toISOString();
                              commitSandbox(
                                (prev) => ({
                                  ...prev,
                                  events: prev.events.map((ev) =>
                                    ev.id === activeEvent.id
                                      ? {
                                          ...ev,
                                          budgetPaise: nextPaise,
                                          remainingPaise: nextPaise - spent,
                                          version: ev.version + 1,
                                        }
                                      : ev,
                                  ),
                                  audit: [
                                    {
                                      id: `aud-${crypto.randomUUID()}`,
                                      scope: "event",
                                      groupId: activeGroup.id,
                                      eventId: activeEvent.id,
                                      action: "Budget adjusted",
                                      reason: `${reason} (Revised allocation: ${money(nextPaise)})`,
                                      actor: currentAccount.email,
                                      actorRole: currentAccount.role,
                                      timestamp: nowIso,
                                    },
                                    ...prev.audit,
                                  ],
                                }),
                                `Revised ${activeEvent.name} budget to ${money(nextPaise)}.`,
                              );
                            }}
                          >
                            <label>
                              Revised budget (₹)
                              <input
                                type="number"
                                min="0"
                                step="0.01"
                                value={budgetRupeesInput}
                                onChange={(e) =>
                                  setBudgetRupeesInput(e.target.value)
                                }
                                required
                              />
                            </label>
                            <LiveAmountImpact
                              allocatedPaise={activeEvent.budgetPaise}
                              availablePaise={activeEvent.remainingPaise}
                              enteredRupees={Number(budgetRupeesInput)}
                              mode="budget"
                            />
                            <label>
                              Adjustment reason
                              <input name="reason" required maxLength={500} />
                            </label>
                            <button type="submit">Update budget</button>
                          </form>
                        </details>
                      )}

                      <details open={activeEventRanking.length > 0}>
                        <summary>
                          AI Funding Priorities ({activeEventRanking.length})
                        </summary>
                        {!activeEventRanking.length ? (
                          <p style={{ marginTop: 10 }}>
                            No pending claims to rank.
                          </p>
                        ) : (
                          <ol className="priority-list">
                            {activeEventRanking.map((r, idx) => (
                              <li className="priority-row" key={r.id}>
                                <div className="priority-main">
                                  <span className="priority-rank">
                                    #{idx + 1}
                                  </span>
                                  <div>
                                    <b>{r.title}</b>
                                    <p style={{ margin: "2px 0 0", fontSize: 13 }}>
                                      {r.reason} · Score {r.score}
                                    </p>
                                  </div>
                                </div>
                                <div className="priority-aside">
                                  <span>{money(r.amountPaise)}</span>
                                  <span
                                    className={r.fund ? "approved" : "pending"}
                                  >
                                    {r.fund ? "Fund" : "Defer"}
                                  </span>
                                </div>
                              </li>
                            ))}
                          </ol>
                        )}
                      </details>
                    </div>
                  )}

                  <h3>Claims ({visibleLedgerClaims.length})</h3>
                  {!visibleLedgerClaims.length ? (
                    <p className="guide-hint">No claims in this event yet.</p>
                  ) : (
                    <div className="claim-list">
                      {visibleLedgerClaims.map((c) => (
                        <article className="claim-card" key={c.id}>
                          <div className="claim-card-head">
                            <div className="claim-card-title">
                              <b>{c.title}</b>
                              <div className="claim-card-meta">
                                <span>{c.category}</span>
                                <span>·</span>
                                <span>Submitted by {c.submitterName}</span>
                                {c.deadline && (
                                  <>
                                    <span>·</span>
                                    <span>Due {c.deadline}</span>
                                  </>
                                )}
                              </div>
                            </div>
                            <div className="claim-card-amount">
                              <strong>{money(c.amountPaise)}</strong>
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
                              </span>
                            </div>
                          </div>

                          {c.purpose && <p style={{ margin: 0 }}>{c.purpose}</p>}
                          {c.reason && (
                            <p className="guide-hint" style={{ margin: 0 }}>
                              <b>Reviewer note:</b> {c.reason}
                            </p>
                          )}

                          <div className="claim-actions">
                            {canManageActiveGroup && (
                              <button
                                type="button"
                                onClick={() => {
                                  setReviewClaimId(c.id);
                                  navigateSection(
                                    "review",
                                    activeGroup.id,
                                    activeEvent.id,
                                  );
                                }}
                              >
                                Open Review Desk
                              </button>
                            )}
                            {c.receipt && (
                              <button
                                type="button"
                                className="ghost-btn"
                                onClick={() =>
                                  downloadBlob(
                                    receiptBlob(c.receipt!),
                                    c.receipt!.name,
                                  )
                                }
                              >
                                Download receipt ({c.receipt.name})
                              </button>
                            )}
                          </div>

                          {!activeGroup.archived &&
                            currentAccount.role === "Member" &&
                            c.submitterSub === currentAccount.sub &&
                            c.status === "Clarification requested" && (
                              <form
                                style={{
                                  margin: "6px 0 0",
                                  padding: "14px",
                                  background: "rgba(4, 15, 12, 0.72)",
                                }}
                                onSubmit={(e) => {
                                  e.preventDefault();
                                  const f = new FormData(e.currentTarget);
                                  const text = String(f.get("reason") || "");
                                  void (async () => {
                                    try {
                                      const rec = await readSandboxReceipt(
                                        replyFiles[c.id] || null,
                                        "clarification reply",
                                      );
                                      decideClaimAction(
                                        c.id,
                                        "reply",
                                        text,
                                        false,
                                        rec,
                                      );
                                      setReplyFiles((prev) => ({
                                        ...prev,
                                        [c.id]: null,
                                      }));
                                    } catch (err) {
                                      setStatusMessage((err as Error).message);
                                    }
                                  })();
                                }}
                              >
                                <label>
                                  Your clarification response
                                  <input name="reason" required maxLength={500} />
                                </label>
                                <ReceiptFileField
                                  label="Replacement receipt (optional)"
                                  inputName="file"
                                  contextLabel="clarification reply"
                                  file={replyFiles[c.id] || null}
                                  onChange={(file) =>
                                    setReplyFiles((prev) => ({
                                      ...prev,
                                      [c.id]: file,
                                    }))
                                  }
                                />
                                <button type="submit" style={{ marginTop: 10 }}>
                                  Send clarification &amp; resubmit
                                </button>
                              </form>
                            )}
                        </article>
                      ))}
                    </div>
                  )}
                </section>
              )}

            {/* SECTION 6: SUBMIT CLAIM (MEMBER) */}
            {section === "submit" &&
              activeGroup &&
              canViewActiveGroup &&
              activeEvent &&
              !activeGroup.archived &&
              currentAccount.role === "Member" && (
                <section className="section-page" key="submit">
                  <div className="section-page-head">
                    <h2>{activeEvent.name} · Submit a claim</h2>
                    <button
                      type="button"
                      className="ghost-btn"
                      onClick={() => navigateSection("ledger")}
                    >
                      Back to ledger
                    </button>
                  </div>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const form = e.currentTarget;
                      const f = new FormData(form);
                      const title = String(f.get("title") || "").trim();
                      const purpose = String(f.get("purpose") || "").trim();
                      const category = String(f.get("category") || "Supplies");
                      const deadline = String(f.get("deadline") || "").trim();
                      const amountPaise = Math.round(
                        Number(claimRupeesInput || 0) * 100,
                      );
                      if (!title || amountPaise <= 0) return;

                      void (async () => {
                        try {
                          const rec = await readSandboxReceipt(
                            submitFile,
                            "claim",
                          );
                          const nowIso = new Date().toISOString();
                          const newClaimId = `clm-${crypto.randomUUID().slice(0, 8)}`;
                          commitSandbox(
                            (prev) => ({
                              ...prev,
                              claims: [
                                {
                                  id: newClaimId,
                                  groupId: activeGroup.id,
                                  eventId: activeEvent.id,
                                  title,
                                  amountPaise,
                                  category,
                                  purpose,
                                  deadline: deadline || undefined,
                                  status: "Pending",
                                  submitterSub: currentAccount.sub,
                                  submitterName: currentAccount.displayName,
                                  submitterEmail: currentAccount.email,
                                  receipt: rec,
                                  createdAt: nowIso,
                                  updatedAt: nowIso,
                                },
                                ...prev.claims,
                              ],
                              audit: [
                                {
                                  id: `aud-${crypto.randomUUID()}`,
                                  scope: "event",
                                  groupId: activeGroup.id,
                                  eventId: activeEvent.id,
                                  claimId: newClaimId,
                                  action: "Claim submitted",
                                  reason: `${title} (${money(amountPaise)})${rec ? ` · SHA-256 ${rec.sha256.slice(0, 12)}…` : ""}`,
                                  actor: currentAccount.email,
                                  actorRole: currentAccount.role,
                                  timestamp: nowIso,
                                },
                                ...prev.audit,
                              ],
                            }),
                            "Claim submitted! Switch to Main Treasurer or Sub-Treasurer above to test Review Desk.",
                          );
                          form.reset();
                          setSubmitFile(null);
                          setClaimRupeesInput("");
                          navigateSection("ledger");
                        } catch (err) {
                          setStatusMessage((err as Error).message);
                        }
                      })();
                    }}
                  >
                    <p className="guide-hint">
                      Every uploaded receipt gets a cryptographic <b>SHA-256</b>{" "}
                      fingerprint in the browser so duplicate files uploaded
                      under different names are immediately flagged inside the
                      Review Desk.
                    </p>
                    <label>
                      Expense description
                      <input
                        name="title"
                        required
                        maxLength={100}
                        placeholder="e.g., Mandatory safety barricade tape"
                      />
                    </label>
                    <label>
                      Amount (₹)
                      <input
                        name="amount"
                        type="number"
                        min="1"
                        step="0.01"
                        required
                        value={claimRupeesInput}
                        onChange={(e) => setClaimRupeesInput(e.target.value)}
                        placeholder="2000"
                      />
                    </label>
                    <LiveAmountImpact
                      allocatedPaise={activeEvent.budgetPaise}
                      availablePaise={activeEvent.remainingPaise}
                      enteredRupees={Number(claimRupeesInput)}
                      mode="claim"
                    />
                    <label>
                      Category
                      <select name="category">
                        <option>Supplies</option>
                        <option>Venue</option>
                        <option>Travel</option>
                        <option>Food</option>
                        <option>Other</option>
                      </select>
                    </label>
                    <label>
                      Purpose
                      <input
                        name="purpose"
                        maxLength={500}
                        placeholder="What event deliverable relies on this expense?"
                      />
                    </label>
                    <label>
                      Needed by
                      <input name="deadline" type="date" />
                    </label>
                    <ReceiptFileField
                      label="Receipt file (optional)"
                      inputName="receipt"
                      contextLabel="claim"
                      file={submitFile}
                      onChange={setSubmitFile}
                    />
                    <button type="submit" style={{ marginTop: 10 }}>
                      Submit claim
                    </button>
                  </form>
                </section>
              )}

            {/* SECTION 7: TREASURER REVIEW DESK */}
            {section === "review" && activeGroup && canManageActiveGroup && (
              <section
                className="review-desk section-page"
                aria-label="Treasurer Review Desk"
              >
                {!reviewPreview ? (
                  <>
                    <div className="section-page-head">
                      <h2>
                        {activeEvent?.name || activeGroup.name} · Review Desk
                      </h2>
                      <button
                        type="button"
                        className="ghost-btn"
                        onClick={() => navigateSection("ledger")}
                      >
                        Back to ledger
                      </button>
                    </div>
                    <p className="guide-hint">
                      Select any claim below to inspect its private receipt,
                      SHA-256 exact-match scan, and live per-claim budget impact:
                    </p>
                    <div className="claim-list">
                      {sandbox.claims
                        .filter((c) =>
                          activeEvent
                            ? c.eventId === activeEvent.id
                            : c.groupId === activeGroup.id,
                        )
                        .map((c) => (
                          <article className="entry" key={c.id}>
                            <div>
                              <b>{c.title}</b>
                              <p>
                                {c.status} · {money(c.amountPaise)}
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => setReviewClaimId(c.id)}
                            >
                              Open Review Desk
                            </button>
                          </article>
                        ))}
                    </div>
                  </>
                ) : (
                  <>
                    <div className="tools">
                      <div>
                        <small>TREASURER REVIEW DESK</small>
                        <h2>{reviewPreview.claim.title}</h2>
                        <p>
                          <span
                            className={
                              reviewPreview.claim.status === "Approved"
                                ? "approved"
                                : reviewPreview.claim.status === "Rejected"
                                  ? "rejected"
                                  : "pending"
                            }
                          >
                            {reviewPreview.claim.status}
                          </span>{" "}
                          · <b>{money(reviewPreview.claim.amountPaise)}</b> ·{" "}
                          {reviewPreview.claim.category}
                          {reviewPreview.claim.deadline
                            ? ` · Due ${reviewPreview.claim.deadline}`
                            : ""}
                        </p>
                        {reviewPreview.claim.purpose && (
                          <p style={{ marginTop: 4 }}>
                            {reviewPreview.claim.purpose}
                          </p>
                        )}
                      </div>
                      <button
                        type="button"
                        className="ghost-btn"
                        onClick={() => {
                          setReviewClaimId("");
                          navigateSection("ledger");
                        }}
                      >
                        Back to ledger
                      </button>
                    </div>

                    <div className="review-summary-box">
                      <dl className="desk-stats">
                        {[
                          ["Allocated", reviewPreview.allocatedPaise],
                          ["Approved", reviewPreview.approvedPaise],
                          ["Pending", reviewPreview.pendingPaise],
                          ["Available", reviewPreview.availablePaise],
                          ["Other pending", reviewPreview.otherPendingPaise],
                        ].map(([label, val]) => (
                          <div key={String(label)}>
                            <dt>{label}</dt>
                            <dd>
                              <AnimatedMoney paise={Number(val)} />
                            </dd>
                          </div>
                        ))}
                      </dl>
                      <BudgetProgressBar
                        allocatedPaise={reviewPreview.allocatedPaise}
                        approvedPaise={reviewPreview.approvedPaise}
                        pendingPaise={reviewPreview.pendingPaise}
                        candidatePaise={
                          reviewPreview.claim.status === "Pending"
                            ? reviewPreview.claim.amountPaise
                            : 0
                        }
                        label="Per-claim budget impact preview"
                      />
                      {reviewPreview.projectedPaise !== null && (
                        <p
                          className={
                            reviewPreview.projectedPaise < 0
                              ? "desk-warning"
                              : "desk-estimate"
                          }
                        >
                          {money(reviewPreview.availablePaise)} available.{" "}
                          {reviewPreview.projectedPaise < 0
                            ? `Approving this ${money(reviewPreview.claim.amountPaise)} claim would exceed the budget by ${money(-reviewPreview.projectedPaise)} and is blocked.`
                            : `Approving this ${money(reviewPreview.claim.amountPaise)} claim would leave ${money(reviewPreview.projectedPaise)}.`}
                        </p>
                      )}
                    </div>

                    <div className="accessLayout">
                      <article>
                        <h3>Receipt evidence</h3>
                        {!reviewPreview.claim.receipt ? (
                          <p>No receipt attached to this claim.</p>
                        ) : (
                          <>
                            {receiptPreviewUrl ? (
                              reviewPreview.claim.receipt.type ===
                              "application/pdf" ? (
                                <PdfReceiptPreview key={receiptPreviewUrl} src={receiptPreviewUrl} />
                              ) : (
                                <img
                                  className="desk-receipt"
                                  src={receiptPreviewUrl}
                                  alt="Receipt preview"
                                />
                              )
                            ) : (
                              <pre className="desk-text-preview">
                                {(() => {
                                  try {
                                    return atob(
                                      reviewPreview.claim.receipt.dataBase64,
                                    ).slice(0, 2000);
                                  } catch {
                                    return reviewPreview.claim.receipt.name;
                                  }
                                })()}
                              </pre>
                            )}
                            <p style={{ fontSize: 12, color: "#8ab8a3" }}>
                              SHA-256:{" "}
                              <code>
                                {reviewPreview.claim.receipt.sha256.slice(
                                  0,
                                  16,
                                )}
                                …
                              </code>
                            </p>
                            <button
                              type="button"
                              className="ghost-btn"
                              onClick={() =>
                                downloadBlob(
                                  receiptBlob(reviewPreview.claim.receipt!),
                                  reviewPreview.claim.receipt!.name,
                                )
                              }
                            >
                              Download receipt
                            </button>
                          </>
                        )}
                      </article>

                      <article>
                        <h3>Exact file match scan</h3>
                        {!reviewPreview.claim.receipt ? (
                          <p>No receipt to compare.</p>
                        ) : !reviewPreview.matches.length ? (
                          <p className="desk-estimate">
                            No exact SHA-256 file match found inside{" "}
                            <b>{activeGroup.name}</b>.
                          </p>
                        ) : (
                          <>
                            <p className="desk-warning">
                              Exact file match — these receipt bytes match
                              another claim inside <b>{activeGroup.name}</b>{" "}
                              even if renamed:
                            </p>
                            <ul>
                              {reviewPreview.matches.map((m) => (
                                <li
                                  key={m.claimId}
                                  style={{ marginBottom: 8 }}
                                >
                                  <button
                                    type="button"
                                    className="ghost-btn"
                                    onClick={() => setReviewClaimId(m.claimId)}
                                  >
                                    Open {m.title}
                                  </button>{" "}
                                  ({m.eventName})
                                </li>
                              ))}
                            </ul>
                          </>
                        )}

                        {!activeGroup.archived &&
                          reviewPreview.claim.status === "Pending" && (
                            <form
                              key={`${reviewPreview.claim.id}-${reviewPreview.event.version}`}
                              style={{
                                border: 0,
                                padding: "12px 0 0",
                                margin: 0,
                                background: "transparent",
                                boxShadow: "none",
                              }}
                              onSubmit={(e) => {
                                e.preventDefault();
                                const f = new FormData(e.currentTarget);
                                const op = (
                                  e.nativeEvent as SubmitEvent
                                ).submitter?.getAttribute("value") as
                                  | "approve"
                                  | "clarify"
                                  | "reject"
                                  | null;
                                if (!op) return;
                                try {
                                  decideClaimAction(
                                    reviewPreview.claim.id,
                                    op,
                                    String(f.get("reason") || ""),
                                    f.get("acknowledge") === "on",
                                  );
                                } catch (err) {
                                  setStatusMessage((err as Error).message);
                                }
                              }}
                            >
                              <label>
                                Decision reason
                                <input
                                  name="reason"
                                  required
                                  maxLength={500}
                                  placeholder="Explain approval, clarification requested, or rejection"
                                />
                              </label>
                              {reviewPreview.matches.length > 0 &&
                                reviewPreview.eligible && (
                                  <label className="desk-check">
                                    <input type="checkbox" name="acknowledge" />
                                    I inspected the exact file match and accept
                                    approving with the documented reason above.
                                  </label>
                                )}
                              {!reviewPreview.eligible &&
                                reviewPreview.blockingClaim &&
                                reviewPreview.claim.amountPaise <=
                                  reviewPreview.availablePaise && (
                                  <p className="desk-warning">
                                    Higher-priority claim{" "}
                                    <b>{reviewPreview.blockingClaim.title}</b>{" "}
                                    must be reviewed before approving this
                                    claim.
                                  </p>
                                )}
                              <div className="claim-actions">
                                <button
                                  type="submit"
                                  value="approve"
                                  disabled={
                                    !reviewPreview.eligible ||
                                    reviewPreview.claim.amountPaise >
                                      reviewPreview.availablePaise
                                  }
                                >
                                  Approve funding
                                </button>
                                <button
                                  type="submit"
                                  value="clarify"
                                  className="ghost-btn"
                                >
                                  Request clarification
                                </button>
                                <button
                                  type="submit"
                                  value="reject"
                                  className="danger-btn"
                                >
                                  Reject
                                </button>
                              </div>
                            </form>
                          )}
                      </article>
                    </div>

                    <h3 style={{ marginTop: 18 }}>Claim audit timeline</h3>
                    {!reviewPreview.audit.length ? (
                      <p>No claim audit records yet.</p>
                    ) : (
                      <ul className="audit-timeline">
                        {reviewPreview.audit.map((a) => (
                          <li className="audit-row" key={a.id}>
                            <span
                              className={
                                "audit-action-badge " +
                                (/Reject/i.test(a.action)
                                  ? "is-reject"
                                  : /Clarif/i.test(a.action)
                                    ? "is-clarify"
                                    : "")
                              }
                            >
                              {a.action}
                            </span>
                            <div className="audit-body">
                              <b>{a.reason}</b>
                              <p>
                                Recorded by {a.actor} ({a.actorRole})
                                {a.acknowledgedDuplicate
                                  ? " · Exact match acknowledged"
                                  : ""}
                              </p>
                            </div>
                            <time className="audit-time">
                              {new Date(a.timestamp).toLocaleString()}
                            </time>
                          </li>
                        ))}
                      </ul>
                    )}
                  </>
                )}
              </section>
            )}

            {/* SECTION 8: DECISION HISTORY */}
            {section === "history" && (
              <section className="section-page" key="history">
                <div className="section-page-head">
                  <h2>Immutable decision history</h2>
                  <button
                    type="button"
                    className="ghost-btn"
                    onClick={() => navigateSection("groups")}
                  >
                    Back to groups
                  </button>
                </div>
                <p className="guide-hint">
                  Every group creation, membership approval, budget update,
                  duplicate acknowledgement, clarification, and claim decision is
                  logged in append-only order with actor and timestamp.
                </p>
                {!sandbox.audit.length ? (
                  <p>No audit records yet.</p>
                ) : (
                  <ul className="audit-timeline">
                    {sandbox.audit.map((a) => (
                      <li className="audit-row" key={a.id}>
                        <span
                          className={
                            "audit-action-badge " +
                            (/reject|declin|remov|delet/i.test(a.action)
                              ? "is-reject"
                              : /clarif|archiv/i.test(a.action)
                                ? "is-clarify"
                                : "")
                          }
                        >
                          {a.action}
                        </span>
                        <div className="audit-body">
                          <b>{a.reason}</b>
                          <p>
                            Actor: {a.actor} ({a.actorRole})
                            {a.affected ? ` · Target: ${a.affected}` : ""}
                            {a.acknowledgedDuplicate
                              ? " · Exact file match acknowledged"
                              : ""}
                          </p>
                        </div>
                        <time className="audit-time">
                          {new Date(a.timestamp).toLocaleString()}
                        </time>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}
          </>
        )}
      </main>

      <HowItWorksModal open={howOpen} onClose={() => setHowOpen(false)} />
      <ActionNotificationsPopup
        open={notifOpen}
        onClose={() => setNotifOpen(false)}
        title={
          currentAccount
            ? `${currentAccount.role} · Notifications & Actions`
            : "Notifications"
        }
        subtitle="Review budget risks, pending requests and claims. Open the relevant workspace or take action here."
        items={notifications}
        onRefresh={() => {
          setSandbox(loadSandboxState());
          setStatusMessage("Refreshed live sandbox notifications.");
        }}
        onDismissAll={
          personalNotices.length > 0
            ? () =>
                commitSandbox(
                  (prev) => ({
                    ...prev,
                    notices: prev.notices.filter(
                      (n) => n.targetSub !== currentAccount?.sub,
                    ),
                  }),
                  "Personal notices dismissed.",
                )
            : undefined
        }
      />
    </>
  );
}
