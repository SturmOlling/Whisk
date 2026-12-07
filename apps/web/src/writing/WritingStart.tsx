/* oxlint-disable shadcn/no-unknown-classes -- Writing controls use the feature stylesheet. */
import { Dialog } from "@base-ui/react/dialog";
import { useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { ArrowDown, ArrowLeft, ArrowUp, Bot, Plus } from "lucide-react";
import { randomUUID } from "../lib/utils";
import {
  assistanceSource,
  writingHeadline,
  writingPublishDestination,
  type WritingDocument,
  type WritingMessagePurpose,
  type WritingSeries,
  type WritingStore,
  type WritingWorkspaceState,
} from "./writing.logic";
import { DEFAULT_LINKEDIN_POST } from "./writing.linkedin";
import type { LinkedInFormat } from "./writing.publish";
import {
  applySeriesToPurposeDocument,
  availablePurposeSeries,
  briefOutline,
  nextPurposeStep,
  relativeTime,
  resumableDocuments,
  resumeStatus,
  resumeWhere,
  seriesPurposeDefaults,
  whereYouStopped,
  withoutLead,
} from "./writing.start";
import type { WritingAssistant } from "./WritingWorkspace";

function greeting(now = new Date()) {
  const hour = now.getHours();
  const part = hour < 5 ? "night" : hour < 12 ? "morning" : hour < 18 ? "afternoon" : "evening";
  return `${now.toLocaleDateString("en", { weekday: "long" })} ${part}`;
}

/** Up and down arrows move between the dialog's choices and drafts. */
function moveFocus(event: KeyboardEvent<HTMLElement>) {
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return false;
  const items = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-start-item]")];
  const index = items.indexOf(window.document.activeElement as HTMLElement);
  if (index === -1 && !items.length) return false;
  event.preventDefault();
  const next = event.key === "ArrowDown" ? index + 1 : index - 1;
  items[(next + items.length) % items.length]?.focus();
  return true;
}

const typing = (target: EventTarget) =>
  target instanceof HTMLElement &&
  (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/u.test(target.tagName));

export function WritingStartDialog({
  workspace,
  onJustWrite,
  onPurpose,
  onOpen,
  onShowChange,
}: {
  workspace: WritingWorkspaceState;
  onJustWrite: () => void;
  onPurpose: () => void;
  onOpen: (id: string) => void;
  onShowChange: (show: boolean) => void;
}) {
  const recent = resumableDocuments(workspace);
  const latest = recent[0];
  const stopped = latest ? whereYouStopped(latest) : null;
  const first = useRef<HTMLButtonElement>(null);
  const projectName = (document: WritingDocument) => {
    const id =
      document.contextProjectId === undefined ? document.projectId : document.contextProjectId;
    return workspace.projects.find((project) => project.id === id && !project.standalone)?.name;
  };
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        // Escape and the backdrop go to a blank page: the quickest way past the dialog.
        if (!open) onJustWrite();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="whisk-dialog-backdrop whisk-start-backdrop" />
        <Dialog.Popup
          className="whisk-dialog whisk-start"
          data-fresh={!latest || undefined}
          data-whisk-feature
          initialFocus={first}
          onKeyDown={(event) => {
            if (moveFocus(event) || typing(event.target) || event.metaKey || event.ctrlKey) return;
            if (event.key === "1") onJustWrite();
            else if (event.key === "2") onPurpose();
            else if (event.key === "3" && latest) onOpen(latest.id);
          }}
        >
          <header>
            <p className="whisk-start-hello">{latest ? greeting() : "Welcome to Whisk"}</p>
            <Dialog.Title>What are you writing today?</Dialog.Title>
          </header>
          <div className="whisk-start-split">
            <section className="whisk-start-new" aria-label="Start something new">
              <h3 className="whisk-start-heading">Start something new</h3>
              <button
                ref={first}
                type="button"
                className="whisk-start-choice"
                data-start-item
                onClick={onJustWrite}
              >
                <span className="whisk-start-art whisk-art-blank" aria-hidden="true">
                  <span className="whisk-art-paper">
                    <span className="whisk-art-caret" />
                  </span>
                </span>
                <span className="whisk-start-copy">
                  <span className="whisk-start-title">
                    <strong>Just write</strong>
                    <kbd>1</kbd>
                  </span>
                  <span>A blank page in Letters. Nothing to set up. Decide what it is later.</span>
                </span>
              </button>
              <button
                type="button"
                className="whisk-start-choice"
                data-start-item
                onClick={onPurpose}
              >
                <span className="whisk-start-art whisk-art-purpose" aria-hidden="true">
                  <span className="whisk-art-paper">
                    <i />
                    <i />
                    <i />
                    <i />
                    <i />
                  </span>
                  <span className="whisk-art-chip" data-chip="1">
                    <em>For</em> hiring managers
                  </span>
                  <span className="whisk-art-chip" data-chip="2">
                    <em>On</em> LinkedIn
                  </span>
                  <span className="whisk-art-chip" data-chip="3">
                    <em>So that</em> they call
                  </span>
                </span>
                <span className="whisk-start-copy">
                  <span className="whisk-start-title">
                    <strong>Write with purpose</strong>
                    <kbd>2</kbd>
                  </span>
                  <span>
                    Say what it’s for and who will read it. Whisk gives you a shape to write into.
                  </span>
                  <span className="whisk-start-yields">
                    <span>About 2 minutes</span>
                    <span>Skip any step</span>
                  </span>
                </span>
              </button>
            </section>
            {latest && (
              <section className="whisk-start-recent" aria-label="Continue">
                <h3 className="whisk-start-heading">
                  Continue
                  <span>
                    <kbd>3</kbd> opens the latest
                  </span>
                </h3>
                {recent.map((item, index) => (
                  <button
                    type="button"
                    key={item.id}
                    className="whisk-start-row"
                    data-latest={index === 0 || undefined}
                    data-start-item
                    onClick={() => onOpen(item.id)}
                  >
                    <span className="whisk-start-name">{writingHeadline(item)}</span>
                    <span className="whisk-start-when">{relativeTime(item.updatedAt)}</span>
                    <span className="whisk-start-status">
                      {[projectName(item), resumeWhere(item)].filter(Boolean).join(" · ")}
                      {resumeStatus(item).map((status) => (
                        <span key={status.label} className="whisk-pill" data-tone={status.tone}>
                          {status.label}
                        </span>
                      ))}
                    </span>
                    {index === 0 && stopped && (
                      <span className="whisk-start-stopped">
                        {stopped.before && <span>{stopped.before} </span>}
                        {stopped.last}
                        {stopped.midSentence && <b aria-label="You stopped mid-sentence" />}
                      </span>
                    )}
                  </button>
                ))}
              </section>
            )}
          </div>
          <footer>
            <label>
              <input
                type="checkbox"
                checked={workspace.preferences.showStart !== false}
                onChange={(event) => onShowChange(event.target.checked)}
              />
              Show this when Whisk opens
            </label>
            <span className="whisk-start-keys">
              {latest && (
                <span>
                  <kbd>↑</kbd>
                  <kbd>↓</kbd> choose
                </span>
              )}
              <span>
                <kbd>Esc</kbd> blank page
              </span>
            </span>
          </footer>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

type Step = 1 | 2 | 3 | 4 | 5 | 6;
type Section = { id: string; heading: string; body: string; keep: boolean };
const STEPS = ["Aim", "Reader", "Place", "Outcome", "Sharpen", "Shape"] as const;
const CAPTIONS: Record<Step, string> = {
  1: "The page takes shape as you answer.",
  2: "Whisk writes suggestions in a voice they would keep reading.",
  3: "LinkedIn shows about three lines before “see more”. The hook has to live above the line.",
  4: "This decides how the piece ends.",
  5: "Your answers become material, not text.",
  6: "Muted lines are suggestions. Nothing is written for you.",
};
const FAMILIARITY = [
  ["stranger", "Not at all"],
  ["knows-of", "Know of me"],
  ["knows-well", "Know me well"],
] as const;
const ATTENTION = [
  ["glance", "A glance"],
  ["minutes", "A few minutes"],
  ["read", "A proper read"],
] as const;

const sectionsFrom = (passages: readonly { heading: string; body: string }[]): Section[] =>
  passages.map((passage) => ({ id: randomUUID(), ...passage, keep: true }));

type PurposeSeriesSnapshot = {
  readonly hasContextProjectId: boolean;
  readonly contextProjectId: WritingDocument["contextProjectId"];
  readonly publishDestination: WritingDocument["publishDestination"];
  readonly design: WritingDocument["design"];
  readonly purpose: WritingDocument["purpose"];
  readonly linkedInPost: WritingDocument["linkedInPost"];
};

function restoreSeriesSnapshot(
  current: WritingDocument,
  snapshot: PurposeSeriesSnapshot,
): WritingDocument {
  const {
    contextProjectId: _contextProjectId,
    publishDestination: _publishDestination,
    purpose: _purpose,
    linkedInPost: _linkedInPost,
    ...rest
  } = current;
  return {
    ...rest,
    design: snapshot.design,
    ...(snapshot.hasContextProjectId ? { contextProjectId: snapshot.contextProjectId } : {}),
    ...(snapshot.publishDestination !== undefined
      ? { publishDestination: snapshot.publishDestination }
      : {}),
    ...(snapshot.purpose !== undefined ? { purpose: snapshot.purpose } : {}),
    ...(snapshot.linkedInPost !== undefined ? { linkedInPost: snapshot.linkedInPost } : {}),
  };
}

/**
 * Write with purpose: the brief is a sentence that fills in as the author answers, and the page
 * beside it takes the destination's shape. Every answer is stored on the document as it is typed.
 */
export function WritingPurposeFlow({
  document,
  workspace,
  formats,
  store,
  assistant,
  profile,
  titlebarHeight,
  onBack,
  onSkip,
  onStart,
}: {
  document: WritingDocument;
  workspace: WritingWorkspaceState;
  formats: readonly LinkedInFormat[];
  store: WritingStore;
  assistant: WritingAssistant;
  profile: { name: string; headline: string };
  titlebarHeight: number;
  onBack: () => void;
  onSkip: () => void;
  onStart: () => void;
}) {
  const [step, setStep] = useState<Step>(1);
  const [unsure, setUnsure] = useState(false);
  const [outlineRequestedAt, setOutlineRequestedAt] = useState<string | null>(null);
  const [shape, setShape] = useState<{ key: string; items: Section[] } | null>(null);
  const beforeSeriesRef = useRef<PurposeSeriesSnapshot | null>(null);
  const update = (change: (current: WritingDocument) => WritingDocument) =>
    store.updateDocument(document.id, change);
  const seriesChoices = availablePurposeSeries(workspace, document);
  const selectedSeries = seriesChoices.find((item) => item.id === document.linkedInPost?.seriesId);
  const selectedEpisode =
    document.linkedInPost?.episode ??
    (selectedSeries
      ? seriesPurposeDefaults(
          selectedSeries,
          workspace.documents,
          formats.find((format) => format.id === selectedSeries.formatId),
          document,
        ).episode
      : undefined);
  const setPurpose = (values: Partial<WritingMessagePurpose>) =>
    update((current) => {
      const existing = writingPublishDestination(current);
      return {
        ...current,
        ...(existing && !current.publishDestination ? { publishDestination: existing } : {}),
        purpose: { outcome: "", ...current.purpose, ...values },
      };
    });
  const setAudience = (audience: string) =>
    update((current) => {
      const existing = writingPublishDestination(current);
      return {
        ...current,
        ...(existing && !current.publishDestination ? { publishDestination: existing } : {}),
        purpose: { outcome: "", ...current.purpose },
        design: { ...current.design, audience },
      };
    });
  const pickSeries = (series: WritingSeries | null) => {
    setUnsure(false);
    if (!series) {
      const snapshot = beforeSeriesRef.current;
      beforeSeriesRef.current = null;
      update((current) => {
        if (snapshot) return restoreSeriesSnapshot(current, snapshot);
        const { contextProjectId: _context, ...rest } = current;
        if (!current.linkedInPost) return rest;
        const {
          seriesId: _seriesId,
          episode: _episode,
          formatId: _formatId,
          slots: _slots,
          ...linkedInRest
        } = current.linkedInPost;
        return { ...rest, linkedInPost: linkedInRest };
      });
      return;
    }
    const format = formats.find((item) => item.id === series.formatId);
    update((current) => {
      if (!beforeSeriesRef.current && !current.linkedInPost?.seriesId) {
        beforeSeriesRef.current = {
          hasContextProjectId: "contextProjectId" in current,
          contextProjectId: current.contextProjectId,
          publishDestination: current.publishDestination,
          design: current.design,
          purpose: current.purpose,
          linkedInPost: current.linkedInPost,
        };
      }
      const base = beforeSeriesRef.current
        ? restoreSeriesSnapshot(current, beforeSeriesRef.current)
        : current;
      const defaults = seriesPurposeDefaults(series, workspace.documents, format, current);
      return applySeriesToPurposeDocument(base, series, defaults);
    });
  };
  const handleBack = () => {
    const snapshot = beforeSeriesRef.current;
    if (snapshot && !document.context.trim() && !document.title.trim() && !document.text.trim()) {
      beforeSeriesRef.current = null;
      update((current) => restoreSeriesSnapshot(current, snapshot));
    }
    onBack();
  };
  const latest = () =>
    store.getSnapshot().workspace.documents.find((item) => item.id === document.id) ?? document;
  const destination = writingPublishDestination(document);
  const place = unsure ? "unsure" : destination;
  const hasSeries = Boolean(selectedSeries);
  const showReader = step >= 2 || hasSeries;
  const linkedIn = (step >= 3 || hasSeries) && place === "linkedin";
  const showOutcome = step >= 4 || hasSeries;
  const aim = withoutLead(document.context, "trying").trim();
  const reader = document.design.audience.trim();
  const readerShort = reader.split(/\s+and\s+|,\s*/u)[0] ?? "";
  const outcome = withoutLead(document.purpose?.outcome ?? "", "so-that").trim();
  const where =
    place === "linkedin"
      ? "LinkedIn"
      : place === "page"
        ? "a page"
        : place === "unsure"
          ? "somewhere I’ll decide later"
          : "";
  const nextStep = nextPurposeStep(step, hasSeries, {
    reader: Boolean(reader),
    place: place === "linkedin",
    outcome: Boolean(outcome),
  });
  const prefilledLabel = [
    reader ? "reader" : null,
    place === "linkedin" ? "LinkedIn" : null,
    outcome ? "outcome" : null,
  ]
    .filter(Boolean)
    .join(", ");
  const questions = document.assistance?.questions ?? [];
  const answers = questions
    .map((question) => document.answers[question]?.trim() ?? "")
    .filter(Boolean);
  const agentOutline =
    outlineRequestedAt &&
    document.assistance &&
    document.assistance.generatedAt >= outlineRequestedAt &&
    document.assistance.outline.length
      ? document.assistance.outline
      : null;
  const baseOutline = agentOutline ?? briefOutline(document);
  const shapeKey = agentOutline
    ? `agent:${document.assistance!.generatedAt}`
    : `brief:${JSON.stringify(baseOutline)}`;
  const sections = shape?.key === shapeKey ? shape.items : sectionsFrom(baseOutline);
  const editSections = (change: (items: Section[]) => Section[]) =>
    setShape({ key: shapeKey, items: change(sections) });
  const go = (next: number) => setStep(Math.min(6, Math.max(1, next)) as Step);
  const start = () => {
    const seen = new Set<string>();
    const outline = sections
      .filter((section) => section.keep && section.heading.trim())
      .map((section) => {
        let heading = section.heading.trim().slice(0, 2_000);
        for (let index = 2; seen.has(heading); index++)
          heading = `${section.heading.trim()} ${index}`;
        seen.add(heading);
        return { heading, body: section.body.trim().slice(0, 2_000) };
      })
      .slice(0, 8);
    update((current) => {
      const next = { ...current, purpose: current.purpose ?? { outcome: "" } };
      return {
        ...next,
        assistance: {
          outline,
          questions: current.assistance?.questions ?? [],
          source: assistanceSource(next),
          generatedAt: new Date().toISOString(),
        },
      };
    });
    onStart();
  };
  const choosePlace = (choice: "linkedin" | "page" | "unsure") => {
    setUnsure(choice === "unsure");
    update((current) => {
      const stripSeries = (post: NonNullable<WritingDocument["linkedInPost"]>) => {
        const {
          seriesId: _seriesId,
          episode: _episode,
          formatId: _formatId,
          slots: _slots,
          ...rest
        } = post;
        return { ...rest, active: false };
      };
      const linkedInPost =
        choice === "linkedin"
          ? { linkedInPost: { ...(current.linkedInPost ?? DEFAULT_LINKEDIN_POST), active: true } }
          : current.linkedInPost
            ? { linkedInPost: stripSeries(current.linkedInPost) }
            : {};
      const {
        publishDestination: _previous,
        contextProjectId: existingContextProjectId,
        ...rest
      } = current;
      const keepContextProject =
        choice === "linkedin" ||
        !current.linkedInPost?.seriesId ||
        existingContextProjectId === undefined;
      return {
        ...rest,
        ...(keepContextProject && existingContextProjectId !== undefined
          ? { contextProjectId: existingContextProjectId }
          : {}),
        ...linkedInPost,
        ...(choice === "unsure" ? {} : { publishDestination: choice }),
        purpose: { outcome: "", ...current.purpose },
        design: {
          ...current.design,
          destination: choice === "linkedin" ? "LinkedIn post" : choice === "page" ? "Page" : "",
        },
      };
    });
  };
  const onEnter = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    go(nextStep);
  };
  const chips = (values: readonly string[], apply: (value: string) => void) => (
    <div className="whisk-purpose-chips">
      {values.map((value) => (
        <button type="button" key={value} onClick={() => apply(value)}>
          {value}
        </button>
      ))}
    </div>
  );
  const nav = (last = false) => (
    <div className="whisk-purpose-nav">
      <span className="whisk-purpose-dots" aria-label={`Step ${step} of 6`}>
        {STEPS.map((name, index) => (
          <i key={name} data-on={index + 1 === step || undefined} />
        ))}
      </span>
      {step > 1 && (
        <button type="button" className="whisk-purpose-quiet" onClick={() => go(step - 1)}>
          Back
        </button>
      )}
      <button
        type="button"
        className="whisk-primary"
        onClick={() => (last ? start() : go(nextStep))}
      >
        {last ? "Start writing" : step === 1 && nextStep === 5 ? "Continue to Sharpen" : "Continue"}
      </button>
    </div>
  );
  const slot = (n: Step, value: string) => (
    <button
      type="button"
      className="whisk-purpose-slot"
      data-current={step === n || undefined}
      data-empty={!value || undefined}
      aria-label={`${STEPS[n - 1]}: ${value || "not answered"}`}
      onClick={() => go(n)}
    >
      {value || "…"}
    </button>
  );
  const ask = (purpose: "questions" | "outline") => {
    if (purpose === "outline") setOutlineRequestedAt(new Date().toISOString());
    assistant.generate(latest(), store, purpose);
  };
  const agentState = (
    <>
      {!assistant.available && <p className="whisk-panel-hint">{assistant.label}</p>}
      {assistant.error && (
        <p className="whisk-error" role="alert">
          {assistant.error}
        </p>
      )}
    </>
  );
  let panel: ReactNode;
  if (step === 1)
    panel = (
      <>
        <h2>What are you trying to do?</h2>
        <p className="whisk-purpose-help">
          One sentence is plenty. It becomes the document’s message, so every suggestion starts from
          it.
        </p>
        {seriesChoices.length > 0 && (
          <div className="whisk-purpose-series" role="group" aria-label="Part of a series">
            <span className="whisk-purpose-series-label">Part of a series?</span>
            <div className="whisk-purpose-series-list">
              <button type="button" aria-pressed={!selectedSeries} onClick={() => pickSeries(null)}>
                Standalone
              </button>
              {seriesChoices.map((item) => {
                const info = seriesPurposeDefaults(
                  item,
                  workspace.documents,
                  formats.find((format) => format.id === item.formatId),
                  document,
                );
                return (
                  <button
                    type="button"
                    key={item.id}
                    aria-pressed={selectedSeries?.id === item.id}
                    onClick={() => pickSeries(item)}
                  >
                    <b>{item.name || "Untitled series"}</b>
                    <small>#{info.episode}</small>
                  </button>
                );
              })}
            </div>
            {selectedSeries && (
              <p className="whisk-purpose-series-note">
                Pre-filled from {selectedSeries.name || "this series"} (#{selectedEpisode} of{" "}
                {selectedSeries.total}): {prefilledLabel}. Click any highlighted part above to
                change.
              </p>
            )}
          </div>
        )}
        <label className="whisk-purpose-big">
          <span>I am trying to…</span>
          <textarea
            autoFocus
            rows={2}
            maxLength={100_000}
            value={document.context}
            onKeyDown={onEnter}
            onChange={(event) => update((current) => ({ ...current, context: event.target.value }))}
          />
        </label>
        {chips(
          ["explain", "convince", "announce", "apply for", "make sense of", "thank"],
          (value) => update((current) => ({ ...current, context: `${value} ` })),
        )}
      </>
    );
  else if (step === 2)
    panel = (
      <>
        <h2>Who will read it?</h2>
        <p className="whisk-purpose-help">
          Picture a real person. Whisk writes suggestions in a voice they’d keep reading.
        </p>
        <label className="whisk-purpose-big">
          <span>Who is this for?</span>
          <input
            autoFocus
            maxLength={2_000}
            value={document.design.audience}
            onKeyDown={onEnter}
            onChange={(event) => setAudience(event.target.value)}
          />
        </label>
        {chips(
          ["people who know my work", "strangers in my field", "one specific person", "my team"],
          setAudience,
        )}
        <div className="whisk-purpose-dials">
          {(
            [
              ["familiarity", "How well do they know you?", FAMILIARITY],
              ["attention", "How much attention will they give it?", ATTENTION],
            ] as const
          ).map(([key, label, options]) => (
            <div key={key} role="group" aria-label={label}>
              <span>{label}</span>
              <div className="whisk-purpose-segment">
                {options.map(([value, name]) => (
                  <button
                    type="button"
                    key={value}
                    aria-pressed={document.purpose?.[key] === value}
                    onClick={() => setPurpose({ [key]: value })}
                  >
                    {name}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      </>
    );
  else if (step === 3)
    panel = (
      <>
        <h2>Where will they read it?</h2>
        <p className="whisk-purpose-help">
          The page changes shape to match. You can change this later in Publish.
        </p>
        <div className="whisk-purpose-places" role="group" aria-label="Where is this for?">
          {(
            [
              ["linkedin", "in", "LinkedIn post", "About 3 lines show before “see more”"],
              ["page", "¶", "Page", "Your design, read in full"],
              ["unsure", "?", "Not sure yet", "Decide in Publish"],
            ] as const
          ).map(([value, icon, name, note]) => (
            <button
              type="button"
              key={value}
              aria-pressed={place === value}
              onClick={() => choosePlace(value)}
            >
              <span aria-hidden="true">{icon}</span>
              <b>{name}</b>
              <small>{note}</small>
            </button>
          ))}
        </div>
      </>
    );
  else if (step === 4)
    panel = (
      <>
        <h2>What should happen after they read it?</h2>
        <p className="whisk-purpose-help">This decides how the piece ends.</p>
        <label className="whisk-purpose-big">
          <span>so that…</span>
          <textarea
            autoFocus
            rows={2}
            maxLength={2_000}
            value={document.purpose?.outcome ?? ""}
            onKeyDown={onEnter}
            onChange={(event) => setPurpose({ outcome: event.target.value })}
          />
        </label>
        {chips(
          [
            "they reply",
            "they share it",
            "they change their mind",
            "they remember one thing",
            "they say yes",
          ],
          (value) => setPurpose({ outcome: value }),
        )}
      </>
    );
  else if (step === 5)
    panel = (
      <>
        <h2>A few questions before you start</h2>
        <p className="whisk-purpose-help">
          Whisk can read your brief and ask what would sharpen it. Answer what helps and skip the
          rest. Answers inform suggestions; they never become your text.
        </p>
        <div className="whisk-purpose-agent">
          <Bot size={14} />
          {assistant.busy ? (
            <>
              <span>Reading your brief…</span>
              <button type="button" className="whisk-purpose-quiet" onClick={assistant.cancel}>
                Stop
              </button>
            </>
          ) : (
            <button
              type="button"
              className="whisk-purpose-ask"
              disabled={!assistant.available}
              onClick={() => ask("questions")}
            >
              {questions.length ? "Ask different questions" : "Ask me three questions"}
            </button>
          )}
        </div>
        {agentState}
        <div className="whisk-purpose-questions">
          {questions.map((question) => (
            <label key={question} data-answered={Boolean(document.answers[question]?.trim())}>
              <span>{question}</span>
              <textarea
                rows={2}
                maxLength={2_000}
                placeholder="Optional"
                value={document.answers[question] ?? ""}
                onChange={(event) =>
                  update((current) => ({
                    ...current,
                    answers: { ...current.answers, [question]: event.target.value },
                  }))
                }
              />
            </label>
          ))}
        </div>
      </>
    );
  else
    panel = (
      <>
        <h2>A shape to write into</h2>
        <p className="whisk-purpose-help">
          Reorder, rename or untick what you don’t need. In Letters these appear as muted
          suggestions. Write over them.
        </p>
        <div className="whisk-purpose-agent">
          <Bot size={14} />
          {assistant.busy ? (
            <>
              <span>Drafting lines from your brief…</span>
              <button type="button" className="whisk-purpose-quiet" onClick={assistant.cancel}>
                Stop
              </button>
            </>
          ) : (
            <button
              type="button"
              className="whisk-purpose-ask"
              disabled={!assistant.available}
              onClick={() => ask("outline")}
            >
              {agentOutline ? "Suggest other lines" : "Suggest lines with the agent"}
            </button>
          )}
        </div>
        {agentState}
        <ol className="whisk-purpose-outline">
          {sections.map((section, index) => (
            <li key={section.id} data-off={!section.keep || undefined}>
              <span className="whisk-purpose-move">
                <button
                  type="button"
                  aria-label={`Move ${section.heading || "section"} up`}
                  disabled={index === 0}
                  onClick={() =>
                    editSections((items) => {
                      const next = [...items];
                      [next[index - 1], next[index]] = [next[index]!, next[index - 1]!];
                      return next;
                    })
                  }
                >
                  <ArrowUp size={12} />
                </button>
                <button
                  type="button"
                  aria-label={`Move ${section.heading || "section"} down`}
                  disabled={index === sections.length - 1}
                  onClick={() =>
                    editSections((items) => {
                      const next = [...items];
                      [next[index + 1], next[index]] = [next[index]!, next[index + 1]!];
                      return next;
                    })
                  }
                >
                  <ArrowDown size={12} />
                </button>
              </span>
              <input
                aria-label="Section name"
                maxLength={200}
                value={section.heading}
                onChange={(event) =>
                  editSections((items) =>
                    items.map((item) =>
                      item.id === section.id ? { ...item, heading: event.target.value } : item,
                    ),
                  )
                }
              />
              <textarea
                aria-label={`${section.heading || "Section"} suggestion`}
                rows={2}
                maxLength={2_000}
                value={section.body}
                onChange={(event) =>
                  editSections((items) =>
                    items.map((item) =>
                      item.id === section.id ? { ...item, body: event.target.value } : item,
                    ),
                  )
                }
              />
              <input
                type="checkbox"
                aria-label={`Keep ${section.heading || "section"}`}
                checked={section.keep}
                onChange={(event) =>
                  editSections((items) =>
                    items.map((item) =>
                      item.id === section.id ? { ...item, keep: event.target.checked } : item,
                    ),
                  )
                }
              />
            </li>
          ))}
        </ol>
        <button
          type="button"
          className="whisk-purpose-add"
          disabled={sections.length >= 8}
          onClick={() =>
            editSections((items) => [
              ...items,
              { id: randomUUID(), heading: "", body: "", keep: true },
            ])
          }
        >
          <Plus size={13} /> Add a section
        </button>
      </>
    );

  const kept = sections.filter((section) => section.keep && section.heading.trim());
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) handleBack();
      }}
    >
      <Dialog.Portal>
        <Dialog.Popup
          className="whisk-purpose"
          data-whisk-feature
          style={{ paddingTop: titlebarHeight }}
        >
          {titlebarHeight > 0 && (
            <div className="whisk-purpose-drag" style={{ height: titlebarHeight }} />
          )}
          <div className="whisk-purpose-brief">
            <button type="button" className="whisk-purpose-quiet" onClick={handleBack}>
              <ArrowLeft size={14} /> Start
            </button>
            <Dialog.Title className="whisk-sr-only">Write with purpose</Dialog.Title>
            <p className="whisk-purpose-sentence" aria-label="Your brief">
              I am trying to {slot(1, aim)} for {slot(2, reader)} on {slot(3, where)} so that{" "}
              {slot(4, outcome)}.
            </p>
            <button type="button" className="whisk-purpose-quiet" onClick={onSkip}>
              Skip to writing
            </button>
          </div>
          <div className="whisk-purpose-main">
            <div className="whisk-purpose-ask-pane">
              <div className="whisk-purpose-step" key={step}>
                <span className="whisk-eyebrow">{STEPS[step - 1]}</span>
                {panel}
                {nav(step === 6)}
              </div>
            </div>
            <aside
              className="whisk-purpose-stage"
              data-place={linkedIn ? "linkedin" : place === "page" && step >= 3 ? "page" : "none"}
              aria-hidden="true"
            >
              <div className="whisk-purpose-notes">
                {showReader && readerShort && (
                  <span className="whisk-purpose-reader">
                    <span className="whisk-purpose-faces">
                      <i />
                      <i />
                      <i />
                    </span>
                    <span>
                      <b>{readerShort[0]!.toUpperCase() + readerShort.slice(1)}</b>
                      <small>
                        {[
                          FAMILIARITY.find(
                            ([value]) => value === document.purpose?.familiarity,
                          )?.[1],
                          ATTENTION.find(([value]) => value === document.purpose?.attention)?.[1],
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </small>
                    </span>
                  </span>
                )}
                {step >= 5 &&
                  answers.slice(0, 2).map((answer) => (
                    <span className="whisk-purpose-material" key={answer}>
                      <small>Material</small>
                      {answer.length > 70 ? `${answer.slice(0, 68)}…` : answer}
                    </span>
                  ))}
              </div>
              <div className="whisk-purpose-preview">
                {linkedIn ? (
                  <div className="whisk-purpose-author">
                    <span />
                    <span>
                      <b>{profile.name || "You"}</b>
                      <small>{profile.headline || "Your LinkedIn headline"}</small>
                    </span>
                  </div>
                ) : (
                  <div className="whisk-purpose-title">{writingHeadline(document)}</div>
                )}
                {((showReader && readerShort) || selectedSeries) && (
                  <div className="whisk-purpose-tags">
                    {selectedSeries && (
                      <span>
                        {selectedSeries.name || "Series"} · #{selectedEpisode}
                      </span>
                    )}
                    {showReader && readerShort && <span>For {readerShort}</span>}
                    {(step >= 3 || hasSeries) && where && (
                      <span data-tone="blue">
                        {place === "linkedin"
                          ? "LinkedIn"
                          : place === "page"
                            ? "Page"
                            : "Undecided"}
                      </span>
                    )}
                  </div>
                )}
                {step <= 2 && aim && (
                  <p className="whisk-purpose-aim">
                    <small>I am trying to</small>
                    {aim}
                  </p>
                )}
                {step < 6 ? (
                  <>
                    <div className="whisk-purpose-bars">
                      <i />
                      <i />
                      <i />
                    </div>
                    {linkedIn && <div className="whisk-purpose-fold">see more</div>}
                    <div className="whisk-purpose-bars">
                      <i />
                      <i />
                      <i />
                      <i />
                    </div>
                    {showOutcome && outcome && (
                      <p className="whisk-purpose-ends">
                        <b>Ends with:</b> {outcome}
                      </p>
                    )}
                  </>
                ) : (
                  kept
                    .filter(
                      (section) => !(linkedIn && /^first comment$/iu.test(section.heading.trim())),
                    )
                    .map((section, index) => (
                      <div key={section.id}>
                        <p className="whisk-purpose-line">
                          <small>{section.heading}</small>
                          {section.body}
                        </p>
                        {linkedIn && index === 0 && (
                          <div className="whisk-purpose-fold">see more</div>
                        )}
                      </div>
                    ))
                )}
                {linkedIn && showOutcome && (
                  <div className="whisk-purpose-comment">
                    <span />
                    <span>First comment · your link</span>
                  </div>
                )}
              </div>
              <p className="whisk-purpose-caption">
                {step === 3 && place === "page"
                  ? "A page is read in full. There is room for a real opening."
                  : CAPTIONS[step]}
              </p>
            </aside>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
