import {
  hasWritingContent,
  writingPublishDestination,
  type WritingAssistance,
  type WritingDocument,
  type WritingMessagePurpose,
  type WritingSeries,
  type WritingWorkspaceState,
} from "./writing.logic";
import { DEFAULT_LINKEDIN_POST, LINKEDIN_MAX_EPISODE, type LinkedInSlot } from "./writing.linkedin";
import { normalizeSlots, type LinkedInFormat } from "./writing.publish";

type Passage = WritingAssistance["outline"][number];

/** Drafts worth resuming, newest first. Empty Untitled documents never count. */
export function resumableDocuments(
  workspace: Pick<WritingWorkspaceState, "documents">,
  limit = 5,
): WritingDocument[] {
  return workspace.documents
    .filter(hasWritingContent)
    .toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, limit);
}

/** An empty document "Just write" can reuse, so each launch does not leave another Untitled. */
export function blankDocument(
  workspace: Pick<WritingWorkspaceState, "documents" | "projects" | "activeDocumentId">,
): WritingDocument | undefined {
  const blank = (document: WritingDocument) =>
    !hasWritingContent(document) &&
    workspace.projects.some((project) => project.id === document.projectId && project.standalone);
  const active = workspace.documents.find((item) => item.id === workspace.activeDocumentId);
  return active && blank(active) ? active : workspace.documents.find(blank);
}

/** The last line the author wrote, and whether they stopped in the middle of a sentence. */
export function whereYouStopped(
  document: Pick<WritingDocument, "text">,
): { before: string; last: string; midSentence: boolean } | null {
  const line = document.text
    .split("\n")
    .map((item) => item.trim())
    .findLast(Boolean);
  if (!line) return null;
  const sentences = line.match(/[^.!?…]+(?:[.!?…]+["”’)\]]*|$)\s*/gu) ?? [line];
  const last = sentences.at(-1)!.trim();
  const before = line.slice(0, line.length - sentences.at(-1)!.length).trim();
  return {
    before: before.length > 110 ? `…${before.slice(-110).trimStart()}` : before,
    last: last.length > 220 ? `…${last.slice(-220).trimStart()}` : last,
    midSentence: !/[.!?…:]["”’)\]]*$/u.test(line),
  };
}

export interface ResumeStatus {
  readonly label: string;
  readonly tone: "green" | "blue" | "amber";
}

/** What a draft is waiting on, in the order an author would want to know it. */
export function resumeStatus(document: WritingDocument): ResumeStatus[] {
  const open = document.annotations.filter((item) => !item.resolved);
  const replies = open.filter((item) => item.reply).length;
  const unclear = open.filter((item) => item.kind === "unclear").length;
  const todos = document.todos.filter((item) => !item.done).length;
  return [
    ...(replies
      ? [{ label: plural(replies, "agent reply", "agent replies"), tone: "blue" as const }]
      : []),
    ...(unclear
      ? [{ label: plural(unclear, "unclear passage", "unclear passages"), tone: "amber" as const }]
      : []),
    ...(todos ? [{ label: plural(todos, "todo", "todos"), tone: "green" as const }] : []),
  ];
}

export function resumeWhere(document: WritingDocument): string {
  const destination = writingPublishDestination(document);
  const words = document.text.trim() ? document.text.trim().split(/\s+/u).length : 0;
  return [
    destination === "linkedin" ? "LinkedIn" : null,
    words ? plural(words, "word", "words") : "No words yet",
  ]
    .filter(Boolean)
    .join(" · ");
}

const plural = (count: number, one: string, many: string) =>
  `${count.toLocaleString("en")} ${count === 1 ? one : many}`;

export function relativeTime(iso: string, now = Date.now()): string {
  const minutes = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
  if (!Number.isFinite(minutes) || minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  if (days < 14) return days === 1 ? "yesterday" : `${days} days ago`;
  const weeks = Math.round(days / 7);
  if (weeks < 9) return `${weeks} weeks ago`;
  return new Date(iso).toLocaleDateString("en", { day: "numeric", month: "short" });
}

/** The brief's own labels already say "I am trying to" and "so that"; drop them if typed again. */
export function withoutLead(value: string, lead: "trying" | "so-that"): string {
  const pattern =
    lead === "trying" ? /^\s*(?:i\s+am\s+|i[’']m\s+)?trying\s+to\s+/iu : /^\s*so\s+that\s+/iu;
  return value.replace(pattern, "");
}

const sentence = (value: string) => {
  const text = value.trim().replace(/[.\s]+$/u, "");
  return text ? `${text[0]!.toUpperCase()}${text.slice(1)}` : "";
};

/**
 * A shape to write into, built from the brief alone so it works without an agent.
 * Bodies say what each passage could do; they are suggestions, never the author's text.
 */
export function briefOutline(document: WritingDocument): Passage[] {
  const reader = document.design.audience.trim().split(/\s+and\s+|,\s*/u)[0] || "your reader";
  const aim = sentence(withoutLead(document.context, "trying"));
  const outcome = withoutLead(document.purpose?.outcome ?? "", "so-that")
    .trim()
    .replace(/[.\s]+$/u, "");
  const answered = (document.assistance?.questions ?? [])
    .map((question) => document.answers[question]?.trim() ?? "")
    .filter(Boolean);
  const point = {
    heading: "The point",
    body: aim ? `${aim}, said plainly.` : "What you want to say, said plainly.",
  };
  const proof = {
    heading: "Proof",
    body: answered[0]
      ? `From your answer: ${answered[0]}`
      : `One example ${reader} will recognise: a story, a number, a before and after.`,
  };
  const passages: Passage[] =
    writingPublishDestination(document) === "linkedin"
      ? [
          {
            heading: "Hook",
            body: `One line that makes ${reader} stop scrolling. It has to land before “see more”.`,
          },
          point,
          proof,
          ...(answered[1]
            ? [{ heading: "Why now", body: `From your answer: ${answered[1]}` }]
            : []),
          {
            heading: "The ask",
            body: outcome ? `Ask for it: ${outcome}.` : "Say what you want them to do.",
          },
          { heading: "First comment", body: "The link goes here, so the post is not buried." },
        ]
      : [
          { heading: "Opening", body: `Start where ${reader} already is.` },
          point,
          proof,
          ...(answered[1]
            ? [{ heading: "Why now", body: `From your answer: ${answered[1]}` }]
            : []),
          {
            heading: "Close",
            body: outcome ? `End so that ${outcome}.` : "End with what you want them to take away.",
          },
        ];
  return passages.map((passage) => ({ ...passage, body: passage.body.slice(0, 2_000) }));
}

export interface SeriesPurposeDefaults {
  readonly episode: number;
  readonly audience: string;
  readonly instructions: string;
  readonly outcome: string;
  readonly familiarity?: WritingMessagePurpose["familiarity"];
  readonly attention?: WritingMessagePurpose["attention"];
  readonly slots: readonly LinkedInSlot[];
  readonly prefilled: readonly ("reader" | "place" | "outcome")[];
}

/**
 * Series a Write with purpose draft can join: any series for an unfiled standalone draft, or
 * only the current project's series once a document belongs to a project.
 */
export function availablePurposeSeries(
  workspace: Pick<WritingWorkspaceState, "projects" | "series">,
  document: Pick<WritingDocument, "projectId" | "fileName">,
): readonly WritingSeries[] {
  const all = workspace.series ?? [];
  if (!all.length) return [];
  const standalone =
    document.fileName === null &&
    workspace.projects.some(
      (project) => project.id === document.projectId && Boolean(project.standalone),
    );
  return standalone ? all : all.filter((item) => item.projectId === document.projectId);
}

/**
 * Reads the stable parts of a series from its format and recent episodes so Write with purpose
 * can pre-fill Reader, Place, and Outcome while leaving Aim and the hook fresh.
 */
export function seriesPurposeDefaults(
  series: WritingSeries,
  documents: readonly WritingDocument[],
  format: LinkedInFormat | undefined,
  current?: Pick<WritingDocument, "id" | "linkedInPost"> | undefined,
): SeriesPurposeDefaults {
  const episodes = documents
    .filter((item) => item.id !== current?.id && item.linkedInPost?.seriesId === series.id)
    .toSorted(
      (a, b) =>
        (b.linkedInPost?.episode ?? 0) - (a.linkedInPost?.episode ?? 0) ||
        b.updatedAt.localeCompare(a.updatedAt),
    );
  const highest = Math.max(
    series.current,
    ...episodes.map((item) => item.linkedInPost?.episode ?? 0),
  );
  const episode =
    current?.linkedInPost?.seriesId === series.id && current.linkedInPost.episode !== undefined
      ? current.linkedInPost.episode
      : Math.min(LINKEDIN_MAX_EPISODE, highest + 1);
  const audience =
    episodes.find((item) => item.design.audience.trim())?.design.audience.trim() ?? "";
  const instructions =
    episodes.find((item) => item.design.instructions.trim())?.design.instructions.trim() ?? "";
  const outcome =
    episodes.find((item) => item.purpose?.outcome.trim())?.purpose?.outcome.trim() ?? "";
  const familiarity = episodes.find((item) => item.purpose?.familiarity)?.purpose?.familiarity;
  const attention = episodes.find((item) => item.purpose?.attention)?.purpose?.attention;
  const slots = normalizeSlots(
    format?.slots ??
      episodes.find((item) => item.linkedInPost?.slots?.length)?.linkedInPost?.slots ??
      [],
  );
  const prefilled: ("reader" | "place" | "outcome")[] = [
    ...(audience ? (["reader"] as const) : []),
    "place",
    ...(outcome ? (["outcome"] as const) : []),
  ];
  return {
    episode,
    audience,
    instructions,
    outcome,
    ...(familiarity ? { familiarity } : {}),
    ...(attention ? { attention } : {}),
    slots,
    prefilled,
  };
}

/**
 * Applies a series and its carried-over brief defaults to a document inside Write with purpose.
 * Keeps the document's projectId untouched until the flow finishes so browsing series never
 * writes an empty draft into a project folder.
 */
export function applySeriesToPurposeDocument(
  document: WritingDocument,
  series: WritingSeries,
  defaults: SeriesPurposeDefaults,
): WritingDocument {
  const existing = document.linkedInPost ?? DEFAULT_LINKEDIN_POST;
  const { firstComment: _comment, face: _face, ...baseLinkedIn } = existing;
  const sameProject = document.projectId === series.projectId;
  const { contextProjectId: _contextProjectId, ...rest } = document;
  return {
    ...rest,
    ...(sameProject ? {} : { contextProjectId: series.projectId }),
    publishDestination: "linkedin",
    design: {
      ...document.design,
      destination: "LinkedIn post",
      ...(defaults.audience ? { audience: defaults.audience } : {}),
      ...(defaults.instructions ? { instructions: defaults.instructions } : {}),
    },
    purpose: {
      outcome: defaults.outcome || document.purpose?.outcome || "",
      ...(defaults.familiarity
        ? { familiarity: defaults.familiarity }
        : document.purpose?.familiarity
          ? { familiarity: document.purpose.familiarity }
          : {}),
      ...(defaults.attention
        ? { attention: defaults.attention }
        : document.purpose?.attention
          ? { attention: document.purpose.attention }
          : {}),
    },
    linkedInPost: {
      ...baseLinkedIn,
      active: true,
      fields: [],
      slots: [...defaults.slots],
      formatId: series.formatId,
      seriesId: series.id,
      episode: defaults.episode,
      slotText: {},
    },
  };
}

/**
 * Commits a series chosen during Write with purpose: files an unfiled standalone draft into the
 * series' project and advances the series counter to the new episode.
 */
export function commitPurposeSeries(
  workspace: WritingWorkspaceState,
  documentId: string,
): WritingWorkspaceState {
  const document = workspace.documents.find((item) => item.id === documentId);
  const seriesId = document?.linkedInPost?.seriesId;
  if (!document || !seriesId) return workspace;
  const series = (workspace.series ?? []).find((item) => item.id === seriesId);
  if (!series) return workspace;
  const move =
    document.projectId !== series.projectId &&
    document.fileName === null &&
    workspace.projects.some(
      (project) => project.id === document.projectId && Boolean(project.standalone),
    );
  const episode = document.linkedInPost?.episode;
  const nextCurrent = episode === undefined ? series.current : Math.max(series.current, episode);
  if (!move && nextCurrent === series.current) return workspace;
  return {
    ...workspace,
    documents: move
      ? workspace.documents.map((item) => {
          if (item.id !== documentId) return item;
          const { contextProjectId: _context, ...rest } = item;
          return { ...rest, projectId: series.projectId };
        })
      : workspace.documents,
    series: (workspace.series ?? []).map((item) =>
      item.id === series.id ? { ...item, current: nextCurrent } : item,
    ),
  };
}

/**
 * Next step in Write with purpose. On Step 1 with a series chosen, skips over steps the series
 * already filled (Reader, Place, Outcome) so the author lands on the first unanswered question
 * or straight on Sharpen.
 */
export function nextPurposeStep(
  step: 1 | 2 | 3 | 4 | 5 | 6,
  hasSeries: boolean,
  filled: { readonly reader: boolean; readonly place: boolean; readonly outcome: boolean },
): 1 | 2 | 3 | 4 | 5 | 6 {
  if (step === 1 && hasSeries) {
    if (!filled.reader) return 2;
    if (!filled.place) return 3;
    if (!filled.outcome) return 4;
    return 5;
  }
  return Math.min(6, step + 1) as 1 | 2 | 3 | 4 | 5 | 6;
}
