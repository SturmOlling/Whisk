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

export const LinkedInPost = Schema.Struct({
  active: Schema.Boolean,
  includeTitle: Schema.Boolean,
  unicodeEmphasis: Schema.Boolean,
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
  // Plain text pinned under the post by its author. Newlines are kept exactly.
  firstComment: Schema.optional(Schema.String.check(Schema.isMaxLength(LINKEDIN_COMMENT_LIMIT))),
});

export type LinkedInPostSettings = typeof LinkedInPost.Type;
export type LinkedInPostField = LinkedInPostSettings["fields"][number];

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

function styleText(text: string, styleAt: (offset: number) => typeof TextStyle.Type) {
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

export function linkedInFieldText(field: LinkedInPostField): string {
  return (
    field.decoration +
    (field.style === "plain" ? field.text : styleText(field.text, () => field.style))
  );
}

/**
 * A field is edited in the post as one text, its prefix followed by its text. An edit inside the
 * prefix changes the prefix and an edit inside the text changes the text, so a new post from
 * the same fields keeps its prefix.
 */
export function splitLinkedInFieldValue(
  field: Pick<LinkedInPostField, "decoration" | "text">,
  value: string,
): Pick<LinkedInPostField, "decoration" | "text"> {
  if (value.startsWith(field.decoration))
    return { decoration: field.decoration, text: value.slice(field.decoration.length) };
  if (value.endsWith(field.text))
    return { decoration: value.slice(0, value.length - field.text.length), text: field.text };
  return { decoration: value, text: "" };
}

export function linkedInPostText(
  document: Pick<WritingDocument, "title" | "blocks">,
  settings: LinkedInPostSettings,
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
  const before: string[] = [];
  const after: string[] = [];
  for (const field of settings.fields) {
    const content = linkedInFieldText(field);
    if (content.trim()) (field.position === "before" ? before : after).push(content);
  }
  return [...before, settings.includeTitle ? document.title : "", body.join("\n"), ...after]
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
