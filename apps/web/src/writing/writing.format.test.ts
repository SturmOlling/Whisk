import { expect, it } from "vite-plus/test";
import { documentFromMarkdown } from "./writing.format";
import { decodeWritingDocument, documentMarkdown, newWritingDocument } from "./writing.logic";

const open = (markdown: string) =>
  decodeWritingDocument(
    JSON.stringify(
      documentFromMarkdown(markdown, { ...newWritingDocument("project"), fileName: "Draft.md" }),
    ),
  );

it("shows imported bold and italic as formatting instead of Markdown symbols", () => {
  const document = open(
    "# **Khoric** design\n\n*A new way of thinking*\n\n- **Designer** - Gives *shape*\n\nFrom Plato's *Timaeus*.\n",
  );
  expect(document.title).toBe("Khoric design");
  expect(document.text).not.toContain("*");
  expect(document.blocks).toEqual([
    { kind: "subtitle", text: "A new way of thinking" },
    {
      kind: "bullet",
      text: "Designer - Gives shape",
      marks: [
        { start: 0, end: 8, bold: true, italic: false },
        { start: 17, end: 22, bold: false, italic: true },
      ],
    },
    {
      kind: "paragraph",
      text: "From Plato's Timaeus.",
      marks: [{ start: 13, end: 20, bold: false, italic: true }],
    },
  ]);
});

it("combines nested bold and italic and keeps other inline source", () => {
  const document = open(
    "Text\n\n**bold *both*** and __[link](https://example.com)__ with `code`.\n",
  );
  expect(document.blocks[1]).toEqual({
    kind: "paragraph",
    text: "bold both and [link](https://example.com) with `code`.",
    marks: [
      { start: 0, end: 5, bold: true, italic: false },
      { start: 5, end: 9, bold: true, italic: true },
      { start: 14, end: 41, bold: true, italic: false },
    ],
  });
});

it("round-trips formatting through Markdown export", () => {
  const document = open(
    "# Title\n\nA **bold** start, an *italic* middle, and ***both*** at the end.\n\n> A *quoted* line\n\n1. **One**\n2. Two\n",
  );
  const again = open(documentMarkdown(document));
  expect(again.title).toBe(document.title);
  expect(again.blocks).toEqual(document.blocks);
});
