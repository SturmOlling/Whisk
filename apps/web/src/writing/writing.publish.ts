import * as Schema from "effect/Schema";
import { randomUUID } from "../lib/utils";
import {
  LINKEDIN_COMMENT_LIMIT,
  LINKEDIN_FIELD_LENGTH,
  LINKEDIN_MAX_EPISODE,
  LINKEDIN_POST_IMAGE_LIMIT,
  LINKEDIN_SLOT_LIMIT,
  LinkedInSlot,
  styleText,
  type LinkedInPostSettings,
  type LinkedInSlotKind,
} from "./writing.linkedin";

/*
 * Publish's reusable parts. The kit holds them once for the whole app: the profile shown in the
 * preview, faces, the author's saved signs, the house style and formats. A format is an ordered
 * list of slots with templates. A series is a format with a counter, stored with its project.
 * A post links to both and keeps the text it has of its own.
 */

const Id = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200));
const Short = Schema.String.check(Schema.isMaxLength(2_000));
const Count = Schema.Number.check(
  Schema.isInt(),
  Schema.isBetween({ minimum: 0, maximum: LINKEDIN_MAX_EPISODE }),
);

export const LinkedInFace = Schema.Struct({
  glyph: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(40)),
  mood: Schema.String.check(Schema.isMaxLength(40)),
});
export type LinkedInFace = typeof LinkedInFace.Type;

export const LinkedInSign = Schema.Struct({
  id: Id,
  label: Short,
  text: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(LINKEDIN_FIELD_LENGTH)),
});
export type LinkedInSign = typeof LinkedInSign.Type;

export const LinkedInFormat = Schema.Struct({
  id: Id,
  name: Short,
  kind: Schema.Literals(["series", "single"]),
  slots: Schema.Array(LinkedInSlot).check(Schema.isMaxLength(LINKEDIN_SLOT_LIMIT)),
  // How many posts have used this format, shown for single posts.
  uses: Schema.optional(Count),
});
export type LinkedInFormat = typeof LinkedInFormat.Type;

/** A small profile picture, downscaled in the browser; never a series image. */
const Avatar = Schema.String.check(
  Schema.isMaxLength(60_000),
  Schema.isPattern(/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/),
);

export const LinkedInKit = Schema.Struct({
  version: Schema.Literal(1),
  profile: Schema.Struct({ name: Short, headline: Short, avatar: Schema.optional(Avatar) }),
  faces: Schema.Array(LinkedInFace).check(Schema.isMaxLength(60)),
  signs: Schema.Array(LinkedInSign).check(Schema.isMaxLength(200)),
  houseStyle: Schema.String.check(Schema.isMaxLength(20_000)),
  formats: Schema.Array(LinkedInFormat).check(Schema.isMaxLength(100)),
});
export type LinkedInKit = typeof LinkedInKit.Type;

export const LinkedInSeries = Schema.Struct({
  id: Id,
  // The project that stores the series: the posts' storage project.
  projectId: Short,
  name: Short,
  formatId: Id,
  total: Schema.Number.check(
    Schema.isInt(),
    Schema.isBetween({ minimum: 1, maximum: LINKEDIN_MAX_EPISODE }),
  ),
  // The latest episode started.
  current: Count,
  // Images by episode number: project-relative paths of readable files.
  images: Schema.Record(Schema.String, Schema.String.check(Schema.isMaxLength(512))),
});
export type LinkedInSeries = typeof LinkedInSeries.Type;

const decodeKitJson = Schema.decodeUnknownSync(Schema.fromJsonString(LinkedInKit));

/** Reads a kit, refusing duplicate identities that would make edits ambiguous. */
export function decodeLinkedInKit(raw: string): LinkedInKit {
  const kit = decodeKitJson(raw);
  const unique = (ids: readonly string[]) => new Set(ids).size === ids.length;
  if (
    !unique(kit.formats.map((format) => format.id)) ||
    !unique(kit.signs.map((sign) => sign.id)) ||
    kit.formats.some((format) => !unique(format.slots.map((slot) => slot.id)))
  )
    throw new Error("The kit has duplicate identities.");
  return kit;
}

export function encodeLinkedInKit(kit: LinkedInKit): string {
  return `${JSON.stringify(kit, null, 2)}\n`;
}

export const TEMPLATE_VARIABLES = [
  ["{nn}", "Episode number, two digits"],
  ["{n}", "Episode number"],
  ["{total}", "Posts in the series"],
  ["{bar}", "Progress bar, ▰ done and ▱ to go"],
  ["{face}", "The post's face"],
  ["{first line}", "The rendered first line"],
  ["{series}", "The series name"],
] as const;
const VARIABLE = /\{(nn|n|total|bar|face|first line|series)\}/g;

export interface TemplateValues {
  readonly episode?: number | undefined;
  readonly total?: number | undefined;
  readonly face?: string | undefined;
  readonly firstLine?: string | undefined;
  readonly series?: string | undefined;
}

/** Filled and empty marks, one per post in the series. */
export function progressBar(episode: number, total: number): string {
  const length = Math.max(0, Math.min(LINKEDIN_MAX_EPISODE, Math.floor(total)));
  const done = Math.max(0, Math.min(length, Math.floor(episode)));
  return "▰".repeat(done) + "▱".repeat(length - done);
}

/** Fills a template. Unknown braces stay as written; a line's trailing spaces are dropped. */
export function renderTemplate(template: string, values: TemplateValues): string {
  return template
    .replace(VARIABLE, (_match, name: string) => {
      switch (name) {
        case "nn":
          return values.episode === undefined ? "" : String(values.episode).padStart(2, "0");
        case "n":
          return values.episode === undefined ? "" : String(values.episode);
        case "total":
          return values.total === undefined ? "" : String(values.total);
        case "bar":
          return values.episode === undefined || values.total === undefined
            ? ""
            : progressBar(values.episode, values.total);
        case "face":
          return values.face ?? "";
        case "first line":
          return values.firstLine ?? "";
        default:
          return values.series ?? "";
      }
    })
    .replace(/[^\S\n]+$/gm, "");
}

/** A template split into text and variables, for showing variables highlighted. */
export function templateParts(template: string): { text: string; variable: boolean }[] {
  const parts: { text: string; variable: boolean }[] = [];
  let offset = 0;
  for (const match of template.matchAll(VARIABLE)) {
    if (match.index > offset)
      parts.push({ text: template.slice(offset, match.index), variable: false });
    parts.push({ text: match[0], variable: true });
    offset = match.index + match[0].length;
  }
  if (offset < template.length) parts.push({ text: template.slice(offset), variable: false });
  return parts;
}

export const SLOT_KIND_LABELS = {
  "first-line": "First line",
  hook: "Hook",
  body: "Body",
  image: "Image",
  "first-comment": "First comment",
  text: "Text",
} satisfies Record<LinkedInSlotKind, string>;

/** Positions follow the order: slots above the body are before it, the rest after. */
export function normalizeSlots(slots: readonly LinkedInSlot[]): LinkedInSlot[] {
  const body = slots.findIndex((slot) => slot.kind === "body");
  return slots.map((slot, index) => {
    const position =
      body === -1 || slot.kind === "body" ? slot.position : index < body ? "before" : "after";
    return slot.position === position ? slot : { ...slot, position };
  });
}

export function moveSlot(slots: readonly LinkedInSlot[], from: number, to: number): LinkedInSlot[] {
  if (from === to || from < 0 || to < 0 || from >= slots.length || to >= slots.length)
    return [...slots];
  const next = [...slots];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved!);
  return normalizeSlots(next);
}

export function newSlot(kind: LinkedInSlotKind = "text"): LinkedInSlot {
  return {
    id: randomUUID(),
    kind,
    label: SLOT_KIND_LABELS[kind],
    template: "",
    position: "after",
  };
}

export interface ResolvedSlot {
  readonly slot: LinkedInSlot;
  /** What the author edits: the slot's own text, or the rendered template. */
  readonly text: string;
  /** What LinkedIn shows, with the slot's letters applied. */
  readonly shown: string;
  /** The template rendered for this post; for the hook, its placeholder. */
  readonly rendered: string;
  /** The slot keeps its own text instead of following the template. */
  readonly detached: boolean;
}

export interface ResolvedLinkedInPost {
  readonly values: TemplateValues;
  readonly before: readonly ResolvedSlot[];
  readonly after: readonly ResolvedSlot[];
  readonly hook: ResolvedSlot | undefined;
  /** The blocks LinkedIn gets around the body; a first line runs straight into its hook. */
  readonly around: { readonly before: readonly string[]; readonly after: readonly string[] };
  readonly comment: {
    readonly text: string;
    readonly slot: LinkedInSlot | undefined;
    readonly rendered: string | undefined;
    readonly detached: boolean;
  };
  readonly image:
    | { readonly slot: LinkedInSlot; readonly caption: string; readonly path: string | undefined }
    | undefined;
}

function shownText(slot: LinkedInSlot, text: string, rendered: string) {
  if (!slot.style) return text;
  const style = slot.style;
  // A prefix that still matches the template keeps its own characters, as earlier fields did.
  if (rendered && text.startsWith(rendered))
    return rendered + styleText(text.slice(rendered.length), () => style);
  return styleText(text, () => style);
}

export function resolveLinkedInPost(
  settings: LinkedInPostSettings,
  series?: Pick<LinkedInSeries, "name" | "total" | "images"> | undefined,
): ResolvedLinkedInPost {
  const slots = settings.slots ?? [];
  const own = settings.slotText ?? {};
  const body = slots.findIndex((slot) => slot.kind === "body");
  const base: TemplateValues = {
    episode: settings.episode,
    total: series?.total,
    face: settings.face,
    series: series?.name,
  };
  const resolve = (slot: LinkedInSlot, values: TemplateValues): ResolvedSlot => {
    if (slot.kind === "hook") {
      const text = own[slot.id] ?? "";
      return {
        slot,
        text,
        shown: shownText(slot, text, ""),
        rendered: slot.template,
        detached: false,
      };
    }
    const rendered = renderTemplate(slot.template, values);
    const text = own[slot.id] ?? rendered;
    return {
      slot,
      text,
      shown: shownText(slot, text, rendered),
      rendered,
      detached: own[slot.id] !== undefined && own[slot.id] !== rendered,
    };
  };
  const firstLineSlot = slots.find((slot) => slot.kind === "first-line");
  const firstLine = firstLineSlot ? resolve(firstLineSlot, base).shown : undefined;
  const values = { ...base, firstLine };
  const before: ResolvedSlot[] = [];
  const after: ResolvedSlot[] = [];
  slots.forEach((slot, index) => {
    if (slot.kind !== "first-line" && slot.kind !== "hook" && slot.kind !== "text") return;
    const position = body === -1 ? slot.position : index < body ? "before" : "after";
    (position === "before" ? before : after).push(resolve(slot, values));
  });
  const blocks = (parts: readonly ResolvedSlot[]) => {
    const result: string[] = [];
    parts.forEach((part, index) => {
      if (!part.shown.trim()) return;
      const previous = parts[index - 1];
      if (
        part.slot.kind === "hook" &&
        previous?.slot.kind === "first-line" &&
        previous.shown.trim()
      )
        result[result.length - 1] += `\n${part.shown}`;
      else result.push(part.shown);
    });
    return result;
  };
  const commentSlot = slots.find((slot) => slot.kind === "first-comment");
  const commentRendered = commentSlot
    ? renderTemplate(commentSlot.template, values).slice(0, LINKEDIN_COMMENT_LIMIT)
    : undefined;
  const imageSlot = slots.find((slot) => slot.kind === "image");
  const imagePath = shownPostImage(settings, series);
  return {
    values,
    before,
    after,
    hook: [...before, ...after].find((part) => part.slot.kind === "hook"),
    around: { before: blocks(before), after: blocks(after) },
    comment: {
      text: settings.firstComment ?? commentRendered ?? "",
      slot: commentSlot,
      rendered: commentRendered,
      detached:
        commentSlot !== undefined &&
        settings.firstComment !== undefined &&
        settings.firstComment !== commentRendered,
    },
    image:
      imageSlot || imagePath
        ? {
            slot: imageSlot ?? { ...newSlot("image"), id: "image" },
            caption: imageSlot ? renderTemplate(imageSlot.template, values) : "",
            path: imagePath,
          }
        : undefined,
  };
}

/** An image a post can show: one added to the post, or its series image for the episode. */
export interface PostImageChoice {
  readonly path: string;
  readonly source: "post" | "series";
}

/** The images a post can show, its series image first. */
export function postImageChoices(
  settings: LinkedInPostSettings,
  series?: Pick<LinkedInSeries, "images"> | undefined,
): readonly PostImageChoice[] {
  const seriesImage =
    settings.episode === undefined ? undefined : series?.images[String(settings.episode)];
  const own = (settings.images ?? []).filter((path) => path !== seriesImage);
  return [
    ...(seriesImage ? [{ path: seriesImage, source: "series" as const }] : []),
    ...own.map((path) => ({ path, source: "post" as const })),
  ];
}

/**
 * The image the post shows. Without a choice it is the series image for the episode; a choice
 * that is no longer among the post's images falls back to it too.
 */
function shownPostImage(
  settings: LinkedInPostSettings,
  series?: Pick<LinkedInSeries, "images"> | undefined,
): string | undefined {
  const choices = postImageChoices(settings, series);
  const seriesImage = choices.find((choice) => choice.source === "series")?.path;
  const shown = settings.shownImage;
  if (shown === "") return undefined;
  if (shown !== undefined && choices.some((choice) => choice.path === shown)) return shown;
  return seriesImage;
}

/** Adds an image to the post and shows it. */
export function addPostImage(settings: LinkedInPostSettings, path: string): LinkedInPostSettings {
  const images = settings.images ?? [];
  if (images.includes(path)) return { ...settings, shownImage: path };
  if (images.length >= LINKEDIN_POST_IMAGE_LIMIT)
    throw new Error(`A post can keep at most ${LINKEDIN_POST_IMAGE_LIMIT} images.`);
  return { ...settings, images: [...images, path], shownImage: path };
}

/** Takes an image off the post. Its file stays in the project folder. */
export function removePostImage(
  settings: LinkedInPostSettings,
  path: string,
): LinkedInPostSettings {
  const { shownImage, ...rest } = settings;
  return {
    ...rest,
    images: (settings.images ?? []).filter((item) => item !== path),
    ...(shownImage === undefined || shownImage === path ? {} : { shownImage }),
  };
}

/** Shows one of the post's images, or none with an empty path. */
export function choosePostImage(
  settings: LinkedInPostSettings,
  path: string,
): LinkedInPostSettings {
  return { ...settings, shownImage: path };
}

/**
 * Edits a slot in the card. Text that differs from the template detaches the slot; text equal to
 * it follows the template again.
 */
export function editLinkedInSlot(
  settings: LinkedInPostSettings,
  slotId: string,
  value: string,
  rendered: string,
): LinkedInPostSettings {
  const slot = settings.slots?.find((item) => item.id === slotId);
  if (!slot) return settings;
  const { [slotId]: _previous, ...rest } = settings.slotText ?? {};
  const keep = slot.kind === "hook" ? value !== "" : value !== rendered;
  return { ...settings, slotText: keep ? { ...rest, [slotId]: value } : rest };
}

/** The slot follows its template again. */
export function resetLinkedInSlot(
  settings: LinkedInPostSettings,
  slotId: string,
): LinkedInPostSettings {
  if (settings.slots?.find((slot) => slot.id === slotId)?.kind === "first-comment") {
    const { firstComment: _comment, ...rest } = settings;
    return rest;
  }
  const { [slotId]: _previous, ...rest } = settings.slotText ?? {};
  return { ...settings, slotText: rest };
}

/** Edits the first comment, which detaches it from a first-comment slot's template. */
export function editLinkedInComment(
  settings: LinkedInPostSettings,
  value: string,
  rendered: string | undefined,
): LinkedInPostSettings {
  if (rendered !== undefined && value === rendered) {
    const { firstComment: _comment, ...rest } = settings;
    return rest;
  }
  return { ...settings, firstComment: value };
}

/**
 * Uses a format for this post. Slots it shares with the post keep their text, and a comment
 * the post already has stays as the comment's own text.
 */
export function applyLinkedInFormat(
  settings: LinkedInPostSettings,
  format: LinkedInFormat,
  link: { seriesId?: string | undefined; episode?: number | undefined } = {},
): LinkedInPostSettings {
  const slots = normalizeSlots(format.slots);
  const ids = new Set(slots.map((slot) => slot.id));
  const { seriesId: _seriesId, episode: _episode, firstComment, ...rest } = settings;
  return {
    ...rest,
    slots,
    formatId: format.id,
    ...(link.seriesId === undefined ? {} : { seriesId: link.seriesId }),
    ...(link.episode === undefined ? {} : { episode: link.episode }),
    slotText: Object.fromEntries(
      Object.entries(settings.slotText ?? {}).filter(([id]) => ids.has(id)),
    ),
    ...(firstComment ? { firstComment } : {}),
  };
}

/**
 * The next post in a series: the same format, episode + 1, an empty hook, the first comment
 * following its template for the new episode, and no face yet.
 */
export function nextLinkedInPost(
  settings: LinkedInPostSettings,
  format: LinkedInFormat | undefined,
): LinkedInPostSettings {
  return {
    active: true,
    includeTitle: settings.includeTitle,
    unicodeEmphasis: settings.unicodeEmphasis,
    fields: [],
    slots: normalizeSlots(format?.slots ?? settings.slots ?? []),
    ...(settings.formatId === undefined ? {} : { formatId: settings.formatId }),
    ...(settings.seriesId === undefined ? {} : { seriesId: settings.seriesId }),
    episode: Math.min(LINKEDIN_MAX_EPISODE, (settings.episode ?? 0) + 1),
    slotText: {},
  };
}

/** A format made from this post: its slots, with its current comment as the comment's template. */
export function linkedInFormatFromPost(
  settings: LinkedInPostSettings,
  name: string,
  kind: LinkedInFormat["kind"],
): LinkedInFormat {
  const resolved = resolveLinkedInPost(settings);
  const slots: LinkedInSlot[] = settings.slots?.length
    ? settings.slots.map((slot) =>
        // A detached text slot's own text becomes the template.
        slot.kind === "text" && settings.slotText?.[slot.id] !== undefined
          ? { ...slot, template: settings.slotText[slot.id]! }
          : slot,
      )
    : [{ ...newSlot("body"), position: "before" }];
  if (!slots.some((slot) => slot.kind === "body")) {
    const after = slots.findIndex((slot) => slot.position === "after");
    slots.splice(after === -1 ? slots.length : after, 0, {
      ...newSlot("body"),
      position: "before",
    });
  }
  const comment = slots.findIndex((slot) => slot.kind === "first-comment");
  if (resolved.comment.text) {
    if (comment === -1)
      slots.push({ ...newSlot("first-comment"), template: resolved.comment.text });
    else slots[comment] = { ...slots[comment]!, template: resolved.comment.text };
  }
  return {
    id: randomUUID(),
    name: name.trim().slice(0, 200) || "My format",
    kind,
    slots: normalizeSlots(slots).slice(0, LINKEDIN_SLOT_LIMIT),
    uses: 1,
  };
}

/**
 * Earlier builds kept text around the post as fields: a decoration, text and a letter style.
 * Each becomes a text slot of the post whose template is the decoration and whose own text is
 * the decoration and text, so nothing is lost and the post renders as before.
 */
export function migrateLinkedInFields(settings: LinkedInPostSettings): LinkedInPostSettings {
  if (!settings.fields.length || settings.slots) return settings;
  const slotText: Record<string, string> = { ...settings.slotText };
  const used = new Set<string>();
  const slots = settings.fields.map((field): LinkedInSlot => {
    const id = field.id && field.id.length <= 200 && !used.has(field.id) ? field.id : randomUUID();
    used.add(id);
    const value = field.decoration + field.text;
    if (value.length <= LINKEDIN_FIELD_LENGTH) slotText[id] = value;
    return {
      id,
      kind: "text",
      label: field.label,
      template: field.decoration,
      position: field.position,
      ...(field.style === "plain" ? {} : { style: field.style }),
    };
  });
  return { ...settings, fields: [], slots, slotText };
}

// The default kit is generic, open source, and holds nobody's personal content.

const DEFAULT_FACES: readonly LinkedInFace[] = [
  { glyph: "(•‿•)", mood: "launch" },
  { glyph: "(o_O)", mood: "surprised" },
  { glyph: "(^_^)", mood: "good" },
  { glyph: "(×_×)", mood: "bad" },
  { glyph: "(¬_¬)", mood: "thinking" },
];

export const SERIES_POST_FORMAT: LinkedInFormat = {
  id: "series-post",
  name: "Series post",
  kind: "series",
  slots: [
    {
      id: "first-line",
      kind: "first-line",
      label: "First line",
      template: "▶ {series} · {nn} {bar} {face}",
      position: "before",
    },
    {
      id: "hook",
      kind: "hook",
      label: "Hook",
      template: "Today's news, in one or two lines.",
      position: "before",
    },
    { id: "body", kind: "body", label: "Body", template: "", position: "before" },
    {
      id: "image",
      kind: "image",
      label: "Image",
      template: "{series} · {nn}",
      position: "after",
    },
    {
      id: "first-comment",
      kind: "first-comment",
      label: "First comment",
      template: "┏━━ {series}\n┃\n┃ Links and notes\n┃\n┗━━ {nn} of {total} {bar}",
      position: "after",
      maxCharsPerLine: 31,
    },
  ],
};

export const DEFAULT_LINKEDIN_KIT: LinkedInKit = {
  version: 1,
  profile: { name: "", headline: "" },
  faces: DEFAULT_FACES,
  signs: [],
  houseStyle: "",
  formats: [SERIES_POST_FORMAT],
};

/** A file-safe name made from a title, or empty when nothing in it is safe. */
function fileSlug(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}

/** A file-safe folder name for a series' images. */
export function seriesSlug(series: Pick<LinkedInSeries, "id" | "name">): string {
  return fileSlug(series.name) || `series-${series.id.replace(/[^a-zA-Z0-9]/g, "").slice(0, 8)}`;
}

/** Where an image added to a post is kept in its project folder. */
export function postImagePath(title: string, id: string, extension: string): string {
  return `publish/posts/${fileSlug(title) || "post"}-${id}.${extension}`;
}
