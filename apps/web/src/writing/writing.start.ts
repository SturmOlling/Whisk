import {
  hasWritingContent,
  writingPublishDestination,
  type WritingAssistance,
  type WritingDocument,
  type WritingWorkspaceState,
} from "./writing.logic";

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
