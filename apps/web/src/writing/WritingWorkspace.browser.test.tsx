import { expect, it, vi } from "vite-plus/test";
import { page, userEvent, type Locator } from "vite-plus/test/browser";
import { act, fakeTimers, render, stubGlobal } from "../../test/render";
import { WritingWorkspace, type WritingAssistant } from "./WritingWorkspace";
import { APP_BUILD_TIME, APP_VERSION } from "../branding";
import {
  applyHighlightReply,
  assistanceSource,
  createWritingStore,
  documentMarkdown,
  newWritingAnnotation,
  plainWritingBlocks,
} from "./writing.logic";
import { createWritingFiles, type WritingFileApi } from "./writing.files";
import {
  EnvironmentId,
  MessageId,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import type { WritingFolderActions } from "./useWritingFiles";
import { prepareWritingTurn } from "./writing.conversation";
import "../index.css";

function folderActions(
  store: ReturnType<typeof createWritingStore>,
  storage: Pick<Storage, "getItem" | "setItem">,
) {
  const disk = new Map<string, string>();
  const environmentId = EnvironmentId.make("browser-writing-environment");
  const ensure = vi.fn<WritingFileApi["ensure"]>(async (_environmentId, path) => ({
    environmentId,
    path,
    projectId: ProjectId.make("browser-writing-folder"),
  }));
  const api: WritingFileApi = {
    ensure,
    list: async () => [],
    read: async (_folder, path) => disk.get(path) ?? null,
    write: async (_folder, path, contents, expected) => {
      if ((disk.get(path) ?? null) !== expected) throw new Error("Changed");
      disk.set(path, contents);
    },
  };
  const folders: WritingFolderActions = {
    files: createWritingFiles(store, api, storage),
    primaryId: environmentId,
    environments: [{ id: environmentId, label: "This Mac" }],
    browse: async () => ({
      parentPath: "/writing",
      entries: [{ name: "Documents", fullPath: "/writing/Documents" }],
    }),
    pickNativeFolder: null,
  };
  return { folders, disk, ensure };
}

function setup() {
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
  };
  const store = createWritingStore(storage);
  const assistant: WritingAssistant = {
    busy: false,
    available: false,
    label: "Connect an agent to get outlines and optional questions.",
    error: null,
    thread: null,
    generate: () => {},
    cancel: () => {},
  };
  return { store, storage, assistant };
}

async function typeBody(editor: Locator, text: string) {
  await page.elementLocator(editor.element().querySelector("p")!).click();
  await userEvent.keyboard(text);
}

it("opens a blank editor, uses its headline, and keeps revisions when filing the draft", async () => {
  await page.viewport(1440, 900);
  const { store, storage, assistant } = setup();
  store.update((state) => ({
    ...state,
    projects: [...state.projects, { id: "essays", name: "Essays", folder: null }],
  }));
  await using screen = await render(<WritingWorkspace store={store} assistant={assistant} />);
  const editor = screen.getByRole("textbox", { name: "Your writing" });
  await expect.element(editor).toHaveFocus();
  await userEvent.keyboard("A place to start{Enter}My first paragraph.");
  const initial = store.getSnapshot().workspace.documents[0]!;
  expect(initial.title).toBe("A place to start");
  expect(initial.text).toBe("My first paragraph.");
  await expect
    .element(
      screen
        .getByRole("navigation", { name: "Unfiled documents" })
        .getByRole("button", { name: "A place to start" }),
    )
    .toBeVisible();
  await screen.getByRole("combobox", { name: "Document project" }).selectOptions("essays");
  await expect
    .element(
      screen
        .getByRole("navigation", { name: "Writing projects" })
        .getByRole("button", { name: "A place to start" }),
    )
    .toBeVisible();
  expect(store.getSnapshot().workspace.documents[0]!.projectId).toBe(initial.projectId);
  expect(store.getSnapshot().workspace.activeDocumentId).toBe(initial.id);
  await screen.getByRole("button", { name: "Revision history", exact: true }).click();
  const history = page.getByRole("dialog", { name: "Revision history" });
  await history.getByRole("textbox", { name: "Revision name" }).fill("Before the rewrite");
  await history.getByRole("button", { name: "Mark revision" }).click();
  await history.getByRole("button", { name: "Close revision history" }).click();
  await act(() =>
    store.updateDocument(initial.id, (item) => ({ ...item, text: "A second version." })),
  );
  await screen.getByRole("button", { name: "Revision history", exact: true }).click();
  await history.getByRole("button", { name: "Restore as current draft" }).click();
  await expect
    .element(page.elementLocator(editor.element().querySelector("p")!))
    .toHaveTextContent("My first paragraph.");
  const saved = createWritingStore(storage).getSnapshot().workspace.documents[0]!;
  expect(saved.contextProjectId).toBe("essays");
  expect(saved.revisions?.map((item) => item.name)).toEqual([
    "Before the rewrite",
    "Before restoring Before the rewrite",
  ]);
});

it("applies an agent reply to the existing notes and todos after the author approves", async () => {
  await page.viewport(1440, 900);
  const { store, assistant } = setup();
  const id = store.getSnapshot().workspace.activeDocumentId;
  const text = "This passage needs more context.";
  store.updateDocument(id, (item) => ({
    ...item,
    text,
    todos: [{ id: "intro", text: "Write intro", done: false, annotationId: null }],
  }));
  const workspace = store.getSnapshot().workspace;
  const { turn } = prepareWritingTurn(
    MessageId.make("message"),
    workspace.documents[0]!,
    workspace,
    { text: "Review this and check off the intro." },
  );
  store.updateDocument(id, (item) => ({
    ...item,
    conversation: {
      environmentId: EnvironmentId.make("environment"),
      threadId: ThreadId.make("thread"),
      modelSelection: { instanceId: ProviderInstanceId.make("test"), model: "test" },
      turns: [turn],
    },
  }));
  await using screen = await render(
    <WritingWorkspace
      store={store}
      assistant={{
        ...assistant,
        conversation: {
          available: true,
          busy: false,
          error: null,
          thread: null,
          stop: () => {},
          send: async () => true,
          messages: [
            {
              turn,
              earlierDraft: text,
              status: "completed",
              streaming: false,
              text: JSON.stringify({
                reply: "The opening is in place.",
                actions: [
                  {
                    kind: "add_annotation",
                    quote: text,
                    highlight: "unclear",
                    note: "Add the missing source.",
                  },
                  { kind: "add_todo", text: "Find the source" },
                  { kind: "set_todo_done", todoId: "intro", done: true },
                ],
              }),
            },
          ],
        },
      }}
    />,
  );
  await screen.getByRole("button", { name: "Discuss document" }).click();
  await expect.element(screen.getByText("The opening is in place.")).toBeVisible();
  expect(store.getSnapshot().workspace.documents[0]!.todos[0]!.done).toBe(false);
  await screen.getByRole("button", { name: "Apply all" }).click();
  await screen
    .getByRole("group", { name: "Right pane" })
    .getByRole("button", { name: "Todos" })
    .click();
  await expect.element(screen.getByRole("checkbox", { name: "Write intro" })).toBeChecked();
  await expect.element(screen.getByRole("checkbox", { name: "Find the source" })).not.toBeChecked();
  await screen.getByRole("button", { name: "Review", exact: true }).click();
  await expect
    .element(screen.getByRole("button", { name: `Unclear highlight: ${text}` }))
    .toBeVisible();
  expect(store.getSnapshot().workspace.documents[0]!.text).toBe(text);
});

it("turns a selection into a private note, a linked todo, and a direct agent request without changing the draft", async () => {
  await page.viewport(1440, 900);
  const { store, storage, assistant } = setup();
  const generate = vi.fn<WritingAssistant["generate"]>();
  await using screen = await render(
    <WritingWorkspace store={store} assistant={{ ...assistant, available: true, generate }} />,
  );
  const editor = screen.getByRole("textbox", { name: "Your writing" });
  await typeBody(editor, "An opening worth thinking about.");
  expect(store.getSnapshot().workspace.documents[0]!.text).toBe("An opening worth thinking about.");
  const editorElement = editor.element();
  await screen.getByRole("button", { name: "Review", exact: true }).click();
  const review = screen.container.querySelector<HTMLElement>(".whisk-review-text")!;
  await act(() => {
    const range = window.document.createRange();
    range.selectNodeContents(review.querySelector("span")!);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    review.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
  });
  const actions = page.getByRole("toolbar", { name: "Highlight selection" });
  await actions.getByRole("button", { name: "Note", exact: true }).click();
  const dialog = screen.getByRole("form", { name: "About this passage" });
  await expect.element(dialog.getByRole("textbox", { name: "Note to self" })).toHaveFocus();
  await dialog
    .getByRole("textbox", { name: "Note to self" })
    .fill("Make the opening more concrete.");
  await dialog.getByRole("button", { name: "Save note", exact: true }).click();
  const document = store.getSnapshot().workspace.documents[0]!;
  expect(document.annotations[0]!.quote).toBe(document.text);
  expect(document.annotations[0]!.destination).toBe("note");
  expect(generate).not.toHaveBeenCalled();
  await screen.getByRole("button", { name: "Review", exact: true }).click();
  expect(screen.container.querySelector(".whisk-editor")).toBe(editorElement);
  await expect
    .element(
      screen.getByRole("button", { name: "Comment highlight: An opening worth thinking about." }),
    )
    .toBeVisible();
  await screen.getByRole("button", { name: "Add to todos", exact: true }).click();
  const todo = screen.getByRole("checkbox", { name: "Make the opening more concrete." });
  await expect.element(todo).not.toBeChecked();
  await todo.click();
  expect(store.getSnapshot().workspace.documents[0]!.annotations[0]!.resolved).toBe(true);
  await screen
    .getByRole("complementary", { name: "Context, todos, and notes" })
    .getByRole("button", { name: "Resolve with agent" })
    .click();
  await dialog
    .getByRole("textbox", { name: "Instruction to agent" })
    .fill("Suggest a clearer opening.");
  await dialog.getByRole("button", { name: "Send to agent", exact: true }).click();
  const latest = store.getSnapshot().workspace.documents[0]!;
  expect(generate).toHaveBeenCalledExactlyOnceWith(latest, store, {
    kind: "highlight",
    annotationId: latest.annotations[0]!.id,
  });
  expect(latest.text).toBe(document.text);
  await expect.element(page.getByRole("dialog", { name: "Agent settings" })).toBeVisible();
  await act(() =>
    store.updateDocument(latest.id, (current) =>
      applyHighlightReply(
        current,
        latest,
        latest.annotations[0]!.id,
        '{"reply":"Open with a concrete example."}',
      ),
    ),
  );
  await expect
    .element(
      page
        .getByRole("region", { name: "Highlight resolutions" })
        .getByText("Open with a concrete example."),
    )
    .toBeVisible();
  await page.getByRole("button", { name: "Close agent settings" }).click();
  await expect.element(screen.getByText("Open with a concrete example.").first()).toBeVisible();
  const restored = createWritingStore(storage).getSnapshot().workspace.documents[0]!;
  expect(restored.annotations[0]!.reply!.text).toBe("Open with a concrete example.");
  expect(restored.todos[0]!.done).toBe(true);
  expect(restored.text).toBe(document.text);
});

it("selects and marks Review text like the thesis reader, keeping Good and Unclear marks and editable comments", async () => {
  await page.viewport(1440, 900);
  const { store, assistant } = setup();
  store.updateDocument(store.getSnapshot().workspace.activeDocumentId, (document) => ({
    ...document,
    text: "A good line. A confusing line.",
  }));
  store.update((state) => ({ ...state, view: "review" }));
  await using screen = await render(<WritingWorkspace store={store} assistant={assistant} />);
  const text = screen.container.querySelector<HTMLElement>(".whisk-review-text")!;
  await screen.getByRole("button", { name: "Hide projects", exact: true }).click();
  // Select real rendered text; dispatch the pointer release that finishes a reader selection.
  await act(() => {
    const range = document.createRange();
    range.setStart(text.querySelector("span")!.firstChild!, 0);
    range.setEnd(text.querySelector("span")!.firstChild!, 12);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    text.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
  });
  const selectionToolbar = page.getByRole("toolbar", { name: "Highlight selection" });
  const selectedBounds = window.getSelection()!.getRangeAt(0).getBoundingClientRect();
  await expect
    .poll(() =>
      Math.abs(selectionToolbar.element().getBoundingClientRect().top - selectedBounds.bottom),
    )
    .toBeLessThan(30);
  await page.viewport(390, 844);
  await expect
    .poll(() => selectionToolbar.element().getBoundingClientRect().right)
    .toBeLessThanOrEqual(390);
  await expect
    .poll(() => selectionToolbar.element().getBoundingClientRect().left)
    .toBeGreaterThanOrEqual(0);
  await page.viewport(1440, 900);
  await page
    .getByRole("toolbar", { name: "Highlight selection" })
    .getByRole("button", { name: "Good", exact: true })
    .click();
  const mark = screen.getByRole("button", { name: "Good highlight: A good line." });
  await expect.element(mark).toBeVisible();
  await mark.click();
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  await screen.getByRole("button", { name: "Edit note", exact: true }).click();
  const dialog = screen.getByRole("form", { name: "About this passage" });
  await dialog.getByRole("combobox", { name: "Highlight type" }).selectOptions("unclear");
  await dialog.getByRole("textbox", { name: "Note to self" }).fill("Check this claim.");
  await dialog.getByRole("button", { name: "Save note", exact: true }).click();
  await expect
    .element(screen.getByRole("button", { name: "Unclear highlight: A good line." }))
    .toBeVisible();
  expect(store.getSnapshot().workspace.documents[0]!.annotations[0]!.note).toBe(
    "Check this claim.",
  );
});

it("swaps Designer for Notes in Review and scrolls between highlights and their notes", async () => {
  await page.viewport(1440, 900);
  const { store, assistant } = setup();
  const text = Array.from(
    { length: 60 },
    (_, index) => `Passage ${index} ${"has words to read. ".repeat(6)}`,
  ).join("\n");
  const quotes = Array.from({ length: 12 }, (_, index) => `Passage ${index * 5} `);
  store.updateDocument(store.getSnapshot().workspace.activeDocumentId, (document) => ({
    ...document,
    text,
    annotations: quotes
      .map((quote, index) => {
        const start = text.indexOf(quote);
        return newWritingAnnotation(
          text,
          start,
          start + quote.length,
          "comment",
          `Note ${index}`,
          "note",
        );
      })
      .reverse(),
  }));
  store.update((state) => ({ ...state, rightPanel: null }));
  await using screen = await render(<WritingWorkspace store={store} assistant={assistant} />);
  const inView = (element: Element, container: Element) => {
    const box = element.getBoundingClientRect();
    const view = container.getBoundingClientRect();
    return box.top >= view.top && box.bottom <= view.bottom;
  };
  const panel = screen.getByRole("group", { name: "Right pane", exact: true });
  await screen.getByRole("button", { name: "Review", exact: true }).click();
  await expect
    .element(panel.getByRole("button", { name: "Notes", exact: true }))
    .toHaveAttribute("aria-pressed", "true");
  await expect
    .element(panel.getByRole("button", { name: "Designer", exact: true }))
    .not.toBeInTheDocument();

  const canvas = screen.container.querySelector(".whisk-canvas")!;
  const pane = screen.container.querySelector(".whisk-inspector .whisk-pane-body")!;
  const cards = Array.from(screen.container.querySelectorAll("[data-note]"));
  expect(cards.map((card) => card.querySelector(".whisk-note-text")!.textContent)).toEqual(
    quotes.map((_, index) => `Note ${index}`),
  );
  const marks = Array.from(screen.container.querySelectorAll<HTMLElement>(".whisk-highlight"));

  // A note shows its passage in the text.
  expect(inView(marks[8]!, canvas)).toBe(false);
  cards[8]!.scrollIntoView();
  await page.elementLocator(cards[8]!.querySelector(".whisk-note-text")!).click();
  await expect.poll(() => inView(marks[8]!, canvas)).toBe(true);
  await expect.element(page.elementLocator(marks[8]!)).toHaveAttribute("aria-current", "true");

  // A highlight shows its note, without a dialog over the text or losing unfinished words.
  await page
    .elementLocator(cards[8]!)
    .getByRole("button", { name: "Edit note", exact: true })
    .click();
  const note = page.elementLocator(cards[8]!).getByRole("textbox", { name: "Note to self" });
  await note.fill("Half a thought");
  canvas.scrollTo(0, 0);
  await page.elementLocator(marks[0]!).click();
  await expect.poll(() => inView(cards[0]!, pane)).toBe(true);
  await expect.element(page.elementLocator(cards[0]!)).toHaveAttribute("data-active", "true");
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  await panel.getByRole("button", { name: "Todos", exact: true }).click();
  await panel.getByRole("button", { name: "Notes", exact: true }).click();
  await expect
    .element(screen.getByRole("textbox", { name: "Note to self" }))
    .toHaveValue("Half a thought");

  // From another tab, a highlight brings Notes back.
  await panel.getByRole("button", { name: "Context", exact: true }).click();
  await page.elementLocator(marks[0]!).click();
  await expect
    .element(panel.getByRole("button", { name: "Notes", exact: true }))
    .toHaveAttribute("aria-pressed", "true");

  await screen.getByRole("button", { name: "Designed", exact: true }).click();
  await expect
    .element(screen.getByRole("button", { name: "Icons & styles", exact: true }))
    .toHaveAttribute("aria-pressed", "true");
  await expect.element(panel).not.toBeInTheDocument();
  await screen.getByRole("button", { name: "Review", exact: true }).click();
  await expect.element(panel.getByRole("button", { name: "Notes", exact: true })).toBeVisible();
  await screen.getByRole("button", { name: "Close right pane", exact: true }).click();

  // On a phone the note sits below its passage.
  await page.viewport(390, 844);
  await screen.getByRole("button", { name: "Hide projects", exact: true }).click();
  await page
    .elementLocator(screen.container.querySelectorAll<HTMLElement>(".whisk-highlight")[0]!)
    .click();
  const inspector = screen.container.querySelector(".whisk-inspector")!;
  await expect
    .poll(
      () =>
        inView(screen.container.querySelector(".whisk-highlight")!, canvas) &&
        canvas.getBoundingClientRect().bottom <= inspector.getBoundingClientRect().top,
    )
    .toBe(true);
});

it("restores a quiet Letters page after reading notes in Review", async () => {
  await page.viewport(1440, 900);
  const { store, assistant } = setup();
  store.updateDocument(store.getSnapshot().workspace.activeDocumentId, (document) => ({
    ...document,
    text: "A line.",
    annotations: [newWritingAnnotation("A line.", 0, 7, "good", "", "note")],
  }));
  store.update((state) => ({ ...state, rightPanel: null }));
  await using screen = await render(<WritingWorkspace store={store} assistant={assistant} />);
  await screen.getByRole("button", { name: "Review", exact: true }).click();
  await expect.element(screen.getByRole("region", { name: "Highlights and notes" })).toBeVisible();
  await screen.getByRole("button", { name: "Letters", exact: true }).click();
  expect(store.getSnapshot().workspace.rightPanel).toBe(null);
});

it("edits and styles a post in the LinkedIn feed and reuses the post fields", async () => {
  await page.viewport(1440, 900);
  const { store, storage, assistant } = setup();
  const originalId = store.getSnapshot().workspace.activeDocumentId;
  store.updateDocument(originalId, (document) => ({ ...document, title: "Working title" }));
  await using screen = await render(<WritingWorkspace store={store} assistant={assistant} />);
  const editor = screen.getByRole("textbox", { name: "Your writing" });
  const editorElement = editor.element();
  await screen.getByRole("button", { name: "Designed", exact: true }).click();
  const panel = screen.getByRole("group", { name: "Design tabs" });
  await panel.getByRole("button", { name: "Destination" }).click();
  const linkedIn = screen.getByRole("button", { name: "LinkedIn post", exact: true });
  await linkedIn.click();
  const preview = screen.getByRole("article", { name: "LinkedIn post preview" });
  await expect.element(preview.getByText("Public feed preview")).toBeVisible();
  await expect.element(preview.getByText("Working title")).not.toBeVisible();
  expect(editor.element()).toBe(editorElement);
  expect(preview.element().contains(editorElement)).toBe(true);
  await typeBody(editor, "A short post");

  await panel.getByRole("button", { name: "Icons & styles" }).click();
  const palette = screen.getByRole("region", { name: "Icons and symbols" });
  expect(palette.element().querySelectorAll("button").length).toBeGreaterThan(90);
  const findSymbol = palette.getByRole("textbox", { name: "Search icons and symbols" });
  await findSymbol.fill("rocket");
  await expect.element(palette.getByRole("button", { name: "Rocket", exact: true })).toBeVisible();
  await expect.element(palette.getByRole("button", { name: "Pushpin" })).not.toBeInTheDocument();
  await findSymbol.fill("");

  await page.elementLocator(editor.element().querySelector("p")!).click();
  await userEvent.keyboard(
    navigator.platform.toLowerCase().includes("mac") ? "{Meta>}a{/Meta}" : "{Control>}a{/Control}",
  );
  await screen
    .getByRole("group", { name: "Draft styles" })
    .getByRole("button", { name: "Italic", exact: true })
    .click();
  await expect
    .element(page.elementLocator(editor.element().querySelector("[data-whisk-linkedin-style]")!))
    .toHaveTextContent("A short post");
  await userEvent.keyboard("{ArrowRight}");
  await palette.getByRole("button", { name: "Rocket", exact: true }).click();

  await screen.getByText("Post fields", { exact: true }).click();
  await screen.getByRole("button", { name: "Add field" }).click();
  await screen.getByRole("textbox", { name: "Field name" }).fill("Series heading");
  const field = screen.getByRole("group", { name: "Series heading", exact: true });
  const fieldId = store.getSnapshot().workspace.documents[0]!.linkedInPost!.fields[0]!.id;
  await palette.getByRole("combobox", { name: "Insert into" }).selectOptions(fieldId);
  await palette.getByRole("button", { name: "Pushpin" }).click();
  await field.getByRole("textbox", { name: "Field text" }).fill("Notes 1");
  await field
    .getByRole("group", { name: "Field style" })
    .getByRole("button", { name: "Bold", exact: true })
    .click();
  await expect.element(preview.getByText("📌 𝗡𝗼𝘁𝗲𝘀 𝟭")).toBeVisible();

  await panel.getByRole("button", { name: "Destination" }).click();
  await screen.getByRole("button", { name: "Page", exact: true }).click();
  await expect.element(preview).not.toBeInTheDocument();
  await linkedIn.click();
  const text = "📌 𝗡𝗼𝘁𝗲𝘀 𝟭\n\n𝘈 𝘴𝘩𝘰𝘳𝘵 𝘱𝘰𝘴𝘵🚀";
  await screen.getByText("Copy-ready text", { exact: true }).click();
  expect(
    screen.getByText("Copy-ready text", { exact: true }).element().parentElement?.querySelector("p")
      ?.textContent,
  ).toBe(text);
  await expect.element(screen.getByText(`${text.length} / 3,000 characters`)).toBeVisible();
  const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
  try {
    await screen.getByRole("button", { name: "Copy post" }).click();
    await expect.element(screen.getByRole("status")).toHaveTextContent("Post copied");
    expect(writeText).toHaveBeenCalledWith(text);
  } finally {
    writeText.mockRestore();
  }

  await panel.getByRole("button", { name: "Icons & styles" }).click();
  await screen.getByText("Post fields", { exact: true }).click();
  await screen.getByRole("button", { name: "New post from this format" }).click();
  await screen.getByText("Post fields", { exact: true }).click();
  await expect
    .element(field.getByRole("textbox", { name: "Prefix or text art" }))
    .toHaveValue("📌 ");
  await expect.element(field.getByRole("textbox", { name: "Field text" })).toHaveValue("");
  const reloaded = createWritingStore(storage).getSnapshot().workspace;
  const original = reloaded.documents.find((document) => document.id === originalId);
  expect(original?.text).toBe("A short post🚀");
  expect(original?.title).toBe("Working title");
  expect(original?.blocks[0]?.marks?.[0]?.linkedInStyle).toBe("italic");
  expect(original?.linkedInPost?.fields[0]?.text).toBe("Notes 1");
  expect(
    reloaded.documents.find((document) => document.id === reloaded.activeDocumentId)?.text,
  ).toBe("");

  await page.viewport(390, 844);
  await panel.getByRole("button", { name: "Destination" }).click();
  await linkedIn.click();
  await expect.element(panel).not.toBeInTheDocument();
  await expect.element(preview).toBeVisible();
  expect(screen.container.querySelector(".whisk-app")!.scrollWidth).toBeLessThanOrEqual(390);
});

it("formats selected text beside the selection and preserves headings and lists across views and reload", async () => {
  await page.viewport(1440, 900);
  const { store, storage, assistant } = setup();
  await using screen = await render(<WritingWorkspace store={store} assistant={assistant} />);
  const editor = screen.getByRole("textbox", { name: "Your writing" });
  await typeBody(editor, "The opening");
  await userEvent.keyboard(
    navigator.platform.toLowerCase().includes("mac") ? "{Meta>}a{/Meta}" : "{Control>}a{/Control}",
  );
  const toolbar = page.getByRole("toolbar", { name: "Format selection" });
  await expect.element(toolbar).toBeVisible();
  await expect
    .element(page.getByRole("button", { name: "Ask agent", exact: true }))
    .not.toBeInTheDocument();
  const selected = window.getSelection()!.getRangeAt(0).getBoundingClientRect();
  await expect
    .poll(() => {
      const bounds = toolbar.element().getBoundingClientRect();
      return Math.min(
        Math.abs(bounds.top - selected.bottom),
        Math.abs(bounds.bottom - selected.top),
      );
    })
    .toBeLessThan(30);
  for (const [value, kind] of [
    ["title", "title"],
    ["subtitle", "subtitle"],
    ["h1", "h1"],
    ["h2", "h2"],
    ["h3", "h3"],
  ] as const) {
    await toolbar.getByRole("combobox", { name: "Text style" }).selectOptions(value);
    expect(store.getSnapshot().workspace.documents[0]!.blocks[0]!.kind).toBe(kind);
  }
  await toolbar.getByRole("button", { name: "Bulleted list", exact: true }).click();
  expect(store.getSnapshot().workspace.documents[0]!.blocks[0]!.kind).toBe("bullet");
  await toolbar.getByRole("button", { name: "Numbered list", exact: true }).click();
  expect(store.getSnapshot().workspace.documents[0]!.blocks[0]!.kind).toBe("number");
  await toolbar.getByRole("button", { name: "Quote", exact: true }).click();
  expect(store.getSnapshot().workspace.documents[0]!.blocks[0]!.kind).toBe("quote");
  await toolbar.getByRole("combobox", { name: "Text style" }).selectOptions("h2");
  const originalEditor = editor.element();
  await screen.getByRole("button", { name: "Review", exact: true }).click();
  await expect
    .element(screen.getByRole("heading", { name: "The opening", exact: true }))
    .toBeVisible();
  await screen.getByRole("button", { name: "Designed", exact: true }).click();
  expect(editor.element()).toBe(originalEditor);
  await expect
    .element(screen.getByRole("heading", { name: "The opening", exact: true }))
    .toBeVisible();
  await screen.unmount();
  const restored = createWritingStore(storage);
  await using next = await render(<WritingWorkspace store={restored} assistant={assistant} />);
  await expect
    .element(next.getByRole("heading", { name: "The opening", exact: true }))
    .toBeVisible();
});

it("selects and copies the title and body together with a drag or Select All", async () => {
  await page.viewport(1440, 900);
  const { store, assistant } = setup();
  const documentId = store.getSnapshot().workspace.activeDocumentId;
  store.updateDocument(documentId, (document) => ({
    ...document,
    title: "A beginning",
    text: "The first sentence.",
  }));
  await using screen = await render(<WritingWorkspace store={store} assistant={assistant} />);
  const editor = screen.getByRole("textbox", { name: "Your writing" });
  const title = screen.getByRole("heading", { name: "A beginning" });
  const body = screen.getByText("The first sentence.");
  const selection = () => window.getSelection()!.toString().replace(/\s+/gu, " ").trim();
  const fullText = "A beginning The first sentence.";

  await title.dropTo(body, {
    sourcePosition: { x: 1, y: 12 },
    targetPosition: { x: body.element().clientWidth - 2, y: 12 },
  });
  await expect.poll(selection).toBe(fullText);

  await body.click();
  const mod = navigator.platform.toLowerCase().includes("mac") ? "Meta" : "Control";
  await userEvent.keyboard(`{${mod}>}a{/${mod}}`);
  await expect.poll(selection).toBe(fullText);
  const clipboard = new DataTransfer();
  editor
    .element()
    .dispatchEvent(new ClipboardEvent("copy", { bubbles: true, clipboardData: clipboard }));
  expect(clipboard.getData("text/plain")).toBe("A beginning\n\nThe first sentence.");

  await userEvent.keyboard("{Backspace}");
  expect(store.getSnapshot().workspace.documents[0]).toMatchObject({ title: "", text: "" });
  await userEvent.keyboard(`{${mod}>}z{/${mod}}`);
  expect(store.getSnapshot().workspace.documents[0]).toMatchObject({
    title: "A beginning",
    text: "The first sentence.",
  });
});

it("applies bold and italic to selected text through buttons and shortcuts and restores both marks", async () => {
  await page.viewport(1440, 900);
  const { store, storage, assistant } = setup();
  await using screen = await render(<WritingWorkspace store={store} assistant={assistant} />);
  const editor = screen.getByRole("textbox", { name: "Your writing" });
  const mod = navigator.platform.toLowerCase().includes("mac") ? "Meta" : "Control";
  const shortcut = (key: string) => userEvent.keyboard(`{${mod}>}${key}{/${mod}}`);
  await typeBody(editor, "A quiet opening");
  await shortcut("a");
  const toolbar = page.getByRole("toolbar", { name: "Format selection" });
  await toolbar.getByRole("button", { name: "Bold", exact: true }).click();
  await expect
    .element(toolbar.getByRole("button", { name: "Bold", exact: true }))
    .toHaveAttribute("aria-pressed", "true");
  await shortcut("i");
  await expect
    .element(toolbar.getByRole("button", { name: "Italic", exact: true }))
    .toHaveAttribute("aria-pressed", "true");
  await shortcut("b");
  await expect
    .element(toolbar.getByRole("button", { name: "Bold", exact: true }))
    .toHaveAttribute("aria-pressed", "false");
  await toolbar.getByRole("button", { name: "Italic", exact: true }).click();
  await expect
    .element(toolbar.getByRole("button", { name: "Italic", exact: true }))
    .toHaveAttribute("aria-pressed", "false");
  await shortcut("b");
  await shortcut("i");
  const restored = createWritingStore(storage);
  const document = restored.getSnapshot().workspace.documents[0]!;
  expect(document.text).toBe("A quiet opening");
  expect(documentMarkdown(document)).toContain("***A quiet opening***");
  await screen.unmount();
  await using next = await render(<WritingWorkspace store={restored} assistant={assistant} />);
  await expect
    .poll(
      () =>
        next.container.querySelector(".whisk-editor strong em, .whisk-editor em strong")
          ?.textContent,
    )
    .toBe("A quiet opening");
  await next.getByRole("button", { name: "Review", exact: true }).click();
  await expect
    .poll(() => next.container.querySelector(".whisk-review-text strong em")?.textContent)
    .toBe("A quiet opening");
});

it("keeps AI controls in agent settings and adds independent document todos", async () => {
  await page.viewport(1440, 900);
  const { store, assistant } = setup();
  const generate = vi.fn<WritingAssistant["generate"]>();
  await using screen = await render(
    <WritingWorkspace store={store} assistant={{ ...assistant, available: true, generate }} />,
  );
  await screen.getByRole("button", { name: "Context", exact: true }).click();
  await screen
    .getByRole("textbox", { name: "Your intent" })
    .fill("Explain this to first-time readers.");
  await expect
    .element(screen.getByRole("button", { name: "Update outline", exact: true }))
    .not.toBeInTheDocument();
  await screen.getByRole("button", { name: "Todos", exact: true }).click();
  await screen.getByRole("textbox", { name: "New todo" }).fill("Check the conclusion");
  await screen.getByRole("button", { name: "Add todo", exact: true }).click();
  await expect
    .element(screen.getByRole("checkbox", { name: "Check the conclusion" }))
    .not.toBeChecked();
  const panel = screen.getByRole("group", { name: "Right pane", exact: true });
  await panel.getByRole("button", { name: "Context", exact: true }).click();
  await screen.getByRole("button", { name: "Outline and questions in Agent settings" }).click();
  const settings = page.getByRole("dialog", { name: "Agent settings" });
  await settings.getByRole("button", { name: "Update outline", exact: true }).click();
  expect(generate).toHaveBeenCalledExactlyOnceWith(
    store.getSnapshot().workspace.documents[0]!,
    store,
    "outline",
  );
  await page.getByRole("button", { name: "Close agent settings" }).click();
  await panel.getByRole("button", { name: "Designer", exact: true }).click();
  await screen
    .getByRole("textbox", { name: "Design directions", exact: true })
    .fill("Make it a personal letter.");
  await screen.getByRole("button", { name: "Apply directions with an agent", exact: true }).click();
  await settings.getByRole("button", { name: "Apply design directions", exact: true }).click();
  expect(generate).toHaveBeenLastCalledWith(
    expect.objectContaining({
      context: "Explain this to first-time readers.",
      design: expect.objectContaining({ instructions: "Make it a personal letter." }),
    }),
    store,
    "design",
  );
  expect(store.getSnapshot().workspace.view).toBe("designed");
  await page.getByRole("button", { name: "Close agent settings" }).click();
  await screen.getByRole("button", { name: "New document", exact: true }).click();
  await expect
    .element(screen.getByRole("checkbox", { name: "Check the conclusion" }))
    .not.toBeInTheDocument();
});

it("resizes both panes independently, restores widths, and keeps saved wide panes within a smaller window", async () => {
  await page.viewport(1440, 900);
  const { store, storage, assistant } = setup();
  using _storage = stubGlobal("localStorage", storage);
  store.update((state) => ({ ...state, rightPanel: "context" }));
  await using screen = await render(<WritingWorkspace store={store} assistant={assistant} />);
  const editor = screen.getByRole("textbox", { name: "Your writing" });
  await typeBody(editor, "Keep these words while resizing.");
  const element = editor.element();
  const left = screen.getByRole("complementary", { name: "Projects and files" });
  const right = screen.getByRole("complementary", { name: "Context, todos, and designer" });

  for (const [label, delta] of [
    ["Resize projects pane", 80],
    ["Resize context, todos, and designer pane", -90],
  ] as const) {
    const handle = screen.getByRole("separator", { name: label }).element();
    // Synthetic drag events have no active browser pointer to capture.
    using _capture = vi.spyOn(handle, "setPointerCapture").mockImplementation(() => {});
    const pointer = { bubbles: true, pointerId: 1, button: 0 };
    await act(() => {
      handle.dispatchEvent(new PointerEvent("pointerdown", { ...pointer, clientX: 500 }));
      handle.dispatchEvent(new PointerEvent("pointermove", { ...pointer, clientX: 500 + delta }));
      handle.dispatchEvent(new PointerEvent("pointerup", { ...pointer, clientX: 500 + delta }));
    });
  }

  await expect.element(left).toHaveStyle({ width: "315px" });
  await expect.element(right).toHaveStyle({ width: "400px" });
  expect(editor.element()).toBe(element);
  await expect.element(editor).toHaveTextContent("Keep these words while resizing.");
  await screen.getByRole("button", { name: "Hide projects", exact: true }).click();
  await screen.getByRole("button", { name: "Show projects", exact: true }).click();
  await expect.element(left).toHaveStyle({ width: "315px" });
  await screen.unmount();

  await using restored = await render(<WritingWorkspace store={store} assistant={assistant} />);
  const restoredLeft = restored.getByRole("complementary", { name: "Projects and files" });
  const restoredRight = restored.getByRole("complementary", {
    name: "Context, todos, and designer",
  });
  await expect.element(restoredLeft).toHaveStyle({ width: "315px" });
  await expect.element(restoredRight).toHaveStyle({ width: "400px" });
  await page.viewport(900, 800);
  await expect.element(restoredLeft).toHaveStyle({ width: "270px" });
  await expect.element(restoredRight).toHaveStyle({ width: "270px" });
  const toolbar = restored.container.querySelector(".whisk-toolbar")!;
  expect(toolbar.scrollWidth).toBeLessThanOrEqual(toolbar.clientWidth);
  await page.viewport(390, 844);
  await expect.element(restoredRight).toHaveStyle({ width: "355px" });
  expect(restored.container.querySelector(".whisk-app")!.scrollWidth).toBeLessThanOrEqual(390);
  await page.viewport(1440, 900);
  await expect.element(restoredLeft).toHaveStyle({ width: "315px" });
  await expect.element(restoredRight).toHaveStyle({ width: "400px" });

  await restored.getByRole("separator", { name: "Resize projects pane" }).click();
  await userEvent.keyboard("{ArrowRight}");
  await expect.element(restoredLeft).toHaveStyle({ width: "331px" });
  await restored
    .getByRole("separator", { name: "Resize context, todos, and designer pane" })
    .click();
  await userEvent.keyboard("{ArrowLeft}");
  await expect.element(restoredRight).toHaveStyle({ width: "416px" });
  await userEvent.keyboard("{Home}");
  await expect.element(restoredRight).toHaveStyle({ width: "240px" });
  await restored.getByRole("separator", { name: "Resize projects pane" }).dblClick();
  await expect.element(restoredLeft).toHaveStyle({ width: "235px" });
});

it("fades only over the Letters writing page and keeps every feature area visible while reading", async () => {
  await page.viewport(1440, 770);
  const { store, assistant } = setup();
  store.update((state) => ({ ...state, rightPanel: "context" }));
  await using screen = await render(<WritingWorkspace store={store} assistant={assistant} />);
  using _timers = fakeTimers();
  const editor = screen.getByRole("textbox", { name: "Your writing" });
  const canvas = screen.container.querySelector(".whisk-canvas")!;
  const scrollbarThumb = () =>
    getComputedStyle(canvas, "::-webkit-scrollbar-thumb").backgroundColor;
  await editor.click();
  const bounds = editor.element().getBoundingClientRect().toJSON();
  const chrome = [
    screen.getByRole("complementary", { name: "Projects and files" }),
    screen.getByRole("complementary", { name: /^Context, todos, and/ }),
    page.elementLocator(screen.container.querySelector(".whisk-toolbar")!),
    // Its text differs between views, so follow the element itself.
    screen.container.querySelector<HTMLElement>(".whisk-status")!,
    screen.getByRole("region", { name: "Suggested unwritten passages" }),
  ];
  for (const feature of chrome) {
    await userEvent.hover(feature);
    await act(() => vi.advanceTimersByTime(5_000));
    for (const control of chrome) {
      await expect.element(control).toHaveAttribute("data-visible", "true");
      await expect.element(control).toHaveStyle({ opacity: "1" });
    }
    expect(scrollbarThumb()).not.toBe("rgba(0, 0, 0, 0)");
  }
  canvas.scrollTop = 0;
  await userEvent.hover(editor);
  await act(() => vi.advanceTimersByTime(1_200));
  for (const control of chrome) {
    await expect.element(control).toHaveStyle({ opacity: "0", transitionDuration: "0.175s" });
  }
  expect(scrollbarThumb()).toBe("rgba(0, 0, 0, 0)");
  expect(editor.element().getBoundingClientRect().toJSON()).toEqual(bounds);
  canvas.scrollBy(0, 50);
  expect(canvas.scrollTop).toBeGreaterThan(0);
  for (const view of ["Designed", "Review"] as const) {
    await screen.getByRole("button", { name: view, exact: true }).click();
    await userEvent.hover(page.elementLocator(canvas));
    await act(() => vi.advanceTimersByTime(5_000));
    const controls =
      view === "Designed"
        ? chrome.with(1, screen.getByRole("complementary", { name: "Design tools" }))
        : chrome;
    for (const control of controls) {
      await expect.element(control).toHaveAttribute("data-visible", "true");
      await expect.element(control).toHaveStyle({ opacity: "1" });
    }
    expect(scrollbarThumb()).not.toBe("rgba(0, 0, 0, 0)");
  }
});

it("dissolves Letters' page edges at rest, fades the titlebar with the chrome, and shows build metadata", async () => {
  await page.viewport(1440, 770);
  // A desktop window's caption strip, as the window controls overlay reports it.
  Object.defineProperty(navigator, "windowControlsOverlay", {
    configurable: true,
    value: {
      visible: true,
      getTitlebarAreaRect: () => new DOMRect(0, 0, 1440, 36),
      addEventListener: () => {},
      removeEventListener: () => {},
    },
  });
  try {
    const { store, assistant } = setup();
    await using screen = await render(<WritingWorkspace store={store} assistant={assistant} />);
    const meta = screen.container.querySelector(".whisk-build-meta");
    expect(meta?.textContent).toContain(`v${APP_VERSION}`);
    expect(meta?.querySelector("time")?.getAttribute("datetime")).toBe(APP_BUILD_TIME);
    expect(meta?.querySelector("time")?.textContent).toMatch(
      /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/,
    );
    expect(screen.container.querySelector(".whisk-sidebar-bottom a")).toBeNull();
    expect(screen.container.querySelector(".whisk-horizon")).toBeNull();

    // CSS transitions run on real time; let the 175ms fade finish before reading the edge.
    const realTimeout = globalThis.setTimeout;
    const edge = async () => {
      await new Promise((resolve) => realTimeout(resolve, 300));
      return getComputedStyle(canvas.element()).getPropertyValue("--whisk-edge");
    };
    using _timers = fakeTimers();
    const editor = screen.getByRole("textbox", { name: "Your writing" });
    const canvas = page.elementLocator(screen.container.querySelector(".whisk-canvas")!);
    const band = page.elementLocator(screen.container.querySelector(".whisk-native-titlebar")!);

    await editor.click();
    await userEvent.hover(editor);
    await act(() => vi.advanceTimersByTime(1_200));
    await expect.element(band).toHaveStyle({ opacity: "0", transitionDuration: "0.175s" });
    await expect.element(canvas).toHaveStyle({ transitionDuration: "0.175s" });
    expect(await edge()).toBe("56px");

    await userEvent.hover(band);
    await expect.element(band).toHaveStyle({ opacity: "1" });
    expect(await edge()).toBe("0px");

    for (const view of ["Designed", "Review"] as const) {
      await screen.getByRole("button", { name: view, exact: true }).click();
      await userEvent.hover(canvas);
      await act(() => vi.advanceTimersByTime(5_000));
      await expect.element(band).toHaveStyle({ opacity: "1" });
      expect(await edge()).toBe("0px");
    }
  } finally {
    Reflect.deleteProperty(navigator, "windowControlsOverlay");
  }
});

it("preserves writing and the editor across view changes, edits context/design, and restores the saved session", async () => {
  await page.viewport(1440, 900);
  const { store, storage, assistant } = setup();
  await using screen = await render(<WritingWorkspace store={store} assistant={assistant} />);
  const editor = screen.getByRole("textbox", { name: "Your writing" });
  await expect.poll(() => editor.element().textContent).toBe("");
  const element = editor.element();
  const body = editor.getByText("The first sentence belongs to me.", { exact: true });
  await page.elementLocator(element.querySelector(".whisk-title")!).click();
  await userEvent.keyboard("A beginning{Enter}The first sentence belongs to me.");
  const shadow = screen.getByRole("button", { name: "Shadow outline", exact: true });
  await shadow.click();
  await expect.element(shadow).toHaveAttribute("aria-pressed", "false");
  await expect
    .element(screen.getByRole("button", { name: "Letters", exact: true }))
    .toHaveAttribute("aria-pressed", "true");
  await shadow.click();
  await expect.element(body).toBeVisible();
  expect(editor.element()).toBe(element);
  await screen.getByRole("button", { name: "Context", exact: true }).click();
  await screen
    .getByRole("textbox", { name: "Your intent" })
    .fill("I am trying to explain a new idea.");
  await screen.getByRole("button", { name: "Designer", exact: true }).click();
  await screen.getByRole("textbox", { name: "Who is this for?" }).fill("curious readers");
  await screen.getByRole("textbox", { name: "Where is this for?" }).fill("A journal");
  await screen.getByRole("combobox", { name: "Page layout" }).selectOptions("note");
  await screen.getByRole("button", { name: "See designed view" }).click();
  await expect
    .element(screen.getByRole("button", { name: "Shadow outline", exact: true }))
    .toHaveAttribute("aria-pressed", "true");
  await expect.element(screen.getByText("For curious readers")).toBeVisible();
  await expect.element(body).toBeVisible();
  expect(editor.element()).toBe(element);
  await screen.getByRole("button", { name: "Close design tools" }).click();
  await screen.getByRole("button", { name: "Hide projects" }).click();
  await expect
    .element(screen.getByRole("complementary", { name: "Projects and files" }))
    .not.toBeInTheDocument();
  await screen.unmount();
  const restored = createWritingStore(storage);
  await using next = await render(<WritingWorkspace store={restored} assistant={assistant} />);
  await expect
    .element(next.getByText("The first sentence belongs to me.", { exact: true }))
    .toBeVisible();
  expect(restored.getSnapshot().workspace.documents[0]!.context).toBe(
    "I am trying to explain a new idea.",
  );
  expect(restored.getSnapshot().workspace.documents[0]!.design.layout).toBe("note");
  expect(restored.getSnapshot().workspace.designedPanel).toBeNull();
  expect(restored.getSnapshot().workspace.rightPanel).toBe("designer");
  expect(restored.getSnapshot().workspace.documents[0]!.title).toBe("A beginning");
  expect(restored.getSnapshot().workspace.documents[0]!.text).toBe(
    "The first sentence belongs to me.",
  );
});

it("shows outline toggle feedback before generation in every view without starting an agent turn", async () => {
  await page.viewport(1440, 900);
  const { store, storage, assistant } = setup();
  const generate = vi.fn<WritingAssistant["generate"]>();
  await using screen = await render(
    <WritingWorkspace store={store} assistant={{ ...assistant, generate }} />,
  );
  const toggle = screen.getByRole("button", { name: "Shadow outline", exact: true });
  const outline = screen.getByRole("region", { name: "Suggested unwritten passages" });
  for (const view of ["Letters", "Designed", "Review"]) {
    await screen.getByRole("button", { name: view, exact: true }).click();
    await expect.element(toggle).toHaveAttribute("aria-pressed", "true");
    await expect.element(screen.getByText("No outline yet.", { exact: true })).toBeVisible();
    await toggle.click();
    await expect.element(toggle).toHaveAttribute("aria-pressed", "false");
    await expect.element(outline).not.toBeInTheDocument();
    expect(createWritingStore(storage).getSnapshot().workspace.includeOutline).toBe(false);
    await toggle.click();
    await expect.element(outline).toBeVisible();
  }
  await screen.getByRole("button", { name: "Open Agent settings", exact: true }).click();
  const settings = page.getByRole("dialog", { name: "Agent settings" });
  await expect.element(settings).toBeVisible();
  await expect
    .element(settings.getByRole("button", { name: "Update outline", exact: true }))
    .toBeDisabled();
  expect(generate).not.toHaveBeenCalled();
  expect(store.getSnapshot().workspace.documents[0]!.text).toBe("");
  await page.getByRole("button", { name: "Close agent settings" }).click();
  await act(() =>
    store.updateDocument(store.getSnapshot().workspace.activeDocumentId, (document) => ({
      ...document,
      assistance: {
        outline: [],
        questions: [],
        source: assistanceSource(document),
        generatedAt: "2026-11-17T00:00:00.000Z",
      },
    })),
  );
  await expect.element(screen.getByText("No unwritten passages.", { exact: true })).toBeVisible();
  await toggle.click();
  await expect.element(outline).not.toBeInTheDocument();
});

it("keeps suggestions out of authored text until accepted and switches between independent files", async () => {
  await page.viewport(1440, 900);
  const { store, assistant } = setup();
  const original = store.getSnapshot().workspace.documents[0]!;
  store.updateDocument(original.id, (document) => ({
    ...document,
    text: "My opening.",
    assistance: {
      outline: [{ heading: "What comes next", body: "Explore an unexpected consequence." }],
      questions: ["What should the reader take away?"],
      source: assistanceSource(document),
      generatedAt: "2026-11-17T00:00:00.000Z",
    },
  }));
  store.update((state) => ({ ...state, view: "designed" }));
  await using screen = await render(<WritingWorkspace store={store} assistant={assistant} />);
  const editor = screen.getByRole("textbox", { name: "Your writing" });
  await expect.element(screen.getByRole("heading", { name: "What comes next" })).toBeVisible();
  await expect.element(editor).toHaveTextContent("My opening.");
  await screen.getByRole("button", { name: "Shadow outline", exact: true }).click();
  await expect
    .element(screen.getByRole("heading", { name: "What comes next" }))
    .not.toBeInTheDocument();
  await screen.getByRole("button", { name: "Shadow outline", exact: true }).click();
  await screen.getByRole("button", { name: "Letters", exact: true }).click();
  await screen.getByRole("button", { name: "Use passage" }).click();
  expect(
    store.getSnapshot().workspace.documents.find((document) => document.id === original.id)!.text,
  ).toBe("My opening.\nWhat comes next\nExplore an unexpected consequence.");
  await expect
    .element(screen.getByRole("heading", { name: "What comes next", exact: true }))
    .toBeVisible();
  await screen.getByRole("button", { name: "New document" }).click();
  await expect.poll(() => editor.element().textContent).toBe("");
  const files = screen.getByRole("navigation", { name: "Unfiled documents" });
  await files.getByRole("button", { name: "My opening.", exact: true }).click();
  expect(
    store.getSnapshot().workspace.documents.find((document) => document.id === original.id)!.text,
  ).toBe("My opening.\nWhat comes next\nExplore an unexpected consequence.");
  await expect
    .element(screen.getByRole("heading", { name: "What comes next", exact: true }))
    .toBeVisible();
});

it("creates a project using a focus-contained dialog and supports keyboard dismissal", async () => {
  await page.viewport(1440, 900);
  const { store, assistant, storage } = setup();
  const { folders, disk, ensure } = folderActions(store, storage);
  await using screen = await render(
    <WritingWorkspace store={store} assistant={assistant} folders={folders} />,
  );
  await screen.getByRole("button", { name: "New project", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "A home for an idea." });
  await dialog.getByRole("textbox", { name: "Project name" }).fill("Essays");
  await dialog.getByRole("button", { name: "Browse folders" }).click();
  await expect
    .element(dialog.getByRole("textbox", { name: "Folder location" }))
    .toHaveValue("/writing");
  await dialog.getByRole("button", { name: "Create project" }).click();
  await expect.element(dialog).not.toBeInTheDocument();
  await expect
    .poll(() => screen.getByRole("textbox", { name: "Your writing" }).element().textContent)
    .toBe("");
  expect(store.getSnapshot().workspace.projects.map((project) => project.name)).toEqual([
    "My writing",
    "Essays",
  ]);
  expect(ensure).toHaveBeenCalledWith(folders.primaryId, "/writing/Essays", "Essays", true);
  expect(disk.has(".whisk/project.json")).toBe(true);
  await screen.getByRole("button", { name: "Writing settings" }).click();
  await expect
    .element(page.getByRole("dialog", { name: "Make room for your words." }))
    .toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect
    .element(page.getByRole("dialog", { name: "Make room for your words." }))
    .not.toBeInTheDocument();
});

it("keeps writing and pane controls usable on a phone-sized screen", async () => {
  await page.viewport(390, 844);
  const { store, assistant } = setup();
  await using screen = await render(<WritingWorkspace store={store} assistant={assistant} />);
  await screen.getByRole("button", { name: "Hide projects" }).click();
  await typeBody(screen.getByRole("textbox", { name: "Your writing" }), "A thought on the move.");
  await screen.getByRole("button", { name: "Show context, todos, and designer" }).click();
  await screen.getByRole("textbox", { name: "Your intent" }).fill("Keep this thought.");
  await screen.getByRole("button", { name: "Close right pane" }).click();
  await screen.getByRole("button", { name: "Designed", exact: true }).click();
  await expect
    .element(screen.getByRole("textbox", { name: "Your writing" }))
    .toHaveTextContent("A thought on the move.");
  const app = screen.container.querySelector(".whisk-app")!;
  expect(app.scrollWidth).toBeLessThanOrEqual(390);
});

it("finds text in every view without changing it and leaves the author on the match", async () => {
  await page.viewport(1440, 900);
  const { store, assistant } = setup();
  const text = "Apples and pears.\nMore apples here.";
  store.updateDocument(store.getSnapshot().workspace.activeDocumentId, (current) => ({
    ...current,
    title: "Fruit",
    text,
    blocks: plainWritingBlocks(text),
    design: { ...current.design, audience: "apple growers" },
  }));
  await using screen = await render(<WritingWorkspace store={store} assistant={assistant} />);
  const editor = screen.getByRole("textbox", { name: "Your writing" });
  await expect.element(editor.getByText("More apples here.")).toBeVisible();
  const mod = /Mac|iPhone|iPad/.test(navigator.platform) ? "Meta" : "Control";
  const findShortcut = `{${mod}>}f{/${mod}}`;
  const active = () => [...(CSS.highlights.get("whisk-find-active") ?? [])][0]?.toString();
  const highlighted = () => CSS.highlights.get("whisk-find")?.size ?? 0;
  const count = () => screen.container.querySelector(".whisk-find-count")?.textContent;

  await page.elementLocator(editor.element().querySelector("p")!).click();
  await userEvent.keyboard(findShortcut);
  const search = screen.getByRole("searchbox", { name: "Find in document" });
  await expect.element(search).toHaveFocus();
  await userEvent.keyboard("APPLE");
  await expect.poll(count).toBe("1/2");
  expect(active()).toBe("Apple");
  expect(highlighted()).toBe(1);
  await userEvent.keyboard("{Enter}");
  await expect.poll(count).toBe("2/2");
  expect(active()).toBe("apple");
  await userEvent.keyboard("{Shift>}{Enter}{/Shift}");
  await expect.poll(count).toBe("1/2");

  // Review and Designed search their own text; Designed's audience line is not the writing.
  for (const view of ["Review", "Designed"] as const) {
    await screen.getByRole("button", { name: view, exact: true }).click();
    await expect.poll(count).toBe("1/2");
    expect(active()).toBe("Apple");
  }
  await expect.element(screen.getByText("For apple growers")).toBeVisible();
  await screen.getByRole("button", { name: "Letters", exact: true }).click();

  // Edits repaint the matches without taking focus from the writing.
  await page.elementLocator(editor.element().querySelectorAll("p")[1]!).click();
  await userEvent.keyboard("{End} One more apple.");
  await expect.poll(count).toBe("1/3");
  expect(editor.element().contains(window.document.activeElement)).toBe(true);

  await userEvent.keyboard(findShortcut);
  await expect.element(search).toHaveFocus();
  await userEvent.keyboard("zebra");
  await expect.element(screen.getByText("No matches")).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Next match" })).toBeDisabled();
  await search.fill("apple");
  await expect.poll(count).toBe("1/3");
  await screen.getByRole("button", { name: "Next match" }).click();
  await expect.poll(count).toBe("2/3");

  // Find keeps the chrome awake in Letters, like an open dialog.
  {
    using _timers = fakeTimers();
    await userEvent.hover(editor);
    await act(() => vi.advanceTimersByTime(5_000));
    await expect
      .element(page.elementLocator(screen.container.querySelector(".whisk-toolbar")!))
      .toHaveAttribute("data-visible", "true");
  }

  await search.click();
  await userEvent.keyboard("{Escape}");
  await expect.element(search).not.toBeInTheDocument();
  expect(CSS.highlights.has("whisk-find")).toBe(false);
  expect(window.getSelection()?.toString()).toBe("apple");
  expect(editor.element().contains(window.document.activeElement)).toBe(true);
  // Escape in find closes only find, not the panes.
  await expect
    .element(screen.getByRole("complementary", { name: "Projects and files" }))
    .toBeVisible();
  expect(store.getSnapshot().workspace.documents[0]!.text).toBe(
    "Apples and pears.\nMore apples here. One more apple.",
  );

  // On a phone the panes cover the page, so find makes room for the text it highlights.
  await page.viewport(390, 760);
  await expect
    .element(screen.getByRole("complementary", { name: "Projects and files" }))
    .toBeVisible();
  await screen.getByRole("button", { name: "Find in document" }).click();
  await expect.element(search).toHaveFocus();
  await expect
    .element(screen.getByRole("complementary", { name: "Projects and files" }))
    .not.toBeInTheDocument();
  // Reopening keeps the query and the author's place in it.
  await expect.poll(count).toBe("2/3");
});
