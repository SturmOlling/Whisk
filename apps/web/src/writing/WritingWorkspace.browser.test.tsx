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
import { createPublishKitStore } from "./writing.kit";
import { DEFAULT_LINKEDIN_POST } from "./writing.linkedin";
import { SERIES_POST_FORMAT } from "./writing.publish";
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
  const kit = createPublishKitStore(storage);
  const assistant: WritingAssistant = {
    busy: false,
    available: false,
    label: "Connect an agent to get outlines and optional questions.",
    error: null,
    thread: null,
    generate: () => {},
    cancel: () => {},
  };
  return { store, kit, storage, assistant };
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
    .getByRole("complementary", { name: "Message, todos, and notes" })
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
  await panel.getByRole("button", { name: "Message", exact: true }).click();
  await page.elementLocator(marks[0]!).click();
  await expect
    .element(panel.getByRole("button", { name: "Notes", exact: true }))
    .toHaveAttribute("aria-pressed", "true");

  // Publish stays closed until the document has a destination.
  await screen.getByRole("button", { name: "Publish", exact: true }).click();
  await expect
    .element(
      screen
        .getByRole("complementary", { name: "Publish tools" })
        .getByRole("heading", { name: "Where is this going?" }),
    )
    .toBeVisible();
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

const selectAll = navigator.platform.toLowerCase().includes("mac")
  ? "{Meta>}a{/Meta}"
  : "{Control>}a{/Control}";

it("chooses LinkedIn in Publish, edits the post and first comment in the card, and switches devices", async () => {
  await page.viewport(1440, 900);
  const { store, kit, storage, assistant } = setup();
  const originalId = store.getSnapshot().workspace.activeDocumentId;
  store.updateDocument(originalId, (document) => ({ ...document, title: "Working title" }));
  store.update((state) => ({ ...state, includeOutline: false }));
  await using screen = await render(
    <WritingWorkspace store={store} kit={kit} assistant={assistant} />,
  );
  const editor = screen.getByRole("textbox", { name: "Your writing" });
  const editorElement = editor.element();

  // Publish is closed until a destination is chosen.
  await screen.getByRole("button", { name: "Publish", exact: true }).click();
  const tools = screen.getByRole("complementary", { name: "Publish tools" });
  await expect.element(tools.getByRole("heading", { name: "Where is this going?" })).toBeVisible();
  await expect.element(tools.getByRole("button", { name: /^Newsletter/ })).toBeDisabled();
  await expect.element(screen.getByRole("button", { name: /^Publish to …/ })).toBeDisabled();
  await tools.getByRole("button", { name: /^LinkedIn post/ }).click();
  await expect
    .element(screen.getByRole("complementary", { name: "Projects and files" }))
    .not.toBeInTheDocument();
  await expect.element(tools).toHaveStyle({ width: "420px" });
  const destination = screen.getByRole("button", { name: /^Publish to LinkedIn post/ });
  await expect.element(destination).toBeVisible();
  const preview = screen.getByRole("article", { name: "LinkedIn post preview" });
  expect(preview.element().querySelector(".whisk-li-who b")?.textContent).toBe("Your name · You");
  await expect.element(preview.getByText("Working title")).not.toBeVisible();
  expect(editor.element()).toBe(editorElement);
  expect(preview.element().contains(editorElement)).toBe(true);
  await typeBody(editor, "A short post");

  // The first comment keeps every newline, blank lines included.
  const comment = "┏━━ ▶ TITLE ━━━━━\n┃ line\n\n┗━━ footer";
  const commentBox = preview.getByRole("textbox", { name: "First comment" });
  await commentBox.click();
  await userEvent.keyboard(
    "┏━━ ▶ TITLE ━━━━━{Shift>}{Enter}{/Shift}┃ line{Enter}{Enter}┗━━ footer",
  );
  await expect
    .poll(() => store.getSnapshot().workspace.documents[0]!.linkedInPost?.firstComment)
    .toBe(comment);

  // Signs go to the text that last had focus.
  await tools.getByRole("button", { name: "Signs", exact: true }).click();
  await tools.getByRole("searchbox", { name: "Search signs" }).fill("rocket");
  await tools.getByRole("button", { name: "Rocket", exact: true }).click();
  await expect
    .poll(() => store.getSnapshot().workspace.documents[0]!.linkedInPost?.firstComment)
    .toBe(`${comment}🚀`);
  await page.elementLocator(editor.element().querySelector("p")!).click();
  await userEvent.keyboard("{End}");
  await tools.getByRole("button", { name: "Rocket", exact: true }).click();
  await expect.poll(() => store.getSnapshot().workspace.documents[0]!.text).toBe("A short post🚀");
  await tools.getByRole("searchbox", { name: "Search signs" }).fill("");
  await page.elementLocator(editor.element().querySelector("p")!).click();
  await userEvent.keyboard(selectAll);
  await screen
    .getByRole("group", { name: "Draft styles" })
    .getByRole("button", { name: "Italic", exact: true })
    .click();
  await expect
    .element(page.elementLocator(editor.element().querySelector("[data-whisk-linkedin-style]")!))
    .toHaveTextContent("A short post🚀");

  // Phone, Laptop and Pure move the card between devices without replacing the editor.
  const frame = () => screen.container.querySelector(".whisk-li-frame")!;
  await screen.getByRole("button", { name: "Phone", exact: true }).click();
  expect(frame().classList.contains("whisk-li-phone")).toBe(true);
  await expect.element(preview).toBeVisible();
  expect(editor.element()).toBe(editorElement);
  await screen.getByRole("button", { name: "Laptop", exact: true }).click();
  expect(frame().classList.contains("whisk-li-laptop")).toBe(true);
  await expect.element(screen.getByText("Start a post", { exact: true })).toBeVisible();
  await screen.getByRole("button", { name: "Pure", exact: true }).click();
  await expect.poll(() => editorElement.closest("article")!.hidden).toBe(true);
  const pure = screen.getByRole("article", { name: "LinkedIn post as readers see it" });
  await expect.element(pure.getByText("𝘈 𝘴𝘩𝘰𝘳𝘵 𝘱𝘰𝘴𝘵🚀")).toBeVisible();
  await expect.element(pure.getByRole("textbox")).not.toBeInTheDocument();
  expect(editorElement.isConnected).toBe(true);
  await screen.getByRole("button", { name: "Laptop", exact: true }).click();
  await expect.element(preview).toBeVisible();
  expect(editor.element()).toBe(editorElement);

  // Focus hides the pane; Panel brings it back.
  await screen.getByRole("button", { name: "⤢ Focus" }).click();
  await expect.element(tools).not.toBeInTheDocument();
  await screen.getByRole("button", { name: "⤡ Panel" }).click();
  await expect.element(tools).toBeVisible();

  // The titlebar reopens the choice, and Page brings back the designed page.
  await destination.click();
  await screen.getByRole("button", { name: /^Page/ }).click();
  await expect.element(preview).not.toBeInTheDocument();
  await expect.element(screen.getByRole("button", { name: "Icons & styles" })).toBeVisible();
  expect(editor.element()).toBe(editorElement);
  await screen.getByRole("button", { name: /^Publish to Page/ }).click();
  await screen.getByRole("button", { name: /^LinkedIn post/ }).click();
  await expect.element(preview).toBeVisible();

  const reloaded = createWritingStore(storage).getSnapshot().workspace;
  const original = reloaded.documents.find((document) => document.id === originalId);
  expect(original?.text).toBe("A short post🚀");
  expect(original?.title).toBe("Working title");
  expect(original?.blocks[0]?.marks?.[0]?.linkedInStyle).toBe("italic");
  expect(original?.linkedInPost?.firstComment).toBe(`${comment}🚀`);
  expect(original?.publishDestination).toBe("linkedin");
  expect(reloaded.publishDevice).toBe("laptop");

  await page.viewport(390, 844);
  await expect.element(preview).toBeVisible();
  expect(screen.container.querySelector(".whisk-app")!.scrollWidth).toBeLessThanOrEqual(390);
});

it("places the “…more” fold under the third line at every device scale and expands Pure", async () => {
  await page.viewport(1440, 900);
  const { store, kit, assistant } = setup();
  const text = ["One", "Two", "Three"].join("\n");
  store.updateDocument(store.getSnapshot().workspace.activeDocumentId, (document) => ({
    ...document,
    text,
    blocks: [{ kind: "paragraph", text }],
    linkedInPost: { ...DEFAULT_LINKEDIN_POST, firstComment: "Short line\n" + "word ".repeat(40) },
  }));
  store.update((state) => ({ ...state, view: "designed", includeOutline: false }));
  await using screen = await render(
    <WritingWorkspace store={store} kit={kit} assistant={assistant} />,
  );
  const preview = screen.getByRole("article", { name: "LinkedIn post preview" });
  await expect.element(preview).toBeVisible();
  const card = preview.element() as HTMLElement;
  const fold = () => card.querySelector<HTMLElement>(".whisk-li-fold")!;
  // The fold sits between the third and fourth line, in the card's own pixels.
  const expected = () => {
    const lines = card.querySelectorAll(".whisk-editor > p")[0]!;
    const box = lines.getBoundingClientRect();
    const scale = card.getBoundingClientRect().height / card.offsetHeight;
    return (box.top - card.getBoundingClientRect().top) / scale + 60;
  };
  // Clicks just after a line of the post's text, which puts the caret at its end.
  const clickAfter = async (pick: (nodes: Text[]) => Text) => {
    const paragraph = card.querySelector<HTMLElement>(".whisk-editor > p")!;
    const walker = window.document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT);
    const nodes: Text[] = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) nodes.push(node as Text);
    const range = window.document.createRange();
    range.selectNodeContents(pick(nodes));
    const line = [...range.getClientRects()].at(-1)!;
    const box = paragraph.getBoundingClientRect();
    await userEvent.click(page.elementLocator(paragraph), {
      position: { x: line.right - box.left + 4, y: line.top + line.height / 2 - box.top },
    });
  };
  // Three lines fit above "…more"; a fourth, typed in the card, brings the fold.
  expect(fold().hidden).toBe(true);
  await clickAfter((nodes) => nodes.at(-1)!);
  await userEvent.keyboard("{Shift>}{Enter}{/Shift}Four");
  await expect.poll(() => fold().hidden).toBe(false);
  expect(Math.abs(fold().offsetTop - expected())).toBeLessThanOrEqual(2);
  const laptopTop = fold().offsetTop;
  await screen.getByRole("button", { name: "Phone", exact: true }).click();
  await expect.poll(() => Math.abs(fold().offsetTop - laptopTop)).toBeLessThanOrEqual(1);
  expect(card.getBoundingClientRect().height / card.offsetHeight).toBeLessThan(0.95);
  // Blank lines between paragraphs count as lines.
  await clickAfter((nodes) => nodes[0]!);
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => Math.abs(fold().offsetTop - laptopTop)).toBeLessThanOrEqual(1);
  expect(card.querySelectorAll(".whisk-editor > p").length).toBe(2);

  // A comment line that wraps at the device width is marked.
  const marks = () =>
    [...card.querySelectorAll(".whisk-li-comment-text [data-li-line]")].map((line) =>
      line.hasAttribute("data-wraps"),
    );
  await expect.poll(marks).toEqual([false, true]);

  await screen.getByRole("button", { name: "Pure", exact: true }).click();
  const pure = screen.getByRole("article", { name: "LinkedIn post as readers see it" });
  const more = pure.getByRole("button", { name: "…more" });
  await expect.element(more).toBeVisible();
  const clamped = pure.element().querySelector<HTMLElement>("[data-clamped]")!;
  expect(clamped.clientHeight).toBe(60);
  await more.click();
  await expect.element(more).not.toBeInTheDocument();
  expect(clamped.hasAttribute("data-clamped")).toBe(false);
  // Enter before a line break leaves the break opening the next paragraph.
  expect(clamped.textContent).toBe("One\n\n\nTwo\nThree\nFour");
  expect(clamped.clientHeight).toBe(120);
});

function paste(target: Element, data: Record<string, string | File>) {
  const clipboardData = new DataTransfer();
  for (const [type, value] of Object.entries(data))
    if (typeof value === "string") clipboardData.setData(type, value);
    else clipboardData.items.add(value);
  target.dispatchEvent(
    new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData }),
  );
}

it("pastes a LinkedIn post line for line and keeps multi-line pastes out of the title", async () => {
  await page.viewport(1440, 900);
  const { store, kit, assistant } = setup();
  const documentId = store.getSnapshot().workspace.activeDocumentId;
  const current = () =>
    store.getSnapshot().workspace.documents.find((document) => document.id === documentId)!;
  store.updateDocument(documentId, (document) => ({
    ...document,
    linkedInPost: DEFAULT_LINKEDIN_POST,
  }));
  store.update((state) => ({ ...state, view: "designed", includeOutline: false }));
  await using screen = await render(
    <WritingWorkspace store={store} kit={kit} assistant={assistant} />,
  );
  const preview = screen.getByRole("article", { name: "LinkedIn post preview" });
  await expect.element(preview).toBeVisible();
  const body = () => preview.element().querySelector(".whisk-editor > p")!;
  await page.elementLocator(body()).click();
  // LinkedIn's composer copies one paragraph per line, and the plain text doubles the breaks.
  paste(screen.getByRole("textbox", { name: "Your writing" }).element(), {
    "text/html":
      '<meta charset="utf-8"><div class="ql-editor"><p>2027 bliver et hårdt år.</p>\n<p>Vi har nu en teknologi.</p><p>Til gengæld bliver det SÅ fedt.</p></div>',
    "text/plain":
      "2027 bliver et hårdt år.\n\nVi har nu en teknologi.\n\nTil gengæld bliver det SÅ fedt.",
  });
  await expect
    .poll(() => current().blocks)
    .toEqual([
      {
        kind: "paragraph",
        text: "2027 bliver et hårdt år.\nVi har nu en teknologi.\nTil gengæld bliver det SÅ fedt.",
      },
    ]);
  expect(current().title).toBe("");
  // A blank line, protected or empty, parts paragraphs as it does on LinkedIn.
  paste(screen.getByRole("textbox", { name: "Your writing" }).element(), {
    "text/html": "<p><br></p><p>Next</p><p>⠀</p><p>Last</p>",
  });
  await expect
    .poll(() => current().blocks.map((block) => block.text))
    .toEqual([
      "2027 bliver et hårdt år.\nVi har nu en teknologi.\nTil gengæld bliver det SÅ fedt.\nNext",
      "Last",
    ]);

  // In Letters, a document without a destination keeps its paragraphs, out of the title.
  store.updateDocument(
    documentId,
    ({ linkedInPost: _post, publishDestination: _to, ...document }) => ({
      ...document,
      title: "",
      text: "",
      blocks: [{ kind: "paragraph", text: "" }],
    }),
  );
  store.update((state) => ({ ...state, view: "sparse" }));
  const title = () => screen.container.querySelector(".whisk-editor .whisk-title")!;
  await expect.poll(() => title().textContent).toBe("");
  await page.elementLocator(title()).click();
  paste(screen.getByRole("textbox", { name: "Your writing" }).element(), {
    "text/html": "<p>One</p><p>Two</p>",
    "text/plain": "One\nTwo",
  });
  await expect.poll(() => current().blocks.map((block) => block.text)).toEqual(["One", "Two"]);
  expect(current().title).toBe("");
  await page.elementLocator(title()).click();
  paste(screen.getByRole("textbox", { name: "Your writing" }).element(), {
    "text/plain": "A title",
  });
  await expect.poll(() => current().title).toBe("A title");
});

it("opens the LinkedIn profile from the post's author and takes a pasted picture", async () => {
  await page.viewport(1440, 900);
  const { store, kit, assistant } = setup();
  store.updateDocument(store.getSnapshot().workspace.activeDocumentId, (document) => ({
    ...document,
    linkedInPost: DEFAULT_LINKEDIN_POST,
  }));
  store.update((state) => ({ ...state, view: "designed", publishTab: "ship" }));
  await using screen = await render(
    <WritingWorkspace store={store} kit={kit} assistant={assistant} />,
  );
  const preview = screen.getByRole("article", { name: "LinkedIn post preview" });
  await expect.element(preview.getByText("Add your name and picture")).toBeVisible();
  await preview.getByRole("button", { name: "Edit your LinkedIn profile" }).click();
  const name = screen.getByRole("textbox", { name: "Name" });
  await expect.element(name).toHaveFocus();
  await userEvent.keyboard("Tue");
  await expect
    .poll(() => preview.element().querySelector(".whisk-li-who b")?.textContent)
    .toBe("Tue · You");
  await expect.element(preview.getByText("Add your name and picture")).not.toBeInTheDocument();

  const canvas = window.document.createElement("canvas");
  canvas.width = 4;
  canvas.height = 2;
  canvas.getContext("2d")!.fillRect(0, 0, 4, 2);
  const png = await new Promise<Blob>((resolve) => canvas.toBlob((blob) => resolve(blob!)));
  paste(name.element(), { picture: new File([png], "me.png", { type: "image/png" }) });
  await expect.poll(() => kit.getSnapshot().kit.profile.avatar).toMatch(/^data:image\/jpeg/);
  expect(kit.getSnapshot().kit.profile.name).toBe("Tue");
});

it("copies the post and first comment with protected blank lines in plain text and HTML", async () => {
  await page.viewport(1440, 900);
  const { store, kit, assistant } = setup();
  const text = "Hook line\nSecond line";
  store.updateDocument(store.getSnapshot().workspace.activeDocumentId, (document) => ({
    ...document,
    text: `${text}\nLast paragraph`,
    blocks: [
      { kind: "paragraph", text },
      { kind: "paragraph", text: "Last paragraph" },
    ],
    linkedInPost: { ...DEFAULT_LINKEDIN_POST, firstComment: "┏━━ Links\n┃\n┗━━ <end>" },
  }));
  store.update((state) => ({ ...state, view: "designed", publishTab: "ship" }));
  await using screen = await render(
    <WritingWorkspace store={store} kit={kit} assistant={assistant} />,
  );
  const checks = screen.getByRole("list", { name: "Checks" });
  await expect.element(checks.getByText("37 / 3,000 characters")).toBeVisible();
  await expect.element(checks.getByText("Blank lines protected for paste")).toBeVisible();
  const items: ClipboardItem[] = [];
  const write = vi.spyOn(navigator.clipboard, "write").mockImplementation(async (data) => {
    items.push(...data);
  });
  const read = async (type: string) => (await items.at(-1)!.getType(type)).text();
  try {
    await screen.getByRole("button", { name: "Copy post" }).click();
    await expect.element(screen.getByRole("status")).toHaveTextContent("Post copied");
    expect(items.at(-1)!.types).toEqual(["text/plain", "text/html"]);
    expect(await read("text/plain")).toBe("Hook line\nSecond line\n⠀\nLast paragraph");
    expect(await read("text/html")).toBe(
      "<p>Hook line</p><p>Second line</p><p>⠀</p><p>Last paragraph</p>",
    );
    await screen.getByRole("button", { name: "Copy first comment" }).click();
    await expect.element(screen.getByRole("status")).toHaveTextContent("First comment copied");
    expect(await read("text/plain")).toBe("┏━━ Links\n┃\n┗━━ <end>");
    expect(await read("text/html")).toBe("<p>┏━━ Links</p><p>┃</p><p>┗━━ &lt;end&gt;</p>");

    await screen.getByRole("checkbox", { name: "Protect blank lines" }).click();
    await expect.element(checks.getByText("Blank lines will collapse when pasted")).toBeVisible();
    await screen.getByRole("button", { name: "Copy post" }).click();
    await expect.poll(() => items.length).toBe(3);
    expect(await read("text/plain")).toBe("Hook line\nSecond line\n\nLast paragraph");
    expect(store.getSnapshot().workspace.preferences.protectBlankLines).toBe(false);
  } finally {
    write.mockRestore();
  }
  await expect
    .element(screen.getByRole("button", { name: /^Post \+ first comment to LinkedIn/ }))
    .toBeDisabled();
});

it("loads an earlier LinkedIn post with fields and keeps them editable in the card", async () => {
  await page.viewport(1440, 900);
  const { store, kit, storage, assistant } = setup();
  const id = store.getSnapshot().workspace.activeDocumentId;
  store.updateDocument(id, (document) => ({
    ...document,
    text: "The body",
    blocks: [{ kind: "paragraph", text: "The body" }],
    linkedInPost: {
      active: true,
      includeTitle: false,
      unicodeEmphasis: false,
      fields: [
        {
          id: "header",
          label: "Series heading",
          position: "before",
          decoration: "📌 ",
          text: "Notes 1",
          style: "bold",
        },
        {
          id: "footer",
          label: "Sign-off",
          position: "after",
          decoration: "→ ",
          text: "Next",
          style: "plain",
        },
      ],
    },
  }));
  // Stored as an earlier build wrote it: no first comment, destination, or Publish keys.
  const raw = JSON.parse(storage.getItem("whisk:writing:v1")!);
  raw.view = "designed";
  storage.setItem("whisk:writing:v1", JSON.stringify(raw));
  const restored = createWritingStore(storage);
  expect(restored.getSnapshot().error).toBeNull();
  await using screen = await render(
    <WritingWorkspace store={restored} kit={kit} assistant={assistant} />,
  );
  const preview = screen.getByRole("article", { name: "LinkedIn post preview" });
  await expect.element(preview.getByText("📌 𝗡𝗼𝘁𝗲𝘀 𝟭")).toBeVisible();
  await expect
    .element(
      page.elementLocator(
        preview.element().querySelector('.whisk-li-fields[data-position="after"] [data-li-line]')!,
      ),
    )
    .toHaveTextContent("→ Next");
  const field = preview.getByRole("textbox", { name: "Series heading" });
  await field.click();
  await userEvent.keyboard("{End}0");
  await expect
    .poll(() => restored.getSnapshot().workspace.documents[0]!.linkedInPost!.slotText?.header)
    .toBe("📌 Notes 10");
  await screen.getByRole("button", { name: "Ship", exact: true }).click();
  await expect
    .element(screen.getByRole("list", { name: "Checks" }).getByText("36 / 3,000 characters"))
    .toBeVisible();
  await screen.getByRole("button", { name: "Formats", exact: true }).click();
  await screen.getByRole("button", { name: "Save this post as a format" }).click();
  await screen.getByRole("textbox", { name: "Format name" }).fill("Migrated notes");
  await screen.getByRole("button", { name: "Save format" }).click();
  expect(kit.getSnapshot().kit.formats.some((format) => format.name === "Migrated notes")).toBe(
    true,
  );
});

it("applies a series format, picks a mood face, detaches/resets a slot, reorders slots, and starts the next post", async () => {
  await page.viewport(1440, 900);
  const { store, kit, assistant } = setup();
  const firstId = store.getSnapshot().workspace.activeDocumentId;
  const projectId = store.getSnapshot().workspace.documents[0]!.projectId;
  store.updateDocument(firstId, (document) => ({
    ...document,
    publishDestination: "linkedin",
    linkedInPost: { ...DEFAULT_LINKEDIN_POST },
  }));
  store.update((state) => ({ ...state, view: "designed", publishTab: "formats", leftOpen: false }));
  await using screen = await render(
    <WritingWorkspace store={store} kit={kit} assistant={assistant} />,
  );
  const tools = screen.getByRole("complementary", { name: "Publish tools" });
  const preview = screen.getByRole("article", { name: "LinkedIn post preview" });

  // Apply the default Series post format.
  await tools.getByRole("button", { name: /Series post/ }).click();
  await tools.getByRole("button", { name: "Apply to this post" }).click();
  const firstLine = preview.getByRole("textbox", { name: "First line" });
  await expect.element(firstLine).toHaveValue("▶ Series post · 01 ▰▱▱▱▱▱▱▱▱▱");
  const comment = preview.getByRole("textbox", { name: "First comment" });
  await expect
    .element(comment)
    .toHaveValue("┏━━ Series post\n┃\n┃ Links and notes\n┃\n┗━━ 01 of 10 ▰▱▱▱▱▱▱▱▱▱");

  // Choosing a face renders {face} live.
  await tools.getByRole("button", { name: /\(o_O\)/ }).click();
  await expect.element(firstLine).toHaveValue("▶ Series post · 01 ▰▱▱▱▱▱▱▱▱▱ (o_O)");

  // Editing a templated slot detaches it and offers Reset to template.
  await firstLine.click();
  await userEvent.keyboard("{End}!");
  await expect.element(firstLine).toHaveValue("▶ Series post · 01 ▰▱▱▱▱▱▱▱▱▱ (o_O)!");
  const reset = preview.getByRole("button", { name: /Reset to template/ });
  await expect.element(reset).toBeVisible();
  await reset.click();
  await expect.element(firstLine).toHaveValue("▶ Series post · 01 ▰▱▱▱▱▱▱▱▱▱ (o_O)");
  await expect.element(reset).not.toBeInTheDocument();

  // Keyboard reordering moves a slot and keeps focus on its grip.
  const hookGrip = tools.getByRole("button", { name: "Move Hook" });
  await hookGrip.click();
  await userEvent.keyboard("{ArrowUp}");
  expect(kit.getSnapshot().kit.formats[0]!.slots[0]!.kind).toBe("hook");

  // Next post creates a new document in the same project for episode 02, face cleared.
  await tools.getByRole("button", { name: "+ Next post (02)" }).click();
  const workspace = store.getSnapshot().workspace;
  expect(workspace.activeDocumentId).not.toBe(firstId);
  const second = workspace.documents.find((doc) => doc.id === workspace.activeDocumentId)!;
  expect(second.projectId).toBe(projectId);
  expect(second.linkedInPost?.episode).toBe(2);
  expect(second.linkedInPost?.face).toBeUndefined();
  await expect
    .element(preview.getByRole("textbox", { name: "First line" }))
    .toHaveValue("▶ Series post · 02 ▰▰▱▱▱▱▱▱▱▱");
  await expect
    .element(preview.getByRole("textbox", { name: "First comment" }))
    .toHaveValue("┏━━ Series post\n┃\n┃ Links and notes\n┃\n┗━━ 02 of 10 ▰▰▱▱▱▱▱▱▱▱");
});

it("saves selection to Mine, filters Signs with mono legend, edits Style and profile, and uploads series images in folder projects", async () => {
  await page.viewport(1440, 900);
  const { store, kit, storage, assistant } = setup();
  const { folders } = folderActions(store, storage);
  const writtenImages = new Map<string, { base64: string; mimeType: string }>();
  folders.images = {
    read: async (_folder, path) => writtenImages.get(path) ?? null,
    write: async (_folder, path, base64) => {
      writtenImages.set(path, { base64, mimeType: "image/png" });
    },
  };
  const docId = store.getSnapshot().workspace.activeDocumentId;
  store.updateDocument(docId, (document) => ({
    ...document,
    text: "Keep this phrase",
    blocks: [{ kind: "paragraph", text: "Keep this phrase" }],
    publishDestination: "linkedin",
    linkedInPost: { ...DEFAULT_LINKEDIN_POST },
  }));
  store.update((state) => ({ ...state, view: "designed", publishTab: "signs", leftOpen: false }));
  await using screen = await render(
    <WritingWorkspace store={store} kit={kit} folders={folders} assistant={assistant} />,
  );
  const tools = screen.getByRole("complementary", { name: "Publish tools" });
  const preview = screen.getByRole("article", { name: "LinkedIn post preview" });
  const editor = screen.getByRole("textbox", { name: "Your writing" });

  // Save selection to Mine from the post's selection toolbar.
  await page.elementLocator(editor.element().querySelector("p")!).click();
  await userEvent.keyboard(selectAll);
  await screen.getByRole("button", { name: "Save to Mine" }).click();
  await expect
    .element(tools.getByRole("button", { name: "Insert Keep this phrase" }))
    .toBeVisible();

  // Filter chips show mono legend for Frames.
  await tools.getByRole("button", { name: "Frames", exact: true }).click();
  await expect.element(tools.getByText(/Needs a monospace font/)).toBeVisible();

  // Style edits update the preview profile and persist house style.
  await tools.getByRole("button", { name: "Style", exact: true }).click();
  await tools.getByRole("textbox", { name: "Name" }).fill("Ada Lovelace");
  await tools.getByRole("textbox", { name: "Headline" }).fill("Analytical Engine");
  await tools.getByRole("textbox", { name: "House style" }).fill("Short lines.");
  expect(preview.element().querySelector(".whisk-li-who b")?.textContent).toBe(
    "Ada Lovelace · You",
  );
  await expect.element(preview.getByText("Analytical Engine")).toBeVisible();
  expect(kit.getSnapshot().kit.houseStyle).toBe("Short lines.");

  // Images tab prompts to save to a folder when browser-only, and uploads when folder-backed.
  await tools.getByRole("button", { name: "Formats", exact: true }).click();
  await tools.getByRole("button", { name: /Series post/ }).click();
  await tools.getByRole("button", { name: "Apply to this post" }).click();
  await tools.getByRole("button", { name: "Images", exact: true }).click();
  await expect.element(tools.getByText(/Save the project to a folder to add images/)).toBeVisible();
  // A pasted image in a browser-only project leads to the folder notice, never into the text.
  await tools.getByRole("button", { name: "Ship", exact: true }).click();
  const shot = new File([new Uint8Array([137, 80, 78, 71])], "shot.png", { type: "image/png" });
  paste(editor.element(), { picture: shot });
  await expect.element(tools.getByText(/Save the project to a folder to add images/)).toBeVisible();
  expect(writtenImages.size).toBe(0);

  const projectId = store.getSnapshot().workspace.documents[0]!.projectId;
  store.update((state) => ({
    ...state,
    projects: state.projects.map((project) =>
      project.id === projectId
        ? {
            ...project,
            folder: {
              environmentId: folders.primaryId!,
              projectId: ProjectId.make("folder-project"),
              path: "/writing/series",
            },
          }
        : project,
    ),
  }));
  await expect
    .element(tools.getByRole("button", { name: /Drop a GIF, PNG or MP4 for post 01/ }))
    .toBeVisible();
  const fileInput = tools
    .element()
    .querySelector<HTMLInputElement>('input[aria-label="Choose a series image"]')!;
  const png = new File([new Uint8Array([137, 80, 78, 71])], "day01.png", { type: "image/png" });
  const transfer = new DataTransfer();
  transfer.items.add(png);
  fileInput.files = transfer.files;
  fileInput.dispatchEvent(new Event("change", { bubbles: true }));
  await expect.poll(() => writtenImages.size).toBe(1);
  await expect.element(preview.getByRole("figure", { name: "Post image" })).toBeVisible();
  await expect
    .element(tools.getByRole("radio", { name: "Series · 01" }))
    .toHaveAttribute("aria-checked", "true");

  // An image pasted into the post text is saved beside the posts and shown instead.
  paste(editor.element(), { picture: shot });
  await expect.poll(() => writtenImages.size).toBe(2);
  const postImage = [...writtenImages.keys()].find((path) => path.startsWith("publish/posts/"))!;
  const linkedInPost = () =>
    store.getSnapshot().workspace.documents.find((document) => document.id === docId)!
      .linkedInPost!;
  expect(linkedInPost()).toMatchObject({ images: [postImage], shownImage: postImage });
  expect(store.getSnapshot().workspace.documents.find((d) => d.id === docId)!.text).toBe(
    "Keep this phrase",
  );
  await expect
    .element(tools.getByRole("radio", { name: "Image 1" }))
    .toHaveAttribute("aria-checked", "true");
  await expect.element(tools.getByRole("button", { name: "Copy image" })).toBeVisible();

  // Choosing no image leaves the format's empty slot; choosing again shows it.
  await tools.getByRole("radio", { name: "No image" }).click();
  await expect.element(preview.getByRole("figure", { name: "Image slot" })).toBeVisible();
  expect(linkedInPost().shownImage).toBe("");
  await tools.getByRole("radio", { name: "Image 1" }).click();
  await expect.element(preview.getByRole("figure", { name: "Post image" })).toBeVisible();
  await tools.getByRole("button", { name: "Ship", exact: true }).click();
  await expect.element(tools.getByRole("button", { name: "Copy image" })).toBeVisible();
  await tools.getByRole("button", { name: "Images", exact: true }).click();

  // Taking the post's image off shows the series image again; its file stays in the folder.
  await tools.getByRole("button", { name: "Take off this post" }).click();
  expect(linkedInPost().images).toEqual([]);
  expect(writtenImages.has(postImage)).toBe(true);
  await expect
    .element(tools.getByRole("radio", { name: "Series · 01" }))
    .toHaveAttribute("aria-checked", "true");
  await tools.getByRole("button", { name: "Take the image off post 01" }).click();
  await expect.element(preview.getByRole("figure", { name: "Image slot" })).toBeVisible();
});

it("sends toggled Publish context in the Editor tab, shows passages in the post, applies edits, and marks stale cards", async () => {
  await page.viewport(1440, 900);
  const { store, kit, assistant } = setup();
  const projectId = store.getSnapshot().workspace.documents[0]!.projectId;
  const firstId = store.getSnapshot().workspace.activeDocumentId;
  kit.update((current) => ({ ...current, houseStyle: "Short lines. Honest numbers." }));
  const seriesId = "series-diary";
  const format = kit.getSnapshot().kit.formats[0]!;
  const secondId = "post-02";
  const sentInputs: Parameters<NonNullable<WritingAssistant["conversation"]>["send"]>[0][] = [];
  const replyText = JSON.stringify({
    reply: "Two phone fixes and a face.",
    actions: [
      {
        kind: "replace_text",
        target: "hook",
        quote: "finished the game to the very end",
        replacement: "finished it",
        reason: "Line wraps on phone",
      },
      {
        kind: "replace_text",
        target: "comment",
        quote: "Links and notes",
        replacement: "Play here",
        reason: "Shorter CTA",
      },
      {
        kind: "set_face",
        face: "(o_O)",
        reason: "Mixed numbers",
      },
      {
        kind: "replace_text",
        target: "post",
        quote: "original closing line",
        replacement: "sharper closing line",
        reason: "Stronger finish",
      },
    ],
  });
  const turn = prepareWritingTurn(
    MessageId.make("pub-turn-1"),
    store.getSnapshot().workspace.documents[0]!,
    store.getSnapshot().workspace,
    { text: "Tighten for phone" },
  ).turn;

  store.update((state) => ({
    ...state,
    series: [
      {
        id: seriesId,
        projectId,
        name: "Launch diary",
        formatId: format.id,
        total: 10,
        current: 2,
        images: {},
      },
    ],
    documents: [
      {
        ...state.documents[0]!,
        id: firstId,
        title: "Day 01",
        text: "Yesterday we launched the game.",
        blocks: plainWritingBlocks("Yesterday we launched the game."),
        publishDestination: "linkedin",
        linkedInPost: {
          ...DEFAULT_LINKEDIN_POST,
          formatId: format.id,
          seriesId,
          episode: 1,
          slots: format.slots,
        },
      },
      {
        ...state.documents[0]!,
        id: secondId,
        title: "Day 02",
        text: "Here is the original closing line.",
        blocks: plainWritingBlocks("Here is the original closing line."),
        publishDestination: "linkedin",
        linkedInPost: {
          ...DEFAULT_LINKEDIN_POST,
          formatId: format.id,
          seriesId,
          episode: 2,
          slots: format.slots,
          slotText: { hook: "Almost everyone finished the game to the very end." },
        },
        conversation: {
          environmentId: EnvironmentId.make("env-publish"),
          threadId: ThreadId.make("thread-publish"),
          modelSelection: {
            instanceId: ProviderInstanceId.make("test-provider"),
            model: "test-model",
          },
          turns: [turn],
        },
      },
    ],
    activeDocumentId: secondId,
    view: "designed",
    publishTab: "editor",
    publishDevice: "pure",
    leftOpen: false,
  }));

  const editorAssistant: WritingAssistant = {
    ...assistant,
    available: true,
    conversation: {
      available: true,
      busy: false,
      error: null,
      modelLabel: "Editor Model",
      thread: null,
      messages: [
        {
          turn,
          status: "completed",
          text: replyText,
          streaming: false,
          earlierDraft: undefined,
        },
      ],
      send: async (input) => {
        sentInputs.push(input);
        return true;
      },
      stop: () => {},
    },
  };

  await using screen = await render(
    <WritingWorkspace store={store} kit={kit} assistant={editorAssistant} />,
  );
  const tools = screen.getByRole("complementary", { name: "Publish tools" });
  const editorPanel = tools.getByRole("region", { name: "Publish editor" });

  // Toggle chips reflect context; Extra context opens a paste area; toggling Style off excludes it.
  await expect.element(editorPanel.getByText("The editor sees")).toBeVisible();
  await expect.element(editorPanel.getByText(/Editor Model · suggestions only/)).toBeVisible();
  await editorPanel.getByRole("button", { name: "Style", exact: true }).click();
  await editorPanel.getByRole("button", { name: "Extra context", exact: true }).click();
  await editorPanel.getByRole("textbox", { name: "Extra context" }).fill("44% dropped in Q1");
  await editorPanel.getByRole("textbox", { name: "Ask the editor" }).fill("Check mobile wrap");
  await editorPanel.getByRole("button", { name: "Send", exact: true }).click();
  await expect.poll(() => sentInputs.length).toBe(1);
  expect(sentInputs[0]?.publish).toMatchObject({
    post: expect.stringContaining("Almost everyone finished"),
    comment: expect.stringContaining("Links and notes"),
    extraContext: "44% dropped in Q1",
    previousPost: expect.objectContaining({
      episode: 1,
      text: expect.stringContaining("Yesterday we launched"),
    }),
    render: expect.objectContaining({ phone: expect.any(Object), laptop: expect.any(Object) }),
    checks: expect.any(Array),
  });
  expect(sentInputs[0]?.publish?.style).toBeUndefined();

  // Before/after cards render del/ins and never apply automatically.
  const cards = editorPanel.element().querySelectorAll(".whisk-ed-sug");
  expect(cards.length).toBe(4);
  expect(cards[0]!.querySelector("del")?.textContent).toBe("the game to the very end");
  expect(cards[0]!.querySelector("ins")?.textContent).toBe("it");

  // Show in post switches away from Pure and highlights the passage in the editable card.
  await editorPanel.getByRole("button", { name: "Show in post" }).first().click();
  const preview = screen.getByRole("article", { name: "LinkedIn post preview" });
  await expect.element(preview).toBeVisible();
  await expect.poll(() => preview.element().querySelector("[data-editor-hl]") !== null).toBe(true);

  // Applying updates hook, comment, and face.
  const applyButtons = editorPanel.getByRole("button", { name: "Apply", exact: true });
  await applyButtons.nth(0).click();
  await expect
    .element(preview.getByRole("textbox", { name: "Hook" }))
    .toHaveValue("Almost everyone finished it.");
  await editorPanel.getByRole("button", { name: "Apply", exact: true }).nth(0).click();
  await expect
    .element(preview.getByRole("textbox", { name: "First comment" }))
    .toHaveValue("┏━━ Launch diary\n┃\n┃ Play here\n┃\n┗━━ 02 of 10 ▰▰▱▱▱▱▱▱▱▱");
  await editorPanel.getByRole("button", { name: "Apply", exact: true }).nth(0).click();
  await expect
    .element(preview.getByRole("textbox", { name: "First line" }))
    .toHaveValue("▶ Launch diary · 02 ▰▰▱▱▱▱▱▱▱▱ (o_O)");

  // Editing the post body marks the remaining card stale and hides Apply; Dismiss removes it.
  store.updateDocument(secondId, (doc) => ({
    ...doc,
    text: "A brand new ending.",
    blocks: plainWritingBlocks("A brand new ending."),
  }));
  await expect.element(editorPanel.getByText(/Stale ·/)).toBeVisible();
  await expect
    .element(editorPanel.getByRole("button", { name: "Apply", exact: true }))
    .not.toBeInTheDocument();
  await editorPanel.getByRole("button", { name: "Dismiss", exact: true }).click();
  await expect.element(editorPanel.getByText(/Stale ·/)).not.toBeInTheDocument();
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
  await screen.getByRole("button", { name: "Publish", exact: true }).click();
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
  await screen.getByRole("button", { name: "Message", exact: true }).click();
  await screen
    .getByRole("textbox", { name: "I am trying to…" })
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
  await panel.getByRole("button", { name: "Message", exact: true }).click();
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
  const right = screen.getByRole("complementary", { name: "Message, todos, and designer" });

  for (const [label, delta] of [
    ["Resize projects pane", 80],
    ["Resize message, todos, and designer pane", -90],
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
    name: "Message, todos, and designer",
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
    .getByRole("separator", { name: "Resize message, todos, and designer pane" })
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
    screen.getByRole("complementary", { name: /^Message, todos, and/ }),
    // Their text differs between views, so follow the elements themselves.
    screen.container.querySelector<HTMLElement>(".whisk-toolbar")!,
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
  for (const view of ["Publish", "Review"] as const) {
    await screen.getByRole("button", { name: view, exact: true }).click();
    await userEvent.hover(page.elementLocator(canvas));
    await act(() => vi.advanceTimersByTime(5_000));
    const controls =
      view === "Publish"
        ? chrome.with(1, screen.getByRole("complementary", { name: "Publish tools" }))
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

    for (const view of ["Publish", "Review"] as const) {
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
  await screen.getByRole("button", { name: "Message", exact: true }).click();
  await screen
    .getByRole("textbox", { name: "I am trying to…" })
    .fill("I am trying to explain a new idea.");
  await screen.getByRole("button", { name: "Designer", exact: true }).click();
  await screen.getByRole("textbox", { name: "Who is this for?" }).fill("curious readers");
  await screen.getByRole("textbox", { name: "Where is this for?" }).fill("A journal");
  await screen.getByRole("combobox", { name: "Page layout" }).selectOptions("note");
  await screen.getByRole("button", { name: "See it in Publish" }).click();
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
  for (const view of ["Letters", "Publish", "Review"]) {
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
  await screen.getByRole("button", { name: "Show message, todos, and designer" }).click();
  await screen.getByRole("textbox", { name: "I am trying to…" }).fill("Keep this thought.");
  await screen.getByRole("button", { name: "Close right pane" }).click();
  await screen.getByRole("button", { name: "Publish", exact: true }).click();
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

  // Review and Publish search their own text; the page's audience line is not the writing.
  for (const view of ["Review", "Publish"] as const) {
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

it("offers Just write and Write with purpose on a fresh start and reuses the blank document", async () => {
  await page.viewport(1440, 900);
  const { store, assistant } = setup();
  const done = vi.fn();
  await using screen = await render(
    <WritingWorkspace store={store} assistant={assistant} start={{ pending: true, done }} />,
  );
  const dialog = page.getByRole("dialog", { name: "What are you writing today?" });
  await expect.element(dialog).toBeVisible();
  await expect.element(dialog.getByText("Welcome to Whisk")).toBeVisible();
  expect(dialog.element().querySelector(".whisk-start-recent")).toBeNull();
  const before = store.getSnapshot().workspace.documents.map((item) => item.id);
  await dialog.getByRole("button", { name: /Just write/u }).click();
  await expect.element(dialog).not.toBeInTheDocument();
  expect(done).toHaveBeenCalledOnce();
  expect(store.getSnapshot().workspace.documents.map((item) => item.id)).toEqual(before);
  await expect.element(screen.getByRole("textbox", { name: "Your writing" })).toHaveFocus();
});

it("lists drafts to continue on the start dialog and opens the chosen one in Letters", async () => {
  await page.viewport(1440, 900);
  const { store, assistant } = setup();
  const standalone = store.getSnapshot().workspace.projects[0]!.id;
  store.update((state) => ({
    ...state,
    view: "review",
    documents: [
      ...state.documents,
      {
        ...state.documents[0]!,
        id: "older",
        title: "Older draft",
        text: "Finished thought.",
        updatedAt: "2026-01-01T10:00:00.000Z",
        projectId: standalone,
      },
      {
        ...state.documents[0]!,
        id: "latest",
        title: "Latest draft",
        text: "The part I was still writing when",
        updatedAt: "2026-06-01T10:00:00.000Z",
        projectId: standalone,
        todos: [{ id: "t", text: "Check the number", done: false, annotationId: null }],
      },
    ],
  }));
  await using screen = await render(
    <WritingWorkspace store={store} assistant={assistant} start={{ pending: true, done() {} }} />,
  );
  const dialog = page.getByRole("dialog", { name: "What are you writing today?" });
  const rows = dialog.getByRole("region", { name: "Continue" }).getByRole("button");
  await expect
    .element(rows.nth(0).getByText("Latest draft", { exact: false }).first())
    .toBeVisible();
  await expect.element(rows.nth(0).getByText("1 todo", { exact: false }).first()).toBeVisible();
  await expect
    .element(rows.nth(0).getByText("The part I was still writing when", { exact: false }).first())
    .toBeVisible();
  await expect
    .element(rows.nth(1).getByText("Older draft", { exact: false }).first())
    .toBeVisible();
  await rows.nth(1).click();
  await expect.element(dialog).not.toBeInTheDocument();
  expect(store.getSnapshot().workspace.activeDocumentId).toBe("older");
  expect(store.getSnapshot().workspace.view).toBe("sparse");
  await expect.element(screen.getByRole("textbox", { name: "Your writing" })).toHaveFocus();
});

it("writes a LinkedIn brief with purpose and lands in Letters with its outline and message", async () => {
  await page.viewport(1440, 900);
  const { store, assistant } = setup();
  await using screen = await render(
    <WritingWorkspace store={store} assistant={assistant} start={{ pending: true, done() {} }} />,
  );
  await page
    .getByRole("dialog", { name: "What are you writing today?" })
    .getByRole("button", { name: /Write with purpose/u })
    .click();
  const flow = page.getByRole("dialog", { name: "Write with purpose" });
  await expect.element(flow).toBeVisible();
  await flow
    .getByRole("textbox", { name: "I am trying to…" })
    .fill("I am trying to share what we learned");
  await userEvent.keyboard("{Enter}");
  await flow.getByRole("textbox", { name: "Who is this for?" }).fill("design leads");
  await flow.getByRole("button", { name: "Know of me" }).click();
  await flow.getByRole("button", { name: "Continue" }).click();
  await flow.getByRole("button", { name: /LinkedIn post/u }).click();
  await flow.getByRole("button", { name: "Continue" }).click();
  await flow.getByRole("textbox", { name: "so that…" }).fill("they reply");
  await expect
    .element(flow.getByLabelText("Your brief"))
    .toHaveTextContent(
      "I am trying to share what we learned for design leads on LinkedIn so that they reply.",
    );
  await flow.getByRole("button", { name: "Continue" }).click();
  await expect.element(flow.getByRole("button", { name: "Ask me three questions" })).toBeDisabled();
  await flow.getByRole("button", { name: "Continue" }).click();
  await expect
    .element(flow.getByRole("textbox", { name: "Section name" }).first())
    .toHaveValue("Hook");
  await flow.getByRole("checkbox", { name: "Keep First comment" }).click();
  await flow.getByRole("button", { name: "Move Proof up" }).click();
  await flow.getByRole("button", { name: "Start writing" }).click();
  await expect.element(flow).not.toBeInTheDocument();

  const state = store.getSnapshot().workspace;
  const document = state.documents.find((item) => item.id === state.activeDocumentId)!;
  expect(document.context).toBe("I am trying to share what we learned");
  expect(document.design.audience).toBe("design leads");
  expect(document.purpose).toEqual({ outcome: "they reply", familiarity: "knows-of" });
  expect(document.publishDestination).toBe("linkedin");
  expect(document.linkedInPost?.active).toBe(true);
  expect(document.assistance?.outline.map((item) => item.heading)).toEqual([
    "Hook",
    "Proof",
    "The point",
    "The ask",
  ]);
  expect(document.text).toBe("");
  expect(state.view).toBe("sparse");
  expect(state.includeOutline).toBe(true);
  expect(state.rightPanel).toBe("context");
  await expect.element(screen.getByRole("list", { name: "Where this piece is" })).toBeVisible();
  await expect.element(screen.getByRole("textbox", { name: "So that…" })).toHaveValue("they reply");
  await screen.getByRole("button", { name: /Open Publish/u }).click();
  expect(store.getSnapshot().workspace.view).toBe("designed");
});

it("picks a series in Write with purpose, pre-fills the brief, skips to Sharpen, and files the episode", async () => {
  await page.viewport(1440, 900);
  const { store, assistant } = setup();
  const seriesProject = { id: "proj-series", name: "Bliv forfremmet", folder: null };
  const series = {
    id: "ser-bliv",
    projectId: seriesProject.id,
    name: "Bliv forfremmet",
    formatId: SERIES_POST_FORMAT.id,
    total: 10,
    current: 3,
    images: {},
  };
  store.update((state) => ({
    ...state,
    projects: [...state.projects, seriesProject],
    series: [series],
    documents: [
      ...state.documents,
      {
        ...state.documents[0]!,
        id: "ep-3",
        projectId: seriesProject.id,
        title: "Day 3",
        text: "Earlier episode.",
        design: {
          ...state.documents[0]!.design,
          audience: "non-tech middle managers",
          destination: "LinkedIn post",
        },
        purpose: {
          outcome: "they play the game",
          familiarity: "stranger",
          attention: "glance",
        },
        publishDestination: "linkedin",
        linkedInPost: {
          ...DEFAULT_LINKEDIN_POST,
          active: true,
          formatId: SERIES_POST_FORMAT.id,
          seriesId: series.id,
          episode: 3,
          slots: SERIES_POST_FORMAT.slots,
          slotText: { hook: "Old hook" },
        },
      },
    ],
  }));

  await using screen = await render(
    <WritingWorkspace store={store} assistant={assistant} start={{ pending: true, done() {} }} />,
  );
  await page
    .getByRole("dialog", { name: "What are you writing today?" })
    .getByRole("button", { name: /Write with purpose/u })
    .click();
  const flow = page.getByRole("dialog", { name: "Write with purpose" });
  const picker = flow.getByRole("group", { name: "Part of a series" });
  await expect.element(picker).toBeVisible();
  await picker.getByRole("button", { name: /Bliv forfremmet/u }).click();

  await expect
    .element(flow.getByLabelText("Your brief"))
    .toHaveTextContent(
      "I am trying to … for non-tech middle managers on LinkedIn so that they play the game.",
    );
  // Still on the standalone project until finished so browsing never saves an empty file.
  const activeBefore = store
    .getSnapshot()
    .workspace.documents.find(
      (item) => item.id === store.getSnapshot().workspace.activeDocumentId,
    )!;
  expect(activeBefore.projectId).not.toBe(seriesProject.id);
  expect(activeBefore.contextProjectId).toBe(seriesProject.id);

  await flow
    .getByRole("textbox", { name: "I am trying to…" })
    .fill("capture an awkward AI dilemma");
  // Switching back to Standalone keeps the typed Aim and clears the pre-filled series fields.
  await picker.getByRole("button", { name: "Standalone" }).click();
  await expect
    .element(flow.getByRole("textbox", { name: "I am trying to…" }))
    .toHaveValue("capture an awkward AI dilemma");
  await expect
    .element(flow.getByLabelText("Your brief"))
    .toHaveTextContent("I am trying to capture an awkward AI dilemma for … on … so that ….");

  // Re-selecting the series restores the pre-filled brief and jumps straight to Sharpen.
  await picker.getByRole("button", { name: /Bliv forfremmet/u }).click();
  await flow.getByRole("button", { name: "Continue to Sharpen" }).click();
  await expect
    .element(flow.getByRole("heading", { name: "A few questions before you start" }))
    .toBeVisible();
  await flow.getByRole("button", { name: "Continue" }).click();
  await flow.getByRole("button", { name: "Start writing" }).click();
  await expect.element(flow).not.toBeInTheDocument();

  const finished = store.getSnapshot().workspace;
  const created = finished.documents.find((item) => item.id === finished.activeDocumentId)!;
  expect(created.projectId).toBe(seriesProject.id);
  expect(created.contextProjectId).toBeUndefined();
  expect(created.linkedInPost?.seriesId).toBe(series.id);
  expect(created.linkedInPost?.episode).toBe(4);
  expect(created.linkedInPost?.slotText).toEqual({});
  expect(finished.series?.find((item) => item.id === series.id)?.current).toBe(4);
  await expect
    .element(screen.getByRole("textbox", { name: "So that…" }))
    .toHaveValue("they play the game");
});
