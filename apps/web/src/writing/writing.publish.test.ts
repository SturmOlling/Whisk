import { describe, expect, it } from "vite-plus/test";
import * as Schema from "effect/Schema";
import { DEFAULT_LINKEDIN_POST, LinkedInPost, linkedInPostText } from "./writing.linkedin";
import {
  addPostImage,
  choosePostImage,
  DEFAULT_LINKEDIN_KIT,
  SERIES_POST_FORMAT,
  applyLinkedInFormat,
  decodeLinkedInKit,
  editLinkedInComment,
  editLinkedInSlot,
  encodeLinkedInKit,
  linkedInFormatFromPost,
  migrateLinkedInFields,
  moveSlot,
  nextLinkedInPost,
  postImageChoices,
  postImagePath,
  progressBar,
  removePostImage,
  renderTemplate,
  resetLinkedInSlot,
  resolveLinkedInPost,
  seriesSlug,
  templateParts,
} from "./writing.publish";

const series = { name: "LAUNCH WEEK", total: 10, images: { "2": "publish/launch-week/02.gif" } };

describe("templates", () => {
  it("fills every variable exactly as the brief names them", () => {
    expect(
      renderTemplate("{nn}|{n}|{total}|{bar}|{face}|{first line}|{series}|{other}", {
        episode: 3,
        total: 5,
        face: "(o_O)",
        firstLine: "▶ LINE",
        series: "SERIES",
      }),
    ).toBe("03|3|5|▰▰▰▱▱|(o_O)|▶ LINE|SERIES|{other}");
    expect(renderTemplate("{nn}", { episode: 12 })).toBe("12");
    expect(renderTemplate("{nn}", { episode: 0 })).toBe("00");
    // Missing values render empty, and the line keeps no trailing spaces.
    expect(renderTemplate("▶ {series} · {nn} {bar} {face}\n┗━━ {face}", { episode: 1 })).toBe(
      "▶  · 01\n┗━━",
    );
  });

  it("draws a bar for every episode from 0 to the total", () => {
    const total = 10;
    for (let episode = 0; episode <= total; episode++) {
      const bar = progressBar(episode, total);
      expect([...bar]).toHaveLength(total);
      expect(bar).toBe("▰".repeat(episode) + "▱".repeat(total - episode));
      expect(renderTemplate("{bar}", { episode, total })).toBe(bar);
    }
    expect(progressBar(12, 10)).toBe("▰".repeat(10));
    expect(progressBar(-1, 3)).toBe("▱▱▱");
    expect(progressBar(1, 1)).toBe("▰");
  });

  it("splits a template so its variables can be highlighted", () => {
    expect(templateParts("▶ {series} · {nn}!")).toEqual([
      { text: "▶ ", variable: false },
      { text: "{series}", variable: true },
      { text: " · ", variable: false },
      { text: "{nn}", variable: true },
      { text: "!", variable: false },
    ]);
  });
});

describe("posts from formats", () => {
  const applied = applyLinkedInFormat(
    { ...DEFAULT_LINKEDIN_POST, face: "(o_O)" },
    SERIES_POST_FORMAT,
    { seriesId: "series", episode: 2 },
  );

  it("renders the first line, hook, image and first comment of a series post", () => {
    const post = editLinkedInSlot(applied, "hook", "Numbers are in.\nMost finished.", "");
    const resolved = resolveLinkedInPost(post, series);
    expect(resolved.before.map((part) => part.text)).toEqual([
      "▶ LAUNCH WEEK · 02 ▰▰▱▱▱▱▱▱▱▱ (o_O)",
      "Numbers are in.\nMost finished.",
    ]);
    // The first line runs straight into the hook; the body follows after a blank line.
    expect(
      linkedInPostText(
        { title: "", blocks: [{ kind: "paragraph", text: "The body." }] },
        post,
        resolved.around,
      ),
    ).toBe("▶ LAUNCH WEEK · 02 ▰▰▱▱▱▱▱▱▱▱ (o_O)\nNumbers are in.\nMost finished.\n\nThe body.");
    expect(resolved.comment).toMatchObject({
      text: "┏━━ LAUNCH WEEK\n┃\n┃ Links and notes\n┃\n┗━━ 02 of 10 ▰▰▱▱▱▱▱▱▱▱",
      detached: false,
    });
    expect(resolved.image).toMatchObject({
      caption: "LAUNCH WEEK · 02",
      path: "publish/launch-week/02.gif",
    });
    expect(resolved.hook?.rendered).toBe("Today's news, in one or two lines.");
  });

  it("detaches a slot edited in the card and resets it to the template", () => {
    const resolved = resolveLinkedInPost(applied, series);
    const firstLine = resolved.before[0]!;
    const edited = editLinkedInSlot(applied, "first-line", "▶ My own line", firstLine.rendered);
    const detached = resolveLinkedInPost(edited, series);
    expect(detached.before[0]).toMatchObject({ text: "▶ My own line", detached: true });
    // The edited line is what {first line} gives the comment template too.
    expect(
      resolveLinkedInPost(
        applyLinkedInFormat(edited, {
          ...SERIES_POST_FORMAT,
          slots: SERIES_POST_FORMAT.slots.map((slot) =>
            slot.kind === "first-comment" ? { ...slot, template: "┗━━ {first line}" } : slot,
          ),
        }),
        series,
      ).comment.text,
    ).toBe("┗━━ ▶ My own line");
    // A later episode moves the template, never the detached text.
    expect(resolveLinkedInPost({ ...edited, episode: 3 }, series).before[0]!.text).toBe(
      "▶ My own line",
    );
    const reset = resetLinkedInSlot(edited, "first-line");
    expect(resolveLinkedInPost(reset, series).before[0]).toMatchObject({
      text: firstLine.rendered,
      detached: false,
    });
    // Typing the template's text again follows the template once more.
    expect(
      editLinkedInSlot(edited, "first-line", firstLine.rendered, firstLine.rendered).slotText,
    ).toEqual({});
  });

  it("detaches and resets the first comment", () => {
    const rendered = resolveLinkedInPost(applied, series).comment.rendered!;
    const edited = editLinkedInComment(applied, "My own comment", rendered);
    expect(resolveLinkedInPost(edited, series).comment).toMatchObject({
      text: "My own comment",
      detached: true,
    });
    const reset = resetLinkedInSlot(edited, "first-comment");
    expect(reset.firstComment).toBeUndefined();
    expect(resolveLinkedInPost(reset, series).comment.text).toBe(rendered);
    expect(editLinkedInComment(edited, rendered, rendered).firstComment).toBeUndefined();
  });

  it("keeps an existing comment as the comment's own text when a format is applied", () => {
    const post = applyLinkedInFormat(
      { ...DEFAULT_LINKEDIN_POST, firstComment: "Written before" },
      SERIES_POST_FORMAT,
    );
    expect(resolveLinkedInPost(post).comment).toMatchObject({
      text: "Written before",
      detached: true,
    });
  });

  it("starts the next post with episode + 1, an empty hook, no face and the comment's template", () => {
    const current = editLinkedInComment(
      editLinkedInSlot(applied, "hook", "Today's hook", ""),
      "Edited comment",
      "",
    );
    const next = nextLinkedInPost(current, SERIES_POST_FORMAT);
    expect(next).toMatchObject({ formatId: "series-post", seriesId: "series", episode: 3 });
    expect(next.face).toBeUndefined();
    expect(next.firstComment).toBeUndefined();
    expect(next.slotText).toEqual({});
    const resolved = resolveLinkedInPost(next, series);
    expect(resolved.before.map((part) => part.text)).toEqual(["▶ LAUNCH WEEK · 03 ▰▰▰▱▱▱▱▱▱▱", ""]);
    expect(resolved.comment.text).toBe(
      "┏━━ LAUNCH WEEK\n┃\n┃ Links and notes\n┃\n┗━━ 03 of 10 ▰▰▰▱▱▱▱▱▱▱",
    );
  });

  it("moves slots in order, keeping their position relative to the body", () => {
    const moved = moveSlot(SERIES_POST_FORMAT.slots, 3, 0);
    expect(moved.map((slot) => [slot.kind, slot.position])).toEqual([
      ["image", "before"],
      ["first-line", "before"],
      ["hook", "before"],
      ["body", "before"],
      ["first-comment", "after"],
    ]);
  });

  it("saves a post as a format, with its comment as the template", () => {
    const format = linkedInFormatFromPost(
      { ...DEFAULT_LINKEDIN_POST, firstComment: "┏━━ Links\n┗━━ end" },
      "Weekly note",
      "single",
    );
    expect(format.name).toBe("Weekly note");
    expect(format.slots.map((slot) => [slot.kind, slot.template])).toEqual([
      ["body", ""],
      ["first-comment", "┏━━ Links\n┗━━ end"],
    ]);
  });
});

describe("earlier posts", () => {
  const fields = [
    {
      id: "header",
      label: "Series marker",
      position: "before",
      decoration: "Notes ",
      text: "CH 3",
      style: "doubleStruck",
    },
    {
      id: "footer",
      label: "Sign-off",
      position: "after",
      decoration: "→ ",
      text: "",
      style: "plain",
    },
  ] as const;

  it("turns fields into text slots that render exactly as before", () => {
    const migrated = migrateLinkedInFields({ ...DEFAULT_LINKEDIN_POST, fields });
    expect(migrated.fields).toEqual([]);
    expect(migrated.slots).toEqual([
      {
        id: "header",
        kind: "text",
        label: "Series marker",
        template: "Notes ",
        position: "before",
        style: "doubleStruck",
      },
      { id: "footer", kind: "text", label: "Sign-off", template: "→ ", position: "after" },
    ]);
    expect(migrated.slotText).toEqual({ header: "Notes CH 3", footer: "→ " });
    const resolved = resolveLinkedInPost(migrated);
    // The decoration keeps its own letters; only the field's text was styled.
    expect(resolved.around).toEqual({ before: ["Notes ℂℍ 𝟛"], after: ["→ "] });
    expect(resolved.before[0]).toMatchObject({ text: "Notes CH 3", detached: true });
    expect(migrateLinkedInFields(migrated)).toBe(migrated);
  });
});

describe("kit", () => {
  it("round-trips the default kit and refuses duplicate identities", () => {
    expect(decodeLinkedInKit(encodeLinkedInKit(DEFAULT_LINKEDIN_KIT))).toEqual(
      DEFAULT_LINKEDIN_KIT,
    );
    expect(DEFAULT_LINKEDIN_KIT.profile).toEqual({ name: "", headline: "" });
    expect(DEFAULT_LINKEDIN_KIT.faces.map((face) => `${face.glyph} ${face.mood}`)).toEqual([
      "(•‿•) launch",
      "(o_O) surprised",
      "(^_^) good",
      "(×_×) bad",
      "(¬_¬) thinking",
    ]);
    expect(() =>
      decodeLinkedInKit(
        JSON.stringify({
          ...DEFAULT_LINKEDIN_KIT,
          formats: [SERIES_POST_FORMAT, SERIES_POST_FORMAT],
        }),
      ),
    ).toThrow();
    expect(() => decodeLinkedInKit('{"version":2}')).toThrow();
    expect(() =>
      decodeLinkedInKit(
        JSON.stringify({
          ...DEFAULT_LINKEDIN_KIT,
          profile: { name: "", headline: "", avatar: "https://example.com/me.png" },
        }),
      ),
    ).toThrow();
  });

  it("names a series' image folder safely", () => {
    expect(seriesSlug({ id: "x", name: "Blív forfremmet · dagbog!" })).toBe(
      "bliv-forfremmet-dagbog",
    );
    expect(seriesSlug({ id: "a-b/c", name: "★★★" })).toBe("series-abc");
  });
});

describe("post images", () => {
  const post = { ...DEFAULT_LINKEDIN_POST, episode: 2 };

  it("shows the series image until the post chooses another, and none when asked", () => {
    expect(resolveLinkedInPost(post, series).image?.path).toBe("publish/launch-week/02.gif");
    const added = addPostImage(post, "publish/posts/launch-1a2b3c4d.png");
    expect(resolveLinkedInPost(added, series).image?.path).toBe(
      "publish/posts/launch-1a2b3c4d.png",
    );
    expect(postImageChoices(added, series)).toEqual([
      { path: "publish/launch-week/02.gif", source: "series" },
      { path: "publish/posts/launch-1a2b3c4d.png", source: "post" },
    ]);
    const back = choosePostImage(added, "publish/launch-week/02.gif");
    expect(resolveLinkedInPost(back, series).image?.path).toBe("publish/launch-week/02.gif");
    // No image and no image slot: the card has no image at all.
    expect(resolveLinkedInPost(choosePostImage(added, ""), series).image).toBeUndefined();
  });

  it("shows an added image in a post without a series", () => {
    const added = addPostImage(DEFAULT_LINKEDIN_POST, "publish/posts/post-1.png");
    expect(resolveLinkedInPost(added).image?.path).toBe("publish/posts/post-1.png");
    expect(addPostImage(added, "publish/posts/post-1.png").images).toHaveLength(1);
  });

  it("falls back to the series image when the shown image is taken off or missing", () => {
    const added = addPostImage(post, "publish/posts/a.png");
    const removed = removePostImage(added, "publish/posts/a.png");
    expect(removed.images).toEqual([]);
    expect(removed.shownImage).toBeUndefined();
    expect(resolveLinkedInPost(removed, series).image?.path).toBe("publish/launch-week/02.gif");
    const stale = { ...post, shownImage: "publish/posts/gone.png" };
    expect(resolveLinkedInPost(stale, series).image?.path).toBe("publish/launch-week/02.gif");
    // Taking off another image keeps the choice.
    const two = addPostImage(addPostImage(post, "publish/posts/a.png"), "publish/posts/b.png");
    expect(removePostImage(two, "publish/posts/a.png").shownImage).toBe("publish/posts/b.png");
  });

  it("keeps at most 20 images and none of them for the next post", () => {
    let many = DEFAULT_LINKEDIN_POST;
    for (let index = 0; index < 20; index++)
      many = addPostImage(many, `publish/posts/${index}.png`);
    expect(() => addPostImage(many, "publish/posts/more.png")).toThrow(/at most 20/);
    const next = nextLinkedInPost(many, undefined);
    expect(next.images).toBeUndefined();
    expect(next.shownImage).toBeUndefined();
  });

  it("round-trips through the document schema and keeps loading posts without images", () => {
    const added = addPostImage(post, "publish/posts/a.png");
    const decode = Schema.decodeUnknownSync(LinkedInPost);
    expect(decode(JSON.parse(JSON.stringify(added)))).toEqual(added);
    expect(decode({ ...post })).toEqual(post);
  });

  it("names post image files after the post", () => {
    expect(postImagePath("Twelve years · ready!", "1a2b3c4d", "png")).toBe(
      "publish/posts/twelve-years-ready-1a2b3c4d.png",
    );
    expect(postImagePath("", "1a2b3c4d", "gif")).toBe("publish/posts/post-1a2b3c4d.gif");
  });
});
