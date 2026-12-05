import { expect, it } from "vite-plus/test";
import { EnvironmentId, MessageId, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import {
  applyWritingConversationActions,
  prepareWritingTurn,
  readWritingConversationReply,
  readWritingTurnDraft,
} from "./writing.conversation";
import {
  newWritingAnnotation,
  newWritingDocument,
  newWritingWorkspace,
  plainWritingBlocks,
  type WritingDocument,
} from "./writing.logic";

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
