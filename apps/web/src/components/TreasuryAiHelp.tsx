"use client";

import { useEffect, useRef, useState } from "react";

type Session = { prompt(input: string): Promise<string>; destroy(): void };
type LanguageModelApi = {
  availability(): Promise<string>;
  create(options: { signal: AbortSignal; monitor(target: EventTarget): void }): Promise<Session>;
};

const guide = `Club Treasury product guide:
The public Event Workspace is a browser-only practice demo with Member, Sub-Treasurer and Main Treasurer personas. Load a pre-seeded scenario or start from scratch.
Community is the live workspace. Sign in with Google, verify email when prompted, then request access to a group. Members can submit claims and answer clarification requests. Members may apply for Sub-Treasurer from their profile.
Sub-Treasurers manage their assigned groups. Main Treasurers manage roles and oversee club budgets. Notifications link to requests and the Review Desk. Confirm decisions and provide a reason for a rejection or clarification request.
The Review Desk shows receipts, exact file matches, and the budget impact. Approval can be blocked by insufficient funds or a higher-priority claim. Reviewers must acknowledge receipt matches where prompted.
Explain only the guide. If the guide does not answer the question, say so. Do not claim to see records or approve transactions. Use no more than five short sentences.`;

export function TreasuryAiHelp() {
  const [question, setQuestion] = useState("");
  const [status, setStatus] = useState("");
  const [answer, setAnswer] = useState("");
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);

  async function ask() {
    if (active.current || !question.trim()) return;
    const model = (window as Window & { LanguageModel?: LanguageModelApi }).LanguageModel;
    setAnswer("");
    if (!model) {
      setStatus("AI help is unavailable in this browser. Use the guide above.");
      return;
    }
    const job = new AbortController();
    active.current = job;
    setStatus("Checking on-device AI…");
    let session: Session | undefined;
    try {
      const availability = await model.availability();
      if (job.signal.aborted) return;
      if (availability === "unavailable") {
        setStatus("AI help is unavailable on this device. Use the guide above.");
        return;
      }
      setStatus(availability === "available" ? "Preparing answer…" : "Chrome is preparing or downloading its AI model…");
      session = await model.create({
        signal: job.signal,
        monitor(target) {
          target.addEventListener("downloadprogress", (event) => {
            if (!job.signal.aborted) {
              const percent = Math.round((event as ProgressEvent).loaded * 100);
              setStatus(percent >= 100 ? "Preparing answer…" : `Downloading Chrome AI model… ${percent}%`);
            }
          });
        },
      });
      const result = await session.prompt(`${guide}\n\nQuestion: ${question.trim()}`);
      if (!job.signal.aborted) {
        setAnswer(result.trim() || "No answer was generated. Use the guide above.");
        setStatus("");
      }
    } catch {
      if (!job.signal.aborted) setStatus("AI help could not start. Try again or use the guide above.");
    } finally {
      session?.destroy();
      if (active.current === job) active.current = null;
    }
  }

  return (
    <details className="guide-hint">
      <summary>Ask the AI guide</summary>
      <p>Ask about claims, approvals, roles, or the demo. Supported Chrome devices use an on-device model and may download it on first use.</p>
      <form onSubmit={(event) => { event.preventDefault(); void ask(); }}>
        <label htmlFor="treasury-ai-question">Question about Club Treasury</label>
        <input id="treasury-ai-question" type="text" maxLength={300} value={question}
          onChange={(event) => setQuestion(event.target.value)} required />
        <button className="how-modal-close" type="submit">Ask AI</button>
      </form>
      <p role="status" style={{ whiteSpace: "pre-wrap" }}>{status || answer}</p>
    </details>
  );
}
