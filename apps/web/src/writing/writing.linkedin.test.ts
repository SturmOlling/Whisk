import { expect, it } from "vite-plus/test";
import { DEFAULT_LINKEDIN_POST, linkedInPostText } from "./writing.linkedin";
import {
  decodeWritingDocument,
  documentMarkdown,
  newWritingDocument,
  type WritingBlock,
} from "./writing.logic";

it("exports LinkedIn emphasis while keeping links, tags, accents, and emoji intact", () => {
  const text = "✨ Bold 1 Açaí e\u0301 https://example.com/Ab #Writing @Reader hi@example.com";
  const linkStart = text.indexOf("https");
  const blocks: WritingBlock[] = [
    {
      kind: "paragraph",
      text,
      marks: [
        { start: 0, end: linkStart + 10, bold: true, italic: true },
        { start: linkStart + 10, end: text.length, bold: true, italic: false },
      ],
    },
    { kind: "bullet", text: "One" },
    { kind: "bullet", text: "Two" },
    { kind: "number", numberStart: 4, text: "Four" },
    { kind: "number", text: "Five" },
  ];
  const document = { title: "My draft", blocks };
  expect(linkedInPostText(document, { ...DEFAULT_LINKEDIN_POST, unicodeEmphasis: true })).toBe(
    "✨ 𝘽𝙤𝙡𝙙 1 𝘼ç𝙖í e\u0301 https://example.com/Ab #Writing @Reader hi@example.com\n\n• One\n• Two\n\n4. Four\n5. Five",
  );
  expect(linkedInPostText(document, DEFAULT_LINKEDIN_POST)).toContain(text);
});

it("round-trips the post settings in document metadata and keeps art spacing", () => {
  const draft = newWritingDocument("project");
  const document = {
    ...draft,
    title: "Update",
    linkedInPost: {
      ...DEFAULT_LINKEDIN_POST,
      includeTitle: true,
      fields: [
        {
          id: "header",
          label: "Series marker",
          position: "before",
          decoration: "  /\\\n /__\\\n",
          text: "CH 3",
          style: "doubleStruck",
        },
        {
          id: "footer",
          label: "Sign-off",
          position: "after",
          decoration: "→ ",
          text: "Next",
          style: "mono",
        },
      ],
    },
  } as const;
  const restored = decodeWritingDocument(JSON.stringify(document));
  expect(restored).toEqual(document);
  expect(linkedInPostText(restored, restored.linkedInPost!)).toBe(
    "  /\\\n /__\\\nℂℍ 𝟛\n\nUpdate\n\n→ 𝙽𝚎𝚡𝚝",
  );
  expect(decodeWritingDocument(JSON.stringify(draft)).linkedInPost).toBeUndefined();
});

it("keeps destination styles in metadata and preserves ordinary Markdown formatting", () => {
  const document = {
    ...newWritingDocument("project"),
    text: "A B C",
    blocks: [
      {
        kind: "paragraph",
        text: "A B C",
        marks: [
          { start: 0, end: 1, bold: true, italic: false, linkedInStyle: "doubleStruck" },
          { start: 1, end: 3, bold: true, italic: false },
          { start: 4, end: 5, bold: false, italic: false, linkedInStyle: "mono" },
        ],
      },
    ],
  } as const;
  const restored = decodeWritingDocument(JSON.stringify(document));
  expect(restored).toEqual(document);
  expect(documentMarkdown(restored)).toBe("# Untitled\n\n**A B** C\n");
  expect(linkedInPostText(restored, DEFAULT_LINKEDIN_POST)).toBe("𝔸 B 𝙲");
  expect(linkedInPostText(restored, { ...DEFAULT_LINKEDIN_POST, unicodeEmphasis: true })).toBe(
    "𝔸 𝗕 𝙲",
  );
});
