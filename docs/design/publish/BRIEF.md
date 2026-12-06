# Publish: brief

The approved design is `docs/design/publish/mockup.html`. Open it in a browser at
1440px or wider. Match its layout, proportions and behaviour. Where this brief and
the mockup disagree, this brief wins.

The author's words, which explain the goal: they write a LinkedIn series and want
a recognisable look (first line, faces, a framed first comment, signs) stored once
and reused. The old Designer LinkedIn controls (`WritingLinkedIn.tsx`,
`WritingDesignPalette.tsx`, `WritingDesignControls.tsx`) were rejected because the
preview did not look like LinkedIn, the sign palette lacked faces, bars and frames,
and pasting the copied text into LinkedIn lost every blank line.

## Concepts

| Layer                 | Holds                                                                      | Saved                   |
| --------------------- | -------------------------------------------------------------------------- | ----------------------- |
| Destination           | Preview frames, limits, how text is sent                                   | Code                    |
| Kit (per destination) | Profile (name, headline, avatar), faces, saved signs, house style, formats | Once for the whole app  |
| Format                | Ordered slots, each with a template                                        | In the kit              |
| Series                | A format + counter + variables + images                                    | In the project folder   |
| Post                  | The document, with its destination, format, series and episode             | The document (existing) |

- **Slots** for LinkedIn: `first-line`, `hook`, `body` (the draft itself), `image`,
  `first-comment`, plus free `text` slots. A slot has a label, a template, an
  optional max characters per line (used by checks), and whether it sits before
  or after the body.
- **Template variables:** `{nn}` episode number zero-padded to 2, `{n}` unpadded,
  `{total}`, `{bar}` filled/empty progress (`▰`/`▱`, length = series total),
  `{face}` the post's chosen face, `{first line}` the rendered first line.
- **Faces** have a glyph and a mood name (launch, surprised, good, bad, thinking…).
  The post picks one; `{face}` renders it.
- **Next post** in a series creates a new document in the same project with
  episode + 1, the same format, empty hook, the first comment rendered for the new
  episode, and the face cleared.
- A templated slot can be edited directly in the preview. Editing detaches it
  (the slot keeps its own text) and shows a small "Reset to template" action.
- Existing `linkedInPost.fields` (before/after fields with decoration) must keep
  loading. Migrate them to free text slots on that document without data loss.
  Old version-one drafts and backups must keep loading, as the project rules say.

### Storage

- **Kit:** one file for the whole app, `publish/linkedin-kit.json` under Whisk's
  home (`~/.whisk-app`, from `packages/shared/src/appIdentity.ts`). The project
  filesystem API only writes inside registered project roots, so add a narrow,
  authenticated server method pair (read/write the Publish kit), following the
  existing contracts/RPC patterns: fixed path only (no caller-supplied paths),
  JSON text, size cap, `expectedContents` guard like `writeFile`, atomic write.
  Client side: debounced, guarded saves and a browser recovery copy, as for
  project files. Schema-validate on load; malformed data must never wipe the kit
  (keep the bad file as `linkedin-kit.invalid-<time>.json`, load defaults, show a
  notice). When no server environment is available, keep the kit in browser
  storage and say so in the Style tab.
- **Series:** stored with its project. Folder-backed projects:
  `.whisk/publish/series/<id>.json`. Browser-only projects and unfiled documents:
  in the browser workspace store with their documents, and carried along by
  "Save to folder".
- **Images:** readable files in the project folder, `publish/<series-slug>/`.
  Add a binary write to the project filesystem API (base64 over the wire, same
  workspace-root and symlink checks as `writeFile`, size cap 15 MB, image/GIF/MP4
  only) and a matching binary read for previews. Never store images as data URLs
  in JSON. Browser-only projects show "Save the project to a folder to add
  images".
- **Kit import/export** as a JSON file, so a kit can be moved or seeded.
- **Default kit** (open source, generic, nobody's personal content): the sign
  catalogue below, the default faces, one example format "Series post". Profile
  empty (preview shows "Your name").

## UI

### Publish view

- The **Designed** view is renamed **Publish** in the UI. Keep the stored view key
  `designed` so drafts load.
- Publish is **closed until a destination is chosen**: the stage is dimmed and the
  right pane shows destination cards: LinkedIn post, Page (the existing designed
  page view and its controls), Newsletter (disabled, "Later"). The titlebar shows
  "Publish to <destination> ▾", which reopens the choice.
- For LinkedIn, the **left project pane collapses** on entering Publish (the user
  can reopen it) and the right pane defaults to 420px. Both stay resizable as now.

### Stage (LinkedIn)

- Bar: segmented **Phone · Laptop · Pure**, a one-line hint, and **⤢ Focus**,
  which hides the right pane (toggle back with "⤡ Panel").
- **Laptop:** a 16:10 screen with thin bezel and base, as wide as the stage
  allows. Inside it, LinkedIn's desktop page at 1180px wide, scaled to fit: top
  nav, left column (profile card from the kit profile, an analytics card with
  placeholder numbers), centre (Start a post, feed sort line, **the post**, a
  skeleton post below), right column ("Add to your feed" skeletons). The page
  scrolls inside the screen. Use neutral skeletons for other people; never invent
  other people's names or faces.
- **Phone:** 393×852 at real proportions, scaled to the stage height, with
  LinkedIn app chrome (status bar, avatar + search + messages, bottom nav: Home,
  My Network, Post, Notifications, Jobs). The feed scrolls inside.
- **Pure:** the post card alone at 555px, read-only, folded after 3 lines with
  "…more" that expands it, followed by the pinned first comment.
- **The post card** (shared by all three): avatar, name "· You", headline,
  "now · 🌐", "···"; the text; the image slot (4:5); reaction counts; Like ·
  Comment · Repost · Send; "Add a comment…"; "Most relevant ▾"; the **pinned
  first comment** by the author with the Author badge.
- In Phone and Laptop the post text and the first comment are **edited directly
  in the card**, with the existing Tiptap editor for the body. Typography follows
  LinkedIn: system sans, 14px/20px post, 13px/18px comment.
- **Fold line:** a dashed line with the label "“…more” cuts here" after the
  third rendered line, measured from the real layout (Range client rects), updated
  while typing and on resize, correct under the device scaling.
- **Wrap marks:** a line in the first comment that wraps at the current device
  width gets an amber left mark. Phone width is what matters.
- LinkedIn UI labels in English (Like, Comment, Repost, Send, …more).

### Right pane tabs (LinkedIn)

**Editor · Formats · Signs · Images · Style · Ship.** Context and Todos stay
reachable (keep their existing buttons after the six tabs, or in an overflow).

- **Editor:** phase 3, see below. Until then a placeholder.
- **Formats:** search; groups **Series** and **Single posts**; each format is a
  card (name, meta: "post 2 of 10" + bar, or "used 3×"). The selected card expands:
  Next post + Edit series (series only), Today's mood (face grid + add face),
  slots in order (drag to reorder, template shown in mono with variables
  highlighted, "+ Slot"). Footer: "+ New format", "Save this post as a format".
- **Signs:** search; filter chips All · Mine · Faces · Bars · Frames · Lines ·
  Markers · Letters; **Mine** (saved snippets, can be multi-line, e.g. the
  author's first line and comment frame); then the catalogue. Clicking inserts at
  the caret of whichever text (post or comment) last had focus. Signs that need a
  monospace font to line up get an amber dot and the legend "Needs a monospace
  font. LinkedIn's text can't line these up, so they're for images." "Save
  selection to Mine" from the post's selection toolbar.
  - Catalogue (at least): faces `(•‿•) (o_O) (^_^) (×_×) (¬_¬) (╯°□°) (⌐■_■)
    ¯\_(ツ)_/¯ (ง •̀_•́)ง ʕ•ᴥ•ʔ (｡•́︿•̀｡) ✌(◕‿-)`; bars `▰▱ ■□ ●○ █▓▒░ ★☆ ♥♡
    [███░░]` (insert a 5-step bar); frames, left edge `┏ ┃ ┗ ┣ ╭ │ ╰ ├ └ ▌ ▍`,
    right-edge `┓ ┛` marked mono; lines `━━━━━ ───── ═════ ┄┄┄┄┄ · · · ✦ ✦ ✦`;
    markers `▶ ▸ ◆ ◇ → ↳ ✦ ★ ✓ ✗ ① ▲ ▼ ⟶`; letters = the existing Unicode
    letter styles (bold, italic, …) applied to the selection. Keep the useful
    emoji from the old palette as a group too.
- **Images:** **This post** first: drop, choose or paste images and clips for this
  post (⌘V anywhere in Publish adds the image instead of pasting it into the text;
  the profile picture keeps its own paste). Saved as
  `publish/posts/<post-title>-<id>.<ext>`, listed in the post's `images`. **Shown in
  the post** picks one: No image, the series image for the episode, or one of the
  post's own; a new image is shown at once. The shown image has **Copy image** (PNG
  on the clipboard, ready to paste into LinkedIn) or, for GIFs and clips, **Save**,
  since clipboards hold only still images. Taking an image off the post leaves its
  file in the folder. Then series images (drop GIF/PNG/MP4; hint "4:5 · 1080×1350
  fills the phone feed"), thumbnails per episode. The preview shows one image at its
  own shape, clamped between 4:5 and 1.91:1 as LinkedIn crops it.
- **Style:** one free text, the house style, read by the author and by the Editor.
  Saved in the kit.
- **Ship:** checks list (✓/⚠), then **Copy post**, **Copy image** (when the post
  shows one), **Copy first comment**, then
  "Post + first comment to LinkedIn" disabled with "Connect LinkedIn first"
  (phase 4, not now).
  - Checks: hook lines above the fold on phone and laptop; character count / 3,000;
    any post line before the fold that wraps on phone; first-comment lines that
    wrap on phone or exceed the slot's max characters; blank lines protected.

### Copy (fixes lost line breaks)

Copy writes **both** `text/plain` and `text/html` with `ClipboardItem`:

- plain: lines joined with `\n`;
- html: one `<p>` per line;
- every empty line carries U+2800 (Braille blank) in both, so LinkedIn does not
  collapse it. A setting "Protect blank lines" (default on) controls this.
  Fall back to plain text if `ClipboardItem` is unavailable. Unit-test the output.

## Editor tab (phase 3)

An LLM writing partner that sees the whole post. Reuse the existing conversation
machinery (`writing.conversation.ts`, `useWritingAssistant`, provider/thread
handling, cancellation, stale-result detection, "Whisk will display them for
approval").

- Header "The editor sees" with toggle chips: Post, First comment, Format,
  Style, Phone + laptop render (the measured facts: which lines wrap on phone,
  where the fold is), Checks, Previous post in the series, and an optional extra
  context the author pastes (e.g. game stats).
- New proposed action `replace_text {target: "post" | "comment" | slot id,
  quote, replacement, reason}` plus `set_face {face}`. Shown as before/after cards
  (`del`/`ins`) with **Apply**, **Show in post** (scrolls to and highlights the
  passage in the preview) and **Dismiss**. Apply only if the quote still exists
  exactly; otherwise mark the card stale. Never apply anything automatically.
- Composer at the bottom: "Ask the editor…", model name, "suggestions only, you
  apply".

## Phase 4 (not now)

Posting through LinkedIn's API (Share on LinkedIn, `w_member_social`, Posts API).
Post text there is "little text": `( ) [ ] { } < > @ | ~ _ * # \` must be escaped.
Secrets stay on the server.

## Engineering rules

Follow `AGENTS.md`. In particular: feature code in `apps/web/src/writing`,
Effect Schema for stored data, real browser tests for focus, typing, view
switching and pane behaviour, `vp run check:changed` before pushing, conventional
commit titles, commit and push each finished phase to the current branch.
Support narrow windows (Laptop view may simply scale down), keyboard navigation,
visible focus and reduced motion. New UI strings in English.
