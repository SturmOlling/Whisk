/* oxlint-disable shadcn/no-unknown-classes -- Writing controls use the feature stylesheet. */
import { useImperativeHandle, useLayoutEffect, type Ref } from "react";
import { Extension, Mark, Node, type Editor } from "@tiptap/core";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { Fragment, Slice, type Node as ProseMirrorNode, type Schema } from "@tiptap/pm/model";
import { Plugin, Selection, TextSelection, type Transaction } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { is } from "effect/Schema";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { WritingBlock, WritingDocument } from "./writing.logic";
import type { WritingSelection } from "./WritingReview";
import { WRITING_FIND_IGNORE, WRITING_FIND_SCOPE } from "./writing.find";
import { writingEditorBlocks, writingEditorContent, writingOffsetAt } from "./writing.format";
import {
  clipboardHtmlLines,
  LinkedInLetterStyle,
  linkedInPastedParagraphs,
} from "./writing.linkedin";

const WritingDocumentNode = Node.create({
  name: "doc",
  topNode: true,
  content: "writingTitle block+",
});

const WritingTitle = Node.create({
  name: "writingTitle",
  content: "text*",
  marks: "",
  isolating: true,
  parseHTML: () => [{ tag: "h1[data-writing-title]", priority: 60 }],
  renderHTML: () => ["h1", { class: "whisk-title", "data-writing-title": "" }, 0],
  addKeyboardShortcuts() {
    const goToBody = () => {
      const { selection, doc } = this.editor.state;
      if (selection.$from.parent.type !== this.type || selection.$to.parent.type !== this.type)
        return false;
      return this.editor.commands.setTextSelection(
        Selection.near(doc.resolve(doc.firstChild!.nodeSize)).from,
      );
    };
    return { Enter: goToBody, "Shift-Enter": goToBody };
  },
});

const WritingStyles = Extension.create({
  name: "writingStyles",
  addProseMirrorPlugins: () => [
    new Plugin({
      filterTransaction: (transaction) =>
        !transaction.docChanged ||
        (transaction.doc.firstChild!.textContent.length <= 2_000 &&
          writingEditorBlocks(transaction.doc)
            .map((block) => block.text)
            .join("\n").length <= 200_000),
    }),
  ],
  addGlobalAttributes: () => [
    {
      types: ["heading"],
      attributes: {
        writingStyle: {
          default: null,
          keepOnSplit: false,
          parseHTML: (element) => element.getAttribute("data-writing-style"),
          renderHTML: (attributes) =>
            attributes.writingStyle ? { "data-writing-style": attributes.writingStyle } : {},
        },
      },
    },
  ],
});
const isLinkedInLetterStyle = is(LinkedInLetterStyle);
const LinkedInStyle = Mark.create({
  name: "linkedInStyle",
  addAttributes: () => ({ style: { default: null, rendered: false } }),
  parseHTML: () => [
    {
      tag: "span[data-whisk-linkedin-style]",
      getAttrs: (element) => {
        const style = element.getAttribute("data-whisk-linkedin-style");
        return isLinkedInLetterStyle(style) ? { style } : false;
      },
    },
  ],
  renderHTML: ({ mark }) => ["span", { "data-whisk-linkedin-style": mark.attrs.style }, 0],
});

const extensions = [
  StarterKit.configure({
    document: false,
    heading: { levels: [1, 2, 3] },
    underline: false,
    strike: false,
    code: false,
    codeBlock: false,
    horizontalRule: false,
    link: false,
    trailingNode: false,
  }),
  WritingDocumentNode,
  WritingTitle,
  WritingStyles,
  LinkedInStyle,
];

export interface WritingEditorHandle {
  focus: () => void;
  /** Puts the caret after the last word, where a resumed draft left off. */
  focusEnd: () => void;
  /** Selects a found passage, so closing find leaves the author on it. */
  selectRange: (range: Range) => void;
  format: (kind: WritingBlock["kind"] | "bold" | "italic") => void;
  insertText: (text: string) => void;
  setLinkedInStyle: (style: LinkedInLetterStyle | "plain") => void;
}

function selectBody({ tr }: { tr: Transaction }): boolean {
  const titleEnd = tr.doc.firstChild!.nodeSize;
  if (tr.selection.from < titleEnd) {
    const start = Selection.near(tr.doc.resolve(titleEnd)).from;
    const end = TextSelection.atEnd(tr.doc).to;
    const to = Math.max(start, Math.min(end, tr.selection.to));
    tr.setSelection(TextSelection.create(tr.doc, start, to));
  }
  return true;
}

/** A paste's lines as paragraphs of the post, its lines joined by hard breaks. */
function linkedInPasteSlice(schema: Schema, clipboard: DataTransfer): Slice | null {
  const html = clipboard.getData("text/html");
  const text = clipboard.getData("text/plain");
  if (!html && !text) return null;
  const lines = html
    ? clipboardHtmlLines(new DOMParser().parseFromString(html, "text/html").body)
    : text.split(/\r\n?|\n/);
  const paragraphs = linkedInPastedParagraphs(lines).map((paragraph) =>
    schema.nodes.paragraph!.create(
      null,
      paragraph
        .split("\n")
        .flatMap((line, index): ProseMirrorNode[] => [
          ...(index ? [schema.nodes.hardBreak!.create()] : []),
          ...(line ? [schema.text(line)] : []),
        ]),
    ),
  );
  return paragraphs.length ? new Slice(Fragment.from(paragraphs), 1, 1) : null;
}

/**
 * Pastes a post's text as LinkedIn's composer would take it, keeping each pasted line a line,
 * and never puts more than one line in the title: such a paste goes to the start of the body.
 * Text copied from Whisk's own editor keeps its paragraphs and formatting.
 */
function handleWritingPaste(
  view: EditorView,
  event: ClipboardEvent,
  slice: Slice,
  linkedIn: boolean,
): boolean {
  const clipboard = event.clipboardData;
  if (!clipboard) return false;
  const own = clipboard.getData("text/html").includes("data-pm-slice");
  const pasted = (linkedIn && !own && linkedInPasteSlice(view.state.schema, clipboard)) || slice;
  const { doc, selection } = view.state;
  const titleEnd = doc.firstChild!.nodeSize;
  const inTitle = selection.from < titleEnd;
  const lines = pasted.content.textBetween(0, pasted.content.size, "\n", "\n");
  if (!(inTitle && lines.includes("\n")) && pasted === slice) return false;
  const tr = view.state.tr;
  if (inTitle && lines.includes("\n")) {
    // The selected part of the title goes, and the paste lands where the body begins.
    const bodyStart = Selection.near(doc.resolve(titleEnd)).from;
    tr.setSelection(TextSelection.create(doc, bodyStart, Math.max(bodyStart, selection.to)));
    tr.replaceSelection(pasted);
    tr.delete(selection.from, Math.min(selection.to, titleEnd - 1));
  } else tr.replaceSelection(pasted);
  view.dispatch(tr.scrollIntoView().setMeta("paste", true).setMeta("uiEvent", "paste"));
  return true;
}

function selectionFor(editor: Editor, documentId: string): WritingSelection | null {
  const { from, to, empty } = editor.state.selection;
  if (empty) return null;
  const blocks = writingEditorBlocks(editor.state.doc);
  const source = blocks.map((block) => block.text).join("\n");
  const start = writingOffsetAt(editor.state.doc, from);
  const end = writingOffsetAt(editor.state.doc, to);
  if (!source.slice(start, end).trim()) return null;
  const style = editor.isActive("heading")
    ? (editor.getAttributes("heading").writingStyle ?? `h${editor.getAttributes("heading").level}`)
    : editor.isActive("bulletList")
      ? "bullet"
      : editor.isActive("orderedList")
        ? "number"
        : editor.isActive("blockquote")
          ? "quote"
          : "paragraph";
  return {
    documentId,
    source,
    start,
    end,
    format: style as WritingBlock["kind"],
    bold: editor.isActive("bold"),
    italic: editor.isActive("italic"),
    anchor: {
      contextElement: editor.view.dom,
      getBoundingClientRect: () => {
        const { from: currentFrom, to: currentTo } = editor.state.selection;
        const begin = editor.view.coordsAtPos(currentFrom);
        const finish = editor.view.coordsAtPos(currentTo);
        const sameLine = Math.abs(begin.top - finish.top) < 2;
        return new DOMRect(
          sameLine ? Math.min(begin.left, finish.left) : finish.left,
          finish.top,
          sameLine ? Math.abs(finish.left - begin.left) : 0,
          finish.bottom - finish.top,
        );
      },
    },
  };
}

export function WritingEditor({
  document,
  hidden,
  hideTitle = false,
  linkedInPaste = false,
  audience,
  readOnly = false,
  autoFocus = false,
  onChange,
  onSelect,
  ref,
}: {
  document: WritingDocument;
  hidden: boolean;
  hideTitle?: boolean;
  /** Pastes as LinkedIn's composer does, for a document that is a LinkedIn post. */
  linkedInPaste?: boolean;
  audience: string;
  readOnly?: boolean;
  autoFocus?: boolean;
  onChange: (writing: Pick<WritingDocument, "title" | "text" | "blocks">) => void;
  onSelect: (selection: WritingSelection | null) => void;
  ref: Ref<WritingEditorHandle>;
}) {
  const { title, blocks: storedBlocks } = document;
  const editor = useEditor({
    extensions,
    content: writingEditorContent(document),
    editable: !readOnly,
    autofocus: autoFocus ? "start" : false,
    editorProps: {
      attributes: {
        class: "whisk-editor",
        role: "textbox",
        "aria-label": "Your writing",
        "aria-multiline": "true",
        spellcheck: "true",
        [WRITING_FIND_SCOPE]: "",
      },
      handlePaste: (view, event, slice) => handleWritingPaste(view, event, slice, linkedInPaste),
      decorations: ({ doc }) =>
        audience
          ? DecorationSet.create(doc, [
              Decoration.widget(
                doc.firstChild!.nodeSize,
                (view) => {
                  const element = view.dom.ownerDocument.createElement("p");
                  element.className = "whisk-audience";
                  element.setAttribute(WRITING_FIND_IGNORE, "");
                  element.textContent = `For ${audience}`;
                  return element;
                },
                { key: audience },
              ),
            ])
          : null,
    },
    onUpdate: ({ editor: active }) => {
      const blocks = writingEditorBlocks(active.state.doc);
      onChange({
        title: active.state.doc.firstChild!.textContent,
        text: blocks.map((block) => block.text).join("\n"),
        blocks,
      });
      onSelect(selectionFor(active, document.id));
    },
    onFocus: ({ editor: active }) => {
      if (hideTitle && active.state.selection.from < active.state.doc.firstChild!.nodeSize)
        active.commands.command(selectBody);
    },
    onSelectionUpdate: ({ editor: active }) => {
      if (hideTitle && active.state.selection.from < active.state.doc.firstChild!.nodeSize)
        active.commands.command(selectBody);
      else onSelect(selectionFor(active, document.id));
    },
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- synchronizes externally loaded drafts and accepted outline passages into the controlled editor, without replacing its view on mode changes
  useLayoutEffect(() => {
    if (
      editor &&
      (editor.state.doc.firstChild!.textContent !== title ||
        JSON.stringify(writingEditorBlocks(editor.state.doc)) !== JSON.stringify(storedBlocks))
    )
      editor.commands.setContent(writingEditorContent({ title, blocks: storedBlocks }), {
        emitUpdate: false,
      });
    editor?.setEditable(!readOnly, false);
  }, [editor, title, storedBlocks, readOnly]);
  useImperativeHandle(
    ref,
    () => ({
      focus: () => {
        editor?.commands.focus();
      },
      focusEnd: () => {
        editor?.commands.focus("end");
      },
      selectRange: (range) => {
        if (!editor || !editor.view.dom.contains(range.startContainer)) return;
        const from = editor.view.posAtDOM(range.startContainer, range.startOffset);
        const to = editor.view.posAtDOM(range.endContainer, range.endOffset);
        editor.chain().focus(null, { scrollIntoView: false }).setTextSelection({ from, to }).run();
      },
      insertText: (text) => {
        if (!editor?.isEditable) return;
        const content = text
          .split("\n")
          .flatMap((line, index) => [
            ...(index ? [{ type: "hardBreak" }] : []),
            ...(line ? [{ type: "text", text: line }] : []),
          ]);
        editor.chain().focus().command(selectBody).insertContent(content).run();
      },
      setLinkedInStyle: (style) => {
        if (!editor?.isEditable) return;
        const chain = editor.chain().focus().command(selectBody);
        if (style === "plain") chain.unsetMark("linkedInStyle").run();
        else chain.setMark("linkedInStyle", { style }).run();
      },
      format: (kind) => {
        if (!editor) return;
        const chain = editor.chain().focus().command(selectBody);
        if (kind === "bold") chain.toggleBold().run();
        else if (kind === "italic") chain.toggleItalic().run();
        else if (kind === "bullet") {
          if (editor.isActive("bulletList")) chain.toggleBulletList().run();
          else chain.clearNodes().setParagraph().toggleBulletList().run();
        } else if (kind === "number") {
          if (editor.isActive("orderedList")) chain.toggleOrderedList().run();
          else chain.clearNodes().setParagraph().toggleOrderedList().run();
        } else if (kind === "quote") {
          if (editor.isActive("blockquote")) chain.toggleBlockquote().run();
          else chain.clearNodes().setParagraph().toggleBlockquote().run();
        } else if (kind === "paragraph") chain.clearNodes().setParagraph().run();
        else
          chain
            .clearNodes()
            .setHeading({ level: kind === "h3" ? 3 : kind === "h2" || kind === "subtitle" ? 2 : 1 })
            .updateAttributes("heading", {
              writingStyle: kind === "title" || kind === "subtitle" ? kind : null,
            })
            .run();
      },
    }),
    [editor],
  );
  return <EditorContent editor={editor} className="whisk-editor-host" hidden={hidden} />;
}
