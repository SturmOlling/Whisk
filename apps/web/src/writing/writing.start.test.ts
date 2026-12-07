import { expect, it } from "vite-plus/test";
import {
  assistanceSource,
  newWritingWorkspace,
  decodeWritingDocument,
  decodeWritingWorkspace,
  newStandaloneProject,
  newWritingDocument,
  writingAssistantPrompt,
  writingBrief,
  writingPublishDestination,
} from "./writing.logic";
import { DEFAULT_LINKEDIN_POST } from "./writing.linkedin";
import { SERIES_POST_FORMAT } from "./writing.publish";
import {
  applySeriesToPurposeDocument,
  availablePurposeSeries,
  blankDocument,
  briefOutline,
  commitPurposeSeries,
  nextPurposeStep,
  relativeTime,
  resumableDocuments,
  resumeStatus,
  resumeWhere,
  seriesPurposeDefaults,
  whereYouStopped,
  withoutLead,
} from "./writing.start";

it("lists only drafts with content, newest first, and skips blank Untitled documents", () => {
  const workspace = newWritingWorkspace();
  const projectId = workspace.projects[0]!.id;
  const blank = workspace.documents[0]!;
  const older = {
    ...newWritingDocument(projectId),
    id: "older",
    title: "Older",
    text: "First line.",
    updatedAt: "2026-01-01T10:00:00.000Z",
  };
  const newer = {
    ...newWritingDocument(projectId),
    id: "newer",
    title: "Newer",
    text: "Second line.",
    updatedAt: "2026-06-01T10:00:00.000Z",
  };
  expect(resumableDocuments({ documents: [blank] })).toEqual([]);
  expect(
    resumableDocuments({ documents: [blank, older, newer] }, 5).map((item) => item.id),
  ).toEqual(["newer", "older"]);
  expect(
    resumableDocuments({ documents: [blank, older, newer] }, 1).map((item) => item.id),
  ).toEqual(["newer"]);
});

it("reuses an existing blank standalone document instead of piling up Untitled drafts", () => {
  const standalone = newStandaloneProject();
  const folderProject = { id: "proj", name: "Book", folder: null };
  const filedBlank = newWritingDocument(folderProject.id);
  const draftBlank = newWritingDocument(standalone.id);
  const written = { ...newWritingDocument(standalone.id), text: "Already started" };

  expect(
    blankDocument({
      projects: [standalone, folderProject],
      documents: [filedBlank, written, draftBlank],
      activeDocumentId: written.id,
    })?.id,
  ).toBe(draftBlank.id);

  expect(
    blankDocument({
      projects: [standalone, folderProject],
      documents: [filedBlank, written],
      activeDocumentId: written.id,
    }),
  ).toBeUndefined();
});

it("finds where the author stopped and flags unfinished sentences", () => {
  expect(whereYouStopped({ text: "" })).toBeNull();
  expect(whereYouStopped({ text: "   \n  " })).toBeNull();
  expect(whereYouStopped({ text: "First line.\nOne sentence. Still writing this part" })).toEqual({
    before: "One sentence.",
    last: "Still writing this part",
    midSentence: true,
  });
  expect(whereYouStopped({ text: "Done with a quote.”" })).toEqual({
    before: "",
    last: "Done with a quote.”",
    midSentence: false,
  });
});

it("summarises what a draft is waiting on and where it is going", () => {
  const draft = {
    ...newWritingDocument("p"),
    text: "Three short words",
    publishDestination: "linkedin" as const,
    linkedInPost: { ...DEFAULT_LINKEDIN_POST, active: true },
    todos: [
      { id: "t1", text: "Open", done: false, annotationId: null },
      { id: "t2", text: "Done", done: true, annotationId: null },
    ],
    annotations: [
      {
        id: "a1",
        kind: "unclear" as const,
        quote: "short",
        prefix: "",
        suffix: "",
        start: 6,
        note: "Check",
        destination: "agent" as const,
        resolved: false,
        reply: { text: "Try concise.", source: "s" },
        createdAt: "2026-01-01T00:00:00.000Z",
      },
      {
        id: "a2",
        kind: "unclear" as const,
        quote: "words",
        prefix: "",
        suffix: "",
        start: 12,
        note: "Resolved",
        destination: "note" as const,
        resolved: true,
        reply: null,
        createdAt: "2026-01-01T00:00:00.000Z",
      },
    ],
  };

  expect(resumeStatus(draft)).toEqual([
    { label: "1 agent reply", tone: "blue" },
    { label: "1 unclear passage", tone: "amber" },
    { label: "1 todo", tone: "green" },
  ]);
  expect(resumeWhere(draft)).toBe("LinkedIn · 3 words");
  expect(resumeWhere(newWritingDocument("p"))).toBe("No words yet");
});

it("formats relative timestamps across scales", () => {
  const now = Date.parse("2026-06-15T12:00:00.000Z");
  expect(relativeTime("2026-06-15T11:59:45.000Z", now)).toBe("just now");
  expect(relativeTime("2026-06-15T11:45:00.000Z", now)).toBe("15 min ago");
  expect(relativeTime("2026-06-15T09:00:00.000Z", now)).toBe("3 h ago");
  expect(relativeTime("2026-06-14T12:00:00.000Z", now)).toBe("yesterday");
  expect(relativeTime("2026-06-10T12:00:00.000Z", now)).toBe("5 days ago");
  expect(relativeTime("2026-05-20T12:00:00.000Z", now)).toBe("4 weeks ago");
});

it("drops repeated leading phrases from brief inputs", () => {
  expect(withoutLead("I am trying to explain the plan", "trying")).toBe("explain the plan");
  expect(withoutLead("I’m trying to share a story", "trying")).toBe("share a story");
  expect(withoutLead("Trying to launch", "trying")).toBe("launch");
  expect(withoutLead("so that they book a call", "so-that")).toBe("they book a call");
});

it("builds a fallback brief outline tailored to LinkedIn vs a general page", () => {
  const base = {
    ...newWritingDocument("p"),
    context: "I am trying to announce the course",
    design: { ...newWritingDocument("p").design, audience: "engineering leads and founders" },
    purpose: { outcome: "so that they sign up" },
    assistance: {
      outline: [],
      questions: ["What changed?", "Why now?"],
      source: "s",
      generatedAt: "2026-06-01T00:00:00.000Z",
    },
    answers: {
      "What changed?": "Teams cut review time in half.",
      "Why now?": "Cohort opens Monday.",
    },
  };

  const linkedIn = briefOutline({
    ...base,
    publishDestination: "linkedin",
    linkedInPost: { ...DEFAULT_LINKEDIN_POST, active: true },
  });
  expect(linkedIn.map((item) => item.heading)).toEqual([
    "Hook",
    "The point",
    "Proof",
    "Why now",
    "The ask",
    "First comment",
  ]);
  expect(linkedIn[0]!.body).toContain("engineering leads");
  expect(linkedIn[1]!.body).toBe("Announce the course, said plainly.");
  expect(linkedIn[2]!.body).toContain("Teams cut review time in half.");
  expect(linkedIn[4]!.body).toBe("Ask for it: they sign up.");

  const page = briefOutline(base);
  expect(page.map((item) => item.heading)).toEqual([
    "Opening",
    "The point",
    "Proof",
    "Why now",
    "Close",
  ]);
  expect(page[4]!.body).toBe("End so that they sign up.");
});

it("keeps Publish destination undecided when Write with purpose has not chosen a place", () => {
  const draft = newWritingDocument("p");
  const withAudience = {
    ...draft,
    purpose: { outcome: "" },
    design: { ...draft.design, audience: "hiring managers" },
  };
  expect(writingPublishDestination(withAudience)).toBeNull();
  expect(
    writingPublishDestination({
      ...withAudience,
      linkedInPost: { ...DEFAULT_LINKEDIN_POST, active: false },
    }),
  ).toBeNull();
  expect(writingPublishDestination({ ...withAudience, publishDestination: "page" })).toBe("page");
  expect(
    writingPublishDestination({
      ...withAudience,
      publishDestination: "linkedin",
      linkedInPost: { ...DEFAULT_LINKEDIN_POST, active: true },
    }),
  ).toBe("linkedin");
});

it("round-trips purpose and showStart through storage schemas and feeds brief into agent prompts", () => {
  const workspace = newWritingWorkspace();
  const doc = {
    ...workspace.documents[0]!,
    context: "Explain our new release",
    design: { ...workspace.documents[0]!.design, audience: "product teams" },
    purpose: {
      outcome: "they try it",
      familiarity: "knows-of" as const,
      attention: "glance" as const,
    },
    publishDestination: "linkedin" as const,
    linkedInPost: { ...DEFAULT_LINKEDIN_POST, active: true },
  };
  const restoredDoc = decodeWritingDocument(JSON.stringify(doc));
  expect(restoredDoc.purpose).toEqual(doc.purpose);
  expect(() =>
    decodeWritingDocument(
      JSON.stringify({ ...doc, purpose: { outcome: "ok", familiarity: "invalid" } }),
    ),
  ).toThrow();

  const restoredWorkspace = decodeWritingWorkspace(
    JSON.stringify({
      ...workspace,
      documents: [doc],
      preferences: { ...workspace.preferences, showStart: false },
    }),
  );
  expect(restoredWorkspace.preferences.showStart).toBe(false);

  expect(writingBrief(doc)).toEqual({
    tryingTo: "Explain our new release",
    soThat: "they try it",
    reader: "product teams",
    readerKnowsAuthor: "knows of the author",
    readerAttention: "gives it a glance while scrolling",
    where: "LinkedIn post",
  });
  expect(assistanceSource(doc)).not.toBe(
    assistanceSource({ ...doc, purpose: { ...doc.purpose, outcome: "something else" } }),
  );

  const questionsPrompt = writingAssistantPrompt(doc, "questions");
  expect(questionsPrompt).toContain("Ask exactly 3 short, specific, optional questions");
  expect(questionsPrompt).toContain('"soThat":"they try it"');

  const outlinePrompt = writingAssistantPrompt(doc, "outline");
  expect(outlinePrompt).toContain('before "see more"');
  expect(outlinePrompt).toContain("First comment");
});

it("pre-fills Write with purpose from a chosen series and commits project + episode on finish", () => {
  const standalone = newStandaloneProject();
  const seriesProject = { id: "proj-series", name: "Bliv forfremmet", folder: null };
  const otherProject = { id: "proj-other", name: "Other", folder: null };
  const series = {
    id: "ser-1",
    projectId: seriesProject.id,
    name: "Bliv forfremmet",
    formatId: SERIES_POST_FORMAT.id,
    total: 10,
    current: 3,
    images: {},
  };
  const episode3 = {
    ...newWritingDocument(seriesProject.id),
    id: "ep-3",
    title: "Day 3",
    text: "Published day 3.",
    design: {
      ...newWritingDocument(seriesProject.id).design,
      audience: "non-tech middle managers",
      destination: "LinkedIn post",
      instructions: "Plain Danish, no Unicode fonts.",
    },
    purpose: {
      outcome: "they play the game",
      familiarity: "stranger" as const,
      attention: "glance" as const,
    },
    publishDestination: "linkedin" as const,
    linkedInPost: {
      ...DEFAULT_LINKEDIN_POST,
      active: true,
      formatId: SERIES_POST_FORMAT.id,
      seriesId: series.id,
      episode: 3,
      slots: SERIES_POST_FORMAT.slots,
      slotText: { hook: "Old hook" },
      firstComment: "Custom day 3 comment",
    },
  };
  const blank = newWritingDocument(standalone.id);
  const filedElsewhere = { ...newWritingDocument(otherProject.id), fileName: "Note.md" };
  const workspace = {
    ...newWritingWorkspace(),
    projects: [standalone, seriesProject, otherProject],
    documents: [blank, episode3, filedElsewhere],
    series: [series],
    activeDocumentId: blank.id,
  };

  expect(availablePurposeSeries(workspace, blank).map((item) => item.id)).toEqual([series.id]);
  expect(availablePurposeSeries(workspace, filedElsewhere)).toEqual([]);

  // Falls back to episode slots even when the format isn't loaded in the kit yet.
  const defaults = seriesPurposeDefaults(series, workspace.documents, undefined, blank);
  expect(defaults).toMatchObject({
    episode: 4,
    audience: "non-tech middle managers",
    instructions: "Plain Danish, no Unicode fonts.",
    outcome: "they play the game",
    familiarity: "stranger",
    attention: "glance",
    prefilled: ["reader", "place", "outcome"],
  });
  expect(defaults.slots.length).toBe(SERIES_POST_FORMAT.slots.length);

  // Applying keeps projectId on standalone while setting contextProjectId for agent context.
  const prepared = applySeriesToPurposeDocument(
    { ...blank, context: "Share a real IC dilemma" },
    series,
    defaults,
  );
  expect(prepared.projectId).toBe(standalone.id);
  expect(prepared.contextProjectId).toBe(seriesProject.id);
  expect(prepared.context).toBe("Share a real IC dilemma");
  expect(prepared.publishDestination).toBe("linkedin");
  expect(prepared.linkedInPost?.seriesId).toBe(series.id);
  expect(prepared.linkedInPost?.episode).toBe(4);
  expect(prepared.linkedInPost?.slotText).toEqual({});
  expect(prepared.linkedInPost?.firstComment).toBeUndefined();

  // Smart step skipping jumps straight to Sharpen when Reader, Place, and Outcome are filled.
  expect(nextPurposeStep(1, true, { reader: true, place: true, outcome: true })).toBe(5);
  expect(nextPurposeStep(1, true, { reader: true, place: true, outcome: false })).toBe(4);
  expect(nextPurposeStep(1, true, { reader: false, place: true, outcome: true })).toBe(2);
  expect(nextPurposeStep(1, false, { reader: true, place: true, outcome: true })).toBe(2);

  // Finishing commits the standalone draft into the series project and advances series.current.
  const committed = commitPurposeSeries(
    {
      ...workspace,
      documents: workspace.documents.map((item) => (item.id === blank.id ? prepared : item)),
    },
    blank.id,
  );
  const moved = committed.documents.find((item) => item.id === blank.id)!;
  expect(moved.projectId).toBe(seriesProject.id);
  expect(moved.contextProjectId).toBeUndefined();
  expect(committed.series?.[0]?.current).toBe(4);
});
