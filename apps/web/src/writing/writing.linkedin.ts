import * as Schema from "effect/Schema";
import type { WritingBlock, WritingDocument } from "./writing.logic";

export const LinkedInLetterStyle = Schema.Literals([
  "bold",
  "italic",
  "boldItalic",
  "serifBold",
  "mono",
  "doubleStruck",
]);
const TextStyle = Schema.Union([Schema.Literal("plain"), LinkedInLetterStyle]);
export type LinkedInLetterStyle = typeof LinkedInLetterStyle.Type;

export const LINKEDIN_POST_LIMIT = 3_000;
const LINKEDIN_FIELD_LIMIT = 20;
export const LINKEDIN_FIELD_LENGTH = 2_000;
/** LinkedIn's limit for a comment, which the first comment is. */
export const LINKEDIN_COMMENT_LIMIT = 1_250;
const FieldText = Schema.String.check(Schema.isMaxLength(LINKEDIN_FIELD_LENGTH));

const SlotId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200));
export const LINKEDIN_SLOT_LIMIT = 30;
export const LINKEDIN_MAX_EPISODE = 999;
/** Candidate images a post keeps; LinkedIn itself takes up to 20 in one post. */
export const LINKEDIN_POST_IMAGE_LIMIT = 20;
const ImagePath = Schema.String.check(Schema.isMaxLength(512));

/**
 * One part of a post: the body (the draft), lines before or after it, the image, or the first
 * comment. A template may use the variables in `writing.publish.ts`.
 */
export const LinkedInSlot = Schema.Struct({
  id: SlotId,
  kind: Schema.Literals(["first-line", "hook", "body", "image", "first-comment", "text"]),
  label: FieldText,
  template: FieldText,
  // Before or after the body. Kept in step with the order whenever slots move.
  position: Schema.Literals(["before", "after"]),
  maxCharsPerLine: Schema.optional(
    Schema.Number.check(Schema.isInt(), Schema.isBetween({ minimum: 1, maximum: 1_000 })),
  ),
  // Letters for the slot's own text, kept from earlier posts' styled fields.
  style: Schema.optional(LinkedInLetterStyle),
});
export type LinkedInSlot = typeof LinkedInSlot.Type;
export type LinkedInSlotKind = LinkedInSlot["kind"];

export const LinkedInPost = Schema.Struct({
  active: Schema.Boolean,
  includeTitle: Schema.Boolean,
  unicodeEmphasis: Schema.Boolean,
  // Earlier builds' fields around the text. Loading moves them into `slots`, so this stays empty.
  fields: Schema.Array(
    Schema.Struct({
      id: FieldText,
      label: FieldText,
      position: Schema.Literals(["before", "after"]),
      decoration: FieldText,
      text: FieldText,
      style: TextStyle,
    }),
  ).check(Schema.isMaxLength(LINKEDIN_FIELD_LIMIT)),
  // Plain text pinned under the post by its author. Newlines are kept exactly. With a
  // first-comment slot it is the comment's own text, and absent while the comment follows its
  // template.
  firstComment: Schema.optional(Schema.String.check(Schema.isMaxLength(LINKEDIN_COMMENT_LIMIT))),
  // The post's slots, copied from its format when applied, or its own.
  slots: Schema.optional(Schema.Array(LinkedInSlot).check(Schema.isMaxLength(LINKEDIN_SLOT_LIMIT))),
  formatId: Schema.optional(SlotId),
  seriesId: Schema.optional(SlotId),
  episode: Schema.optional(
    Schema.Number.check(
      Schema.isInt(),
      Schema.isBetween({ minimum: 0, maximum: LINKEDIN_MAX_EPISODE }),
    ),
  ),
  // The face glyph chosen for this post; `{face}` renders it.
  face: Schema.optional(Schema.String.check(Schema.isMaxLength(40))),
  // Text a slot keeps for this post instead of its template: edited (detached) slots and the hook.
  slotText: Schema.optional(Schema.Record(Schema.String, FieldText)),
  // Images and clips added to this post: project-relative paths of readable files.
  images: Schema.optional(
    Schema.Array(ImagePath).check(Schema.isMaxLength(LINKEDIN_POST_IMAGE_LIMIT)),
  ),
  // The image the post shows: one of `images` or its series image. Empty shows none; absent
  // shows the series image for the episode, as posts did before they had their own.
  shownImage: Schema.optional(ImagePath),
});

export type LinkedInPostSettings = typeof LinkedInPost.Type;
export type LinkedInPostField = LinkedInPostSettings["fields"][number];
export type LinkedInTextStyle = typeof TextStyle.Type;

export const DEFAULT_LINKEDIN_POST: LinkedInPostSettings = {
  active: true,
  includeTitle: false,
  unicodeEmphasis: false,
  fields: [],
};

export const linkedInTextStyles = {
  plain: "Plain text",
  bold: "Bold · 𝗔𝗮",
  italic: "Italic · 𝘈𝘢",
  boldItalic: "Bold italic · 𝘼𝙖",
  serifBold: "Serif bold · 𝐀𝐚",
  mono: "Monospace · 𝙰𝚊",
  doubleStruck: "Double-struck · 𝔸𝕒",
} satisfies Record<typeof TextStyle.Type, string>;

const alphabets = {
  bold: { upper: 0x1d5d4, lower: 0x1d5ee, digit: 0x1d7ec },
  italic: { upper: 0x1d608, lower: 0x1d622 },
  boldItalic: { upper: 0x1d63c, lower: 0x1d656 },
  serifBold: { upper: 0x1d400, lower: 0x1d41a, digit: 0x1d7ce },
  mono: { upper: 0x1d670, lower: 0x1d68a, digit: 0x1d7f6 },
  doubleStruck: { upper: 0x1d538, lower: 0x1d552, digit: 0x1d7d8 },
} satisfies Record<
  Exclude<typeof TextStyle.Type, "plain">,
  { upper: number; lower: number; digit?: number }
>;
// Some double-struck capitals predate the mathematical alphabet and live in Letterlike Symbols.
const doubleStruckCapitals: Readonly<Record<string, string>> = {
  C: "ℂ",
  H: "ℍ",
  N: "ℕ",
  P: "ℙ",
  Q: "ℚ",
  R: "ℝ",
  Z: "ℤ",
};

const plainLetters = new Map<string, string>();
for (const [style, alphabet] of Object.entries(alphabets)) {
  for (let index = 0; index < 26; index++) {
    plainLetters.set(String.fromCodePoint(alphabet.upper + index), String.fromCharCode(65 + index));
    plainLetters.set(String.fromCodePoint(alphabet.lower + index), String.fromCharCode(97 + index));
  }
  if ("digit" in alphabet)
    for (let index = 0; index < 10; index++)
      plainLetters.set(
        String.fromCodePoint(alphabet.digit + index),
        String.fromCharCode(48 + index),
      );
  if (style === "doubleStruck")
    for (const [letter, glyph] of Object.entries(doubleStruckCapitals))
      plainLetters.set(glyph, letter);
}

/** Turns styled Unicode letters back into plain ones. */
export function plainLetterText(text: string): string {
  return [...text].map((character) => plainLetters.get(character) ?? character).join("");
}

/** Applies a letter style to plain text, or makes styled text plain again. */
export function letterStyledText(text: string, style: LinkedInTextStyle): string {
  const plain = plainLetterText(text);
  return style === "plain" ? plain : styleText(plain, () => style);
}

function styledCharacter(character: string, style: typeof TextStyle.Type) {
  if (style === "plain") return character;
  if (style === "doubleStruck" && doubleStruckCapitals[character])
    return doubleStruckCapitals[character];
  const alphabet = alphabets[style];
  const code = character.charCodeAt(0);
  if (code >= 65 && code <= 90) return String.fromCodePoint(alphabet.upper + code - 65);
  if (code >= 97 && code <= 122) return String.fromCodePoint(alphabet.lower + code - 97);
  if ("digit" in alphabet && code >= 48 && code <= 57)
    return String.fromCodePoint(alphabet.digit + code - 48);
  return character;
}

export function styleText(text: string, styleAt: (offset: number) => typeof TextStyle.Type) {
  // Match protected tokens before individual characters. The mark ranges use UTF-16 offsets.
  return text.replace(
    /((?:https?:\/\/|www\.)\S+|[#@][\p{L}\p{M}\p{N}_]+|(?<![\w.+-])[\w.+-]+@[\w.-]+\.[a-z]+)|([a-z0-9])(?![\p{M}\u200d])/giu,
    (match: string, protectedToken: string | undefined, _character: string, offset: number) =>
      protectedToken ? match : styledCharacter(match, styleAt(offset)),
  );
}

function styledBlock(block: WritingBlock, unicodeEmphasis: boolean) {
  const marks = block.marks;
  if (!marks?.some((mark) => unicodeEmphasis || mark.linkedInStyle)) return block.text;
  let markIndex = 0;
  return styleText(block.text, (offset) => {
    while (markIndex < marks.length && marks[markIndex]!.end <= offset) markIndex++;
    const mark = marks[markIndex];
    if (!mark || mark.start > offset) return "plain";
    if (mark.linkedInStyle) return mark.linkedInStyle;
    if (!unicodeEmphasis) return "plain";
    if (mark.bold && mark.italic) return "boldItalic";
    return mark.bold ? "bold" : "italic";
  });
}

/**
 * The post as LinkedIn receives it: the slots before the body, the title when included, the body,
 * then the slots after it. Parts are separated by a blank line.
 */
export function linkedInPostText(
  document: Pick<WritingDocument, "title" | "blocks">,
  settings: Pick<LinkedInPostSettings, "includeTitle" | "unicodeEmphasis">,
  around: { readonly before: readonly string[]; readonly after: readonly string[] } = {
    before: [],
    after: [],
  },
): string {
  const body: string[] = [];
  let number = 0;
  for (const [index, block] of document.blocks.entries()) {
    const list = block.kind === "bullet" || block.kind === "number";
    const text = styledBlock(block, settings.unicodeEmphasis);
    if (index && !(list && document.blocks[index - 1]?.kind === block.kind)) body.push("");
    if (block.kind === "number") {
      number =
        block.numberStart ?? (document.blocks[index - 1]?.kind === "number" ? number + 1 : 1);
      body.push(`${number}. ${text}`);
    } else if (block.kind === "bullet") body.push(`• ${text}`);
    else if (block.kind === "quote") body.push(`“${text}”`);
    else body.push(text);
  }
  return [
    ...around.before,
    settings.includeTitle ? document.title : "",
    body.join("\n"),
    ...around.after,
  ]
    .filter((part) => part.trim())
    .join("\n\n");
}

/** U+2800 BRAILLE PATTERN BLANK: LinkedIn keeps a line holding it, where it drops an empty one. */
const LINKEDIN_BLANK_LINE = "\u2800";

const escapeHtml = (text: string) =>
  text.replace(
    /[&<>"]/g,
    (character) => `&${{ "&": "amp", "<": "lt", ">": "gt", '"': "quot" }[character]};`,
  );

/**
 * The clipboard flavors for pasting into LinkedIn. LinkedIn's composer reads the HTML, one
 * paragraph per line, and collapses empty paragraphs unless a blank line carries U+2800.
 * Both flavors carry the same lines.
 */
export function linkedInClipboard(text: string, protectBlankLines: boolean) {
  // LinkedIn trims blank lines at either end, so they are not protected into the post.
  const lines = text
    .replace(/^(?:[^\S\n]*\n)+|(?:\n[^\S\n]*)+$/g, "")
    .split("\n")
    .map((line) => (protectBlankLines && !line.trim() ? LINKEDIN_BLANK_LINE : line));
  return {
    plain: lines.join("\n"),
    html: lines.map((line) => `<p>${line ? escapeHtml(line) : "<br>"}</p>`).join(""),
  };
}

const BLOCK_TAGS = new Set([
  "ADDRESS",
  "ARTICLE",
  "ASIDE",
  "BLOCKQUOTE",
  "DD",
  "DIV",
  "DL",
  "DT",
  "FIGCAPTION",
  "FIGURE",
  "FOOTER",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "HEADER",
  "HR",
  "LI",
  "MAIN",
  "OL",
  "P",
  "PRE",
  "SECTION",
  "TABLE",
  "TD",
  "TH",
  "TR",
  "UL",
]);
const SKIPPED_TAGS = new Set(["HEAD", "META", "NOSCRIPT", "SCRIPT", "STYLE", "TEMPLATE", "TITLE"]);

/**
 * The lines pasted HTML shows, read as LinkedIn's composer reads them: every block and every
 * line break ends a line, and an empty block is a blank line.
 */
export function clipboardHtmlLines(root: Node): string[] {
  const lines: string[] = [];
  let current = "";
  const flush = () => {
    lines.push(current.replace(/^ +| +$/g, "").replaceAll(" ", " "));
    current = "";
  };
  const visit = (node: Node, pre: boolean) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.textContent ?? "";
      if (!pre) current += text.replace(/[ \t\r\n\f]+/g, " ");
      else
        for (const [index, part] of text.split(/\r\n?|\n/).entries()) {
          if (index) flush();
          current += part;
        }
      return;
    }
    const element = node.nodeType === Node.ELEMENT_NODE ? (node as Element) : null;
    if (!element && node.nodeType !== Node.DOCUMENT_NODE && node.nodeType !== 11) return;
    const tag = element?.tagName.toUpperCase() ?? "";
    if (SKIPPED_TAGS.has(tag)) return;
    if (tag === "BR") {
      flush();
      return;
    }
    const block = BLOCK_TAGS.has(tag);
    if (block) {
      if (current.trim()) flush();
      else current = "";
    }
    const before = lines.length;
    for (const child of node.childNodes) visit(child, pre || tag === "PRE");
    if (!block) return;
    if (current.trim()) flush();
    else {
      current = "";
      // An empty paragraph is a blank line; one that ended in a line break already made it.
      if (lines.length === before) lines.push("");
    }
  };
  visit(root, false);
  if (current.trim()) flush();
  return lines;
}

/** A line that shows nothing, including a blank line protected for LinkedIn. */
const isBlankLine = (line: string) => !line.replaceAll(LINKEDIN_BLANK_LINE, "").trim();

/**
 * Pasted lines as the post's paragraphs, the way LinkedIn's composer takes them: the first line
 * continues the line being written, lines that follow each other stay one paragraph, joined by
 * line breaks, and a blank line starts the next paragraph. Further blank lines open that
 * paragraph, and blank lines at the end are dropped.
 */
export function linkedInPastedParagraphs(lines: readonly string[]): string[] {
  if (lines.every(isBlankLine)) return [];
  const paragraphs: string[] = [];
  let current: string[] = [];
  let blanks = 0;
  for (const [index, line] of lines.entries()) {
    if (index && isBlankLine(line)) {
      blanks += 1;
      continue;
    }
    if (blanks) {
      paragraphs.push(current.join("\n"));
      current = Array.from({ length: blanks - 1 }, () => "");
    }
    current.push(isBlankLine(line) ? "" : line);
    blanks = 0;
  }
  paragraphs.push(current.join("\n"));
  return paragraphs;
}
