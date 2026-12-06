import { expect, it } from "vite-plus/test";
import {
  DEFAULT_LINKEDIN_POST,
  LINKEDIN_COMMENT_LIMIT,
  linkedInClipboard,
  letterStyledText,
  linkedInPastedParagraphs,
  linkedInPostText,
  plainLetterText,
} from "./writing.linkedin";
import { resolveLinkedInPost } from "./writing.publish";
import {
  decodeWritingDocument,
  documentMarkdown,
  newWritingDocument,
  writingPublishDestination,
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
  // Fields from earlier builds load as the post's own text slots and render as before.
  const restored = decodeWritingDocument(JSON.stringify(document));
  expect(restored.linkedInPost!.fields).toEqual([]);
  expect(restored.linkedInPost!.slots!.map((slot) => [slot.id, slot.template, slot.style])).toEqual(
    [
      ["header", "  /\\\n /__\\\n", "doubleStruck"],
      ["footer", "→ ", "mono"],
    ],
  );
  expect(restored.linkedInPost!.slotText).toEqual({
    header: "  /\\\n /__\\\nCH 3",
    footer: "→ Next",
  });
  expect(
    linkedInPostText(
      restored,
      restored.linkedInPost!,
      resolveLinkedInPost(restored.linkedInPost!).around,
    ),
  ).toBe("  /\\\n /__\\\nℂℍ 𝟛\n\nUpdate\n\n→ 𝙽𝚎𝚡𝚝");
  // Loading again changes nothing.
  expect(decodeWritingDocument(JSON.stringify(restored))).toEqual(restored);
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

it("copies one paragraph per line and protects blank lines with U+2800 in both flavors", () => {
  const text = "\n▶ SERIES · DAY 02\nHook\n\n  \nBody & <more>\n\n";
  expect(linkedInClipboard(text, true)).toEqual({
    plain: "▶ SERIES · DAY 02\nHook\n\u2800\n\u2800\nBody & <more>",
    html: "<p>▶ SERIES · DAY 02</p><p>Hook</p><p>\u2800</p><p>\u2800</p><p>Body &amp; &lt;more&gt;</p>",
  });
  expect(linkedInClipboard(text, false)).toEqual({
    plain: "▶ SERIES · DAY 02\nHook\n\n  \nBody & <more>",
    html: "<p>▶ SERIES · DAY 02</p><p>Hook</p><p><br></p><p>  </p><p>Body &amp; &lt;more&gt;</p>",
  });
  // A first comment keeps its frame exactly, line by line.
  const comment = "┏━━ ▶ BLIV FORFREMMET ━━━━━\n┃\n┃ 🎮 SPIL DET\n┗━━ DAG 02";
  expect(linkedInClipboard(comment, true).plain).toBe(comment);
  expect(linkedInClipboard(comment, true).html).toBe(
    "<p>┏━━ ▶ BLIV FORFREMMET ━━━━━</p><p>┃</p><p>┃ 🎮 SPIL DET</p><p>┗━━ DAG 02</p>",
  );
});

it("styles selected letters for LinkedIn and turns styled letters plain again", () => {
  expect(letterStyledText("Bold 12, café #tag", "bold")).toBe("𝗕𝗼𝗹𝗱 𝟭𝟮, 𝗰𝗮𝗳é #tag");
  expect(letterStyledText("𝗕𝗼𝗹𝗱 𝟭𝟮", "italic")).toBe("𝘉𝘰𝘭𝘥 12");
  expect(letterStyledText("ℂℍ 𝟛 𝙽𝚎𝚡𝚝", "plain")).toBe("CH 3 Next");
  expect(plainLetterText("(o_O) ▰▱ ┃")).toBe("(o_O) ▰▱ ┃");
});

it("stores the first comment exactly and rejects one over LinkedIn's comment limit", () => {
  const draft = newWritingDocument("project");
  const firstComment = "┏━━ Title\n┃\n\n┗━━ end  ";
  const document = { ...draft, linkedInPost: { ...DEFAULT_LINKEDIN_POST, firstComment } };
  expect(decodeWritingDocument(JSON.stringify(document)).linkedInPost?.firstComment).toBe(
    firstComment,
  );
  expect(() =>
    decodeWritingDocument(
      JSON.stringify({
        ...draft,
        linkedInPost: {
          ...DEFAULT_LINKEDIN_POST,
          firstComment: "x".repeat(LINKEDIN_COMMENT_LIMIT + 1),
        },
      }),
    ),
  ).toThrow();
});

it("keeps each document's Publish destination, including documents from before the choice", () => {
  const draft = newWritingDocument("project");
  expect(writingPublishDestination(draft)).toBeNull();
  expect(writingPublishDestination({ ...draft, publishDestination: "page" })).toBe("page");
  expect(writingPublishDestination({ ...draft, linkedInPost: DEFAULT_LINKEDIN_POST })).toBe(
    "linkedin",
  );
  // An earlier LinkedIn post switched back to the page, and an earlier designed page.
  expect(
    writingPublishDestination({
      ...draft,
      linkedInPost: { ...DEFAULT_LINKEDIN_POST, active: false },
    }),
  ).toBe("page");
  expect(writingPublishDestination({ ...draft, design: { ...draft.design, layout: "note" } })).toBe(
    "page",
  );
});

it("pastes lines as LinkedIn shows them: following lines stay together, blank lines part them", () => {
  expect(linkedInPastedParagraphs(["One", "Two", "Three"])).toEqual(["One\nTwo\nThree"]);
  // The first line continues the line being written, so a leading blank line breaks it.
  expect(linkedInPastedParagraphs(["", "One", "", "Two", "Three", " "])).toEqual([
    "\nOne",
    "Two\nThree",
  ]);
  expect(linkedInPastedParagraphs(["", "", "One"])).toEqual(["", "One"]);
  // A protected blank line is a blank line, and further blank lines open the next paragraph.
  expect(linkedInPastedParagraphs(["One", "\u2800", "", "Two"])).toEqual(["One", "\nTwo"]);
  expect(linkedInPastedParagraphs(["", "\u2800"])).toEqual([]);
});
