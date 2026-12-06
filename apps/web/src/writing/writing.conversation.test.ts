import { expect, it } from "vite-plus/test";
import { EnvironmentId, MessageId, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import {
  applyWritingConversationActions,
  prepareWritingTurn,
  readWritingConversationReply,
  readWritingTurnDraft,
  writingActionProblem,
} from "./writing.conversation";
import {
  newWritingAnnotation,
  newWritingDocument,
  newWritingWorkspace,
  plainWritingBlocks,
  type WritingDocument,
} from "./writing.logic";
import { DEFAULT_LINKEDIN_POST } from "./writing.linkedin";
import { SERIES_POST_FORMAT, applyLinkedInFormat, editLinkedInSlot } from "./writing.publish";

it("includes project drafts, a revision, and current todos without sending private notes", () => {
  const workspace = newWritingWorkspace();
  const project = { id: "essay", name: "Essays", folder: null };
  const original = {
    ...workspace.documents[0]!,
    contextProjectId: project.id,
    text: "The current draft.",
    revisions: [
      {
        id: "early",
        name: "First draft",
        createdAt: "2026-01-01",
        title: "",
        blocks: plainWritingBlocks("The old ending."),
      },
    ],
    annotations: [
      newWritingAnnotation("The current draft.", 0, 3, "comment", "Personal and private", "note"),
    ],
  };
  const sibling = { ...newWritingDocument(project.id), text: "Background from the project" };
  const unrelated = {
    ...newWritingDocument(workspace.projects[0]!.id),
    text: "Unrelated standalone draft",
  };
  const { turn, prompt } = prepareWritingTurn(
    MessageId.make("message"),
    original,
    {
      ...workspace,
      projects: [...workspace.projects, project],
      documents: [original, sibling, unrelated],
    },
    { text: "Compare this ending", revisionId: "early" },
  );
  expect(turn.revisionId).toBe("early");
  expect(readWritingTurnDraft(prompt)).toBe("The current draft.");
  expect(prompt).toContain("The old ending.");
  expect(prompt).toContain("Background from the project");
  expect(prompt).not.toContain("Personal and private");
  expect(prompt).not.toContain("Unrelated standalone draft");
});

it("applies review actions once, checks todo state, and reanchors only unchanged passages", () => {
  const workspace = newWritingWorkspace();
  const text =
    "An unchanged opening has a distinctive passage that needs a little more thought. This ending is the original one.";
  const original = {
    ...workspace.documents[0]!,
    text,
    blocks: plainWritingBlocks(text),
    todos: [
      { id: "done", text: "Write intro", done: false, annotationId: null },
      { id: "changed", text: "Read paper", done: false, annotationId: null },
    ],
  };
  const { turn, prompt } = prepareWritingTurn(MessageId.make("message"), original, workspace, {
    text: "Review this",
  });
  const current: WritingDocument = {
    ...original,
    text: text.replace("the original one", "coherent and revised"),
    todos: [original.todos[0]!, { ...original.todos[1]!, text: "Read two papers" }],
    conversation: {
      environmentId: EnvironmentId.make("environment"),
      threadId: ThreadId.make("thread"),
      modelSelection: { instanceId: ProviderInstanceId.make("test"), model: "test" },
      turns: [turn],
    },
  };
  const { actions } = readWritingConversationReply(
    JSON.stringify({
      reply: "A few changes",
      actions: [
        {
          kind: "add_annotation",
          quote: "a distinctive passage",
          highlight: "unclear",
          note: "Be specific.",
        },
        { kind: "add_todo", text: "Add evidence" },
        { kind: "set_todo_done", todoId: "done", done: true },
        { kind: "set_todo_done", todoId: "changed", done: true },
        {
          kind: "add_annotation",
          quote: "the original one",
          highlight: "comment",
          note: "Replace this.",
        },
        { kind: "replace_body", text: "Unrequested rewrite" },
      ],
    }),
  );
  const updated = applyWritingConversationActions(
    current,
    turn.id,
    actions,
    readWritingTurnDraft(prompt),
  );
  expect(updated.text).toBe(current.text);
  expect(updated.annotations.map((annotation) => annotation.quote)).toEqual([
    "a distinctive passage",
  ]);
  expect(updated.todos.map(({ text, done }) => [text, done])).toEqual([
    ["Write intro", true],
    ["Read two papers", false],
    ["Add evidence", false],
  ]);
  expect(updated.conversation?.turns[0]?.applied.map(({ index }) => index)).toEqual([0, 1, 2]);
  expect(
    applyWritingConversationActions(updated, turn.id, actions, readWritingTurnDraft(prompt)),
  ).toBe(updated);
});

it("sends selected Publish context and applies replace_text and set_face only while quotes match", () => {
  const workspace = newWritingWorkspace();
  const series = { name: "Launch diary", total: 10, images: {} };
  const linkedInPost = editLinkedInSlot(
    applyLinkedInFormat(DEFAULT_LINKEDIN_POST, SERIES_POST_FORMAT, {
      seriesId: "series-1",
      episode: 2,
    }),
    "hook",
    "Most players finished the game to the very end.",
    "",
  );
  const original: WritingDocument = {
    ...workspace.documents[0]!,
    text: "Keep this bold word and replace the old ending here.",
    blocks: [
      {
        kind: "paragraph",
        text: "Keep this bold word and replace the old ending here.",
        marks: [
          { start: 10, end: 14, bold: true, italic: false },
          { start: 47, end: 51, bold: false, italic: true },
        ],
      },
    ],
    publishDestination: "linkedin",
    linkedInPost,
  };
  const { turn, prompt } = prepareWritingTurn(MessageId.make("m-pub"), original, workspace, {
    text: "Tighten for phone",
    publish: {
      post: "Full post",
      body: original.text,
      comment: "┏━━ Launch diary\n┃\n┃ Links and notes\n┃\n┗━━ 02 of 10 ▰▰▱▱▱▱▱▱▱▱",
      style: "Short sentences.",
      extraContext: "44% dropped in Q1",
    },
  });
  expect(prompt).toContain("replace_text");
  expect(prompt).toContain("set_face");
  expect(prompt).toContain("44% dropped in Q1");
  expect(prompt).toContain("Short sentences.");

  // Omitting post/body from publish context hides draft text from the prompt.
  const withoutPost = prepareWritingTurn(MessageId.make("m-no-post"), original, workspace, {
    text: "Check comment only",
    publish: { comment: "Only comment" },
  });
  expect(withoutPost.prompt).not.toContain("Keep this bold word");
  expect(withoutPost.prompt).toContain("Only comment");

  const withConversation: WritingDocument = {
    ...original,
    conversation: {
      environmentId: EnvironmentId.make("environment"),
      threadId: ThreadId.make("thread"),
      modelSelection: { instanceId: ProviderInstanceId.make("test"), model: "test" },
      turns: [turn],
    },
  };
  const parsed = readWritingConversationReply(
    JSON.stringify({
      reply: "Three fixes.",
      actions: [
        {
          kind: "replace_text",
          target: "hook",
          quote: "the game to the very end",
          replacement: "it",
          reason: "Fits above the fold on phone",
        },
        {
          kind: "replace_text",
          target: "post",
          quote: "the old ending",
          replacement: "the crisp ending",
          reason: "Tighter wording",
        },
        {
          kind: "replace_text",
          target: "comment",
          quote: "Links and notes",
          replacement: "Play the game",
          reason: "Clearer CTA",
        },
        {
          kind: "set_face",
          face: "(o_O)",
          reason: "Numbers are mixed",
        },
      ],
    }),
  );
  expect(parsed.actions).toHaveLength(4);

  const applied = applyWritingConversationActions(
    withConversation,
    turn.id,
    parsed.actions,
    undefined,
    series,
  );
  expect(applied.linkedInPost?.slotText?.hook).toBe("Most players finished it.");
  expect(applied.text).toBe("Keep this bold word and replace the crisp ending here.");
  // Marks before and after the replacement stay aligned with their words.
  expect(applied.blocks[0]?.marks).toEqual([
    { start: 10, end: 14, bold: true, italic: false },
    { start: 49, end: 53, bold: false, italic: true },
  ]);
  expect(applied.linkedInPost?.firstComment).toContain("Play the game");
  expect(applied.linkedInPost?.face).toBe("(o_O)");

  // Editing the target makes a quote stale and refuses to apply it.
  const staleDoc: WritingDocument = {
    ...withConversation,
    text: "Completely rewritten body.",
    blocks: plainWritingBlocks("Completely rewritten body."),
  };
  const bodyAction = parsed.actions[1]!;
  expect(
    writingActionProblem(staleDoc, turn, bodyAction.action, turn.source, undefined, series),
  ).toMatch(/changed/i);
  expect(applyWritingConversationActions(staleDoc, turn.id, [bodyAction], undefined, series)).toBe(
    staleDoc,
  );
});
