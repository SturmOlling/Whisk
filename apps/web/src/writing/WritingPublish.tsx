/* oxlint-disable shadcn/no-unknown-classes -- Publish uses the feature stylesheet. */
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import {
  Bell,
  BriefcaseBusiness,
  Check,
  FileText,
  Globe2,
  Grid3x3,
  House,
  Image,
  Linkedin,
  Mail,
  MessageCircleMore,
  MessageSquare,
  Newspaper,
  Plus,
  Repeat2,
  Search,
  Send,
  SquarePlay,
  ThumbsUp,
  TriangleAlert,
  UserRound,
  Users,
} from "lucide-react";
import { writeTextToClipboard } from "../hooks/useCopyToClipboard";
import { observeResize } from "../lib/observeResize";
import {
  LINKEDIN_COMMENT_LIMIT,
  LINKEDIN_FIELD_LENGTH,
  LINKEDIN_POST_LIMIT,
  linkedInClipboard,
} from "./writing.linkedin";
import type { WritingPublishDestination } from "./writing.logic";
import type { ResolvedLinkedInPost, ResolvedSlot } from "./writing.publish";
import { canCopyImage, copyImage, imageNoun, saveImage } from "./writing.images";

export type LinkedInDevice = "phone" | "laptop" | "pure";
export interface LinkedInProfile {
  readonly name: string;
  readonly headline: string;
  readonly avatar?: string | undefined;
}
/** A series image loaded for the preview. */
export interface LinkedInImage {
  readonly url: string;
  readonly mimeType: string;
}

/** LinkedIn's own font stack, so lines wrap where they wrap in the feed. */
const LINKEDIN_FONT =
  '-apple-system, system-ui, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", "Fira Sans", Ubuntu, Oxygen, "Oxygen Sans", Cantarell, "Droid Sans", "Apple Color Emoji", "Segoe UI Emoji", "Segoe UI Symbol", "Lucida Grande", Helvetica, Arial, sans-serif';
/** Text widths in LinkedIn's iPhone app on a 393pt screen: the post, and a comment bubble. */
const PHONE_POST_WIDTH = 361;
const PHONE_COMMENT_WIDTH = 303;
/** The post's text width in LinkedIn's 555px desktop feed card. */
const LAPTOP_POST_WIDTH = 523;
const PHONE_SIZE = { width: 393, height: 852, bezel: 10 };
const LAPTOP_PAGE_WIDTH = 1180;
const LINKEDIN_PROFILE_FALLBACK = "Your name";

const destinations = [
  {
    value: "linkedin",
    label: "LinkedIn post",
    detail: "Feed preview, first comment, copy for LinkedIn",
    icon: <Linkedin size={17} />,
    color: "#0a66c2",
  },
  {
    value: "page",
    label: "Page",
    detail: "Designed reading view",
    icon: <FileText size={17} />,
    color: "#486556",
  },
] as const;

export const publishDestinationLabel = (destination: WritingPublishDestination) =>
  destinations.find((item) => item.value === destination)!.label;

export function PublishDestinations({
  current,
  onChoose,
}: {
  current: WritingPublishDestination | null;
  onChoose: (destination: WritingPublishDestination) => void;
}) {
  return (
    <section className="whisk-publish-closed" aria-label="Choose a destination">
      <h4>Where is this going?</h4>
      <div className="whisk-publish-destinations">
        {destinations.map((destination) => (
          <button
            type="button"
            key={destination.value}
            aria-pressed={current === destination.value}
            onClick={() => onChoose(destination.value)}
          >
            <span className="whisk-publish-icon" style={{ background: destination.color }}>
              {destination.icon}
            </span>
            <span>
              {destination.label}
              <small>{destination.detail}</small>
            </span>
          </button>
        ))}
        <button type="button" disabled>
          <span className="whisk-publish-icon" style={{ background: "#9c4a31" }}>
            <Mail size={17} />
          </span>
          <span>
            Newsletter<small>Later</small>
          </span>
        </button>
      </div>
    </section>
  );
}

export function PublishStageBar({
  device,
  focus,
  onDevice,
  onFocus,
}: {
  device: LinkedInDevice;
  focus: boolean;
  onDevice: (device: LinkedInDevice) => void;
  onFocus: () => void;
}) {
  return (
    <div className="whisk-li-stagebar" data-whisk-feature>
      <div className="whisk-li-seg" role="group" aria-label="Preview device">
        {(
          [
            ["phone", "Phone"],
            ["laptop", "Laptop"],
            ["pure", "Pure"],
          ] as const
        ).map(([value, label]) => (
          <button
            type="button"
            key={value}
            aria-pressed={device === value}
            onClick={() => onDevice(value)}
          >
            {label}
          </button>
        ))}
      </div>
      <span className="whisk-li-hint">
        {device === "pure"
          ? "Read-only, collapsed like the feed."
          : "Edit the post and comment directly. The dashed line is where “…more” cuts."}
      </span>
      <button type="button" className="whisk-li-ghost" onClick={onFocus}>
        {focus ? "⤡ Panel" : "⤢ Focus"}
      </button>
    </div>
  );
}

/** Sizes the device for the stage: the phone to its height, the laptop's 16:10 screen to fit. */
export function fitLinkedInStage(
  viewport: HTMLElement,
  frame: HTMLElement,
  screen: HTMLElement,
  page: HTMLElement,
  device: LinkedInDevice | null,
) {
  for (const element of [frame, screen, page]) {
    element.style.removeProperty("zoom");
    element.style.removeProperty("width");
    element.style.removeProperty("height");
  }
  if (device === "phone")
    frame.style.zoom = String(
      Math.min(
        1,
        Math.max(0.3, (viewport.clientHeight - 24) / (PHONE_SIZE.height + 2 * PHONE_SIZE.bezel)),
      ),
    );
  if (device === "laptop") {
    const width = Math.max(
      280,
      Math.min(viewport.clientWidth - 90, (viewport.clientHeight - 40) * 1.6, 1400),
    );
    screen.style.width = `${Math.round(width)}px`;
    screen.style.height = `${Math.round(width / 1.6)}px`;
    page.style.zoom = String(Math.min(1, screen.clientWidth / LAPTOP_PAGE_WIDTH));
  }
}

type LineBox = { center: number; height: number };

function addLine(lines: LineBox[], rect: DOMRect, tolerance: number) {
  if (!rect.height) return;
  const center = (rect.top + rect.bottom) / 2;
  if (!lines.some((line) => Math.abs(line.center - center) < tolerance))
    lines.push({ center, height: rect.height });
}

/**
 * Puts the "…more" fold under the third rendered line of the post. Lines come from the real
 * layout; blank lines between paragraphs are spacing, so they are counted from the gaps.
 */
export function placeLinkedInFold(card: HTMLElement, fold: HTMLElement) {
  const box = card.getBoundingClientRect();
  if (!box.height || !card.offsetHeight) return;
  // Visual pixels per layout pixel, under the device's zoom.
  const scale = box.height / card.offsetHeight;
  const lineHeight = 20 * scale;
  const lines: LineBox[] = [];
  const range = card.ownerDocument.createRange();
  for (const region of card.querySelectorAll<HTMLElement>(
    ".whisk-editor, .whisk-li-fields [data-li-text]",
  )) {
    const walker = card.ownerDocument.createTreeWalker(region, NodeFilter.SHOW_TEXT, {
      acceptNode: (node) =>
        node.parentElement?.closest("textarea")
          ? NodeFilter.FILTER_REJECT
          : NodeFilter.FILTER_ACCEPT,
    });
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      range.selectNodeContents(node);
      for (const rect of range.getClientRects()) addLine(lines, rect, lineHeight / 2);
    }
    for (const block of region.querySelectorAll("p, h1, h2, h3, [data-li-line]"))
      if (!block.textContent) addLine(lines, block.getBoundingClientRect(), lineHeight / 2);
  }
  lines.sort((a, b) => a.center - b.center);
  const centers: number[] = [];
  for (const line of lines) {
    const previous = centers.at(-1);
    if (previous !== undefined)
      for (let gap = Math.round((line.center - previous) / lineHeight) - 1; gap > 0; gap--)
        centers.push(centers.at(-1)! + lineHeight);
    centers.push(line.center);
  }
  const third = centers[2];
  fold.hidden = third === undefined || centers.length <= 3;
  if (third !== undefined)
    fold.style.top = `${Math.round((third + lineHeight / 2 - box.top) / scale)}px`;
}

/** Marks each line of a mirror that wraps at the width it is shown at. */
function markWrappedLines(mirror: HTMLElement) {
  const range = mirror.ownerDocument.createRange();
  for (const line of mirror.children) {
    range.selectNodeContents(line);
    const tops: number[] = [];
    const lineHeight = line.getBoundingClientRect().height;
    for (const rect of range.getClientRects())
      if (rect.height && !tops.some((top) => Math.abs(top - rect.top) < rect.height / 2))
        tops.push(rect.top);
    line.toggleAttribute("data-wraps", tops.length > 1 && lineHeight > 0);
  }
}

/** How many rendered lines each line takes, in LinkedIn's font at a text width. */
function renderedLineCounts(
  host: Element,
  lines: readonly string[],
  width: number,
  comment: boolean,
) {
  const box = host.ownerDocument.createElement("div");
  box.setAttribute("aria-hidden", "true");
  Object.assign(box.style, {
    position: "absolute",
    visibility: "hidden",
    left: "-20000px",
    top: "0",
    width: `${width}px`,
    font: comment ? `13px/18px ${LINKEDIN_FONT}` : `14px/20px ${LINKEDIN_FONT}`,
    whiteSpace: "pre-wrap",
    overflowWrap: "break-word",
  });
  for (const line of lines) {
    const row = host.ownerDocument.createElement("div");
    row.textContent = line || "​";
    box.append(row);
  }
  host.append(box);
  const range = host.ownerDocument.createRange();
  const counts = [...box.children].map((row) => {
    range.selectNodeContents(row);
    const tops: number[] = [];
    for (const rect of range.getClientRects())
      if (rect.height && !tops.some((top) => Math.abs(top - rect.top) < rect.height / 2))
        tops.push(rect.top);
    return Math.max(1, tops.length);
  });
  box.remove();
  return counts;
}

const LINK = /(?:https?:\/\/|www\.)\S+|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}\/\S*/gi;

function linkedText(line: string): ReactNode[] {
  const parts: ReactNode[] = [];
  let offset = 0;
  for (const match of line.matchAll(LINK)) {
    parts.push(line.slice(offset, match.index));
    parts.push(
      <span key={match.index} className="whisk-li-link">
        {match[0]}
      </span>,
    );
    offset = match.index + match[0].length;
  }
  parts.push(line.slice(offset));
  return parts;
}

/**
 * Plain text edited where LinkedIn shows it. A transparent textarea sits over a mirror of its
 * lines, so the text keeps every newline exactly and each rendered line can be measured.
 */
function LinkedInLines({
  value,
  shown = value,
  label,
  placeholder,
  maxLength,
  readOnly = false,
  links = false,
  markWraps = false,
  maxCharsPerLine,
  className,
  onChange,
}: {
  value: string;
  /** What LinkedIn shows while the text is not being edited, such as styled letters. */
  shown?: string;
  label: string;
  placeholder?: string;
  maxLength: number;
  readOnly?: boolean;
  links?: boolean;
  markWraps?: boolean;
  /** Lines longer than this are marked, as the slot's style asks. */
  maxCharsPerLine?: number;
  className?: string;
  onChange?: (value: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const mirrorRef = useRef<HTMLDivElement>(null);
  const text = editing ? value : shown;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- marks the rendered lines that wrap whenever the text or its width changes
  useLayoutEffect(() => {
    const mirror = mirrorRef.current;
    if (!mirror) return;
    if (!markWraps) {
      for (const line of mirror.children) line.removeAttribute("data-wraps");
      return;
    }
    markWrappedLines(mirror);
    return observeResize(mirror, () => markWrappedLines(mirror));
  }, [
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- New text renders new lines, which are measured again.
    text,
    markWraps,
  ]);
  return (
    <div className={`whisk-li-lines ${className ?? ""}`} data-li-text="">
      <div className="whisk-li-mirror" ref={mirrorRef} aria-hidden={!readOnly}>
        {text.split("\n").map((line, index) => (
          <div
            // Lines have no identity beyond their position.
            // oxlint-disable-next-line react/no-array-index-key
            key={index}
            data-li-line=""
            data-too-long={
              (maxCharsPerLine !== undefined && [...line].length > maxCharsPerLine) || undefined
            }
          >
            {line ? links ? linkedText(line) : line : <br />}
          </div>
        ))}
      </div>
      {!readOnly && (
        <textarea
          aria-label={label}
          value={value}
          placeholder={placeholder}
          maxLength={maxLength}
          spellCheck={false}
          rows={1}
          onFocus={() => setEditing(true)}
          onBlur={() => setEditing(false)}
          onChange={(event) => onChange?.(event.target.value)}
        />
      )}
    </div>
  );
}

/**
 * The post's slots around its body: first line, hook and text slots, edited in place. Editing a
 * templated slot detaches it; "Reset to template" makes it follow the template again.
 */
export function LinkedInSlotLines({
  parts,
  position,
  onChange,
  onReset,
}: {
  parts: readonly ResolvedSlot[];
  position: "before" | "after";
  onChange: (part: ResolvedSlot, value: string) => void;
  onReset: (part: ResolvedSlot) => void;
}) {
  if (!parts.length) return null;
  return (
    <div className="whisk-li-fields" data-position={position}>
      {parts.map((part, index) => (
        <div
          key={part.slot.id}
          className="whisk-li-slot"
          data-slot-id={part.slot.id}
          data-kind={part.slot.kind}
          // A first line runs straight into its hook, as one block.
          data-joined={
            (part.slot.kind === "hook" && parts[index - 1]?.slot.kind === "first-line") || undefined
          }
          data-detached={part.detached || undefined}
          data-empty={!part.shown.trim() || undefined}
        >
          <LinkedInLines
            label={part.slot.label.trim() || `Slot ${index + 1}`}
            placeholder={part.slot.kind === "hook" ? part.rendered : part.slot.label}
            value={part.text}
            shown={part.shown}
            maxLength={LINKEDIN_FIELD_LENGTH}
            onChange={(value) => onChange(part, value)}
          />
          {part.detached && (
            <button
              type="button"
              className="whisk-li-reset"
              data-whisk-feature
              onClick={() => onReset(part)}
            >
              <span aria-hidden="true">↺</span>
              <span>Reset to template</span>
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

/** The image the post shows, at LinkedIn's shape for it, or a 4:5 placeholder for the slot. */
export function LinkedInImageSlot({
  image,
  loaded,
}: {
  image: NonNullable<ResolvedLinkedInPost["image"]>;
  loaded: LinkedInImage | null;
}) {
  const [ratio, setRatio] = useState<{ url: string; value: number } | null>(null);
  // LinkedIn shows one image at its own shape, cropped no taller than 4:5 or wider than 1.91:1.
  const measure = (url: string, width: number, height: number) => {
    if (width && height) setRatio({ url, value: Math.min(1.91, Math.max(0.8, width / height)) });
  };
  const aspectRatio = loaded && ratio?.url === loaded.url ? ratio.value : undefined;
  return (
    <figure
      className="whisk-li-media"
      aria-label={loaded ? "Post image" : "Image slot"}
      data-empty={!loaded || undefined}
      style={aspectRatio ? { aspectRatio: String(aspectRatio) } : undefined}
    >
      {loaded?.mimeType.startsWith("video/") ? (
        <video
          src={loaded.url}
          muted
          loop
          autoPlay
          playsInline
          onLoadedMetadata={(event) =>
            measure(loaded.url, event.currentTarget.videoWidth, event.currentTarget.videoHeight)
          }
        />
      ) : loaded ? (
        <img
          src={loaded.url}
          alt={image.caption || "Post image"}
          onLoad={(event) =>
            measure(loaded.url, event.currentTarget.naturalWidth, event.currentTarget.naturalHeight)
          }
        />
      ) : (
        <figcaption>
          <Image size={22} aria-hidden="true" />
          <span>{image.caption || "Image"}</span>
          <small>4:5 · 1080×1350</small>
        </figcaption>
      )}
    </figure>
  );
}

function Avatar({ small = false, src }: { small?: boolean; src?: string | undefined }) {
  return (
    <span
      className="whisk-li-avatar"
      data-small={small || undefined}
      aria-hidden="true"
      style={src ? { backgroundImage: `url("${src}")` } : undefined}
    />
  );
}

/** The post's author; clicking it edits the LinkedIn profile the preview shows. */
export function LinkedInCardHead({
  profile,
  onEditProfile,
}: {
  profile: LinkedInProfile;
  onEditProfile?: (() => void) | undefined;
}) {
  const unset = !profile.name && !profile.headline && !profile.avatar;
  const who = (
    <>
      <Avatar src={profile.avatar} />
      <span className="whisk-li-who">
        <b>
          {profile.name || LINKEDIN_PROFILE_FALLBACK} <small>· You</small>
        </b>
        {profile.headline ? (
          <span>{profile.headline}</span>
        ) : (
          unset && onEditProfile && <span>Add your name and picture</span>
        )}
        <span>
          now · <Globe2 size={12} aria-label="Public" />
        </span>
      </span>
    </>
  );
  return (
    <header className="whisk-li-head" aria-label="Post author">
      {onEditProfile ? (
        <button
          type="button"
          className="whisk-li-author"
          aria-label="Edit your LinkedIn profile"
          data-whisk-feature
          onClick={onEditProfile}
        >
          {who}
        </button>
      ) : (
        who
      )}
      <span className="whisk-li-dots" aria-hidden="true">
        ···
      </span>
    </header>
  );
}

export function LinkedInCardFooter({
  profile,
  comment,
  readOnly = false,
  markWraps = false,
  maxCharsPerLine,
  onComment,
  onResetComment,
}: {
  profile: LinkedInProfile;
  comment: string;
  readOnly?: boolean;
  markWraps?: boolean;
  /** The first-comment slot's limit: longer lines are marked like wrapped ones. */
  maxCharsPerLine?: number | undefined;
  onComment?: (comment: string) => void;
  /** Shown when the comment no longer follows its template. */
  onResetComment?: (() => void) | undefined;
}) {
  return (
    <footer className="whisk-li-footer">
      <div className="whisk-li-counts" aria-hidden="true">
        <span>👍💡 24</span>
        <span>6 comments</span>
      </div>
      <div className="whisk-li-actions" aria-hidden="true">
        <span>
          <ThumbsUp size={16} /> Like
        </span>
        <span>
          <MessageSquare size={16} /> Comment
        </span>
        <span>
          <Repeat2 size={16} /> Repost
        </span>
        <span>
          <Send size={16} /> Send
        </span>
      </div>
      {(!readOnly || comment) && (
        <div className="whisk-li-comments">
          <div className="whisk-li-add" aria-hidden="true">
            <Avatar small src={profile.avatar} />
            <div>Add a comment…</div>
          </div>
          <div className="whisk-li-sort" aria-hidden="true">
            Most relevant ▾
          </div>
          <div className="whisk-li-comment">
            <Avatar small src={profile.avatar} />
            <div className="whisk-li-bubble">
              <div className="whisk-li-pin">
                📌 Pinned
                {!readOnly && onResetComment && (
                  <button
                    type="button"
                    className="whisk-li-reset-comment"
                    data-whisk-feature
                    onClick={onResetComment}
                  >
                    ↺ Reset to template
                  </button>
                )}
              </div>
              <div className="whisk-li-name">
                {profile.name || LINKEDIN_PROFILE_FALLBACK}
                <em>Author</em>
              </div>
              <LinkedInLines
                className="whisk-li-comment-text"
                label="First comment"
                placeholder="Write the first comment…"
                value={comment}
                maxLength={LINKEDIN_COMMENT_LIMIT}
                readOnly={readOnly}
                links
                markWraps={markWraps}
                {...(maxCharsPerLine ? { maxCharsPerLine } : {})}
                {...(onComment ? { onChange: onComment } : {})}
              />
            </div>
          </div>
        </div>
      )}
    </footer>
  );
}

/**
 * The longest start of the text that fits in `lines` lines with "…more" after it, or null when
 * the whole text fits. Measured in an element styled like the text.
 */
function clampWithMore(measure: HTMLElement, text: string, lines: number): string | null {
  const lineHeight = Number.parseFloat(getComputedStyle(measure).lineHeight) || 20;
  const limit = lines * lineHeight + 1;
  const fits = (candidate: string, more: boolean) => {
    measure.textContent = candidate;
    if (more) {
      const suffix = measure.ownerDocument.createElement("span");
      suffix.textContent = "…more";
      measure.append(suffix);
    }
    return measure.scrollHeight <= limit;
  };
  if (fits(text, false)) {
    measure.textContent = "";
    return null;
  }
  const characters = [...text];
  let low = 0;
  let high = characters.length;
  const trimSpaces = (value: string) => value.replace(/[^\S\n]+$/, "");
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (fits(trimSpaces(characters.slice(0, middle).join("")), true)) low = middle;
    else high = middle - 1;
  }
  measure.textContent = "";
  return trimSpaces(characters.slice(0, low).join(""));
}

/** The post exactly as a reader meets it: three lines ending in "…more", then the rest. */
export function LinkedInPureCard({
  profile,
  text,
  comment,
  image,
  loadedImage,
  onEditProfile,
}: {
  profile: LinkedInProfile;
  text: string;
  comment: string;
  image?: ResolvedLinkedInPost["image"];
  loadedImage?: LinkedInImage | null;
  onEditProfile?: (() => void) | undefined;
}) {
  const [expanded, setExpanded] = useState(false);
  const [clamped, setClamped] = useState<string | null>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- finds where "…more" cuts the text at the card's real width
  useLayoutEffect(() => {
    const measure = measureRef.current;
    if (!measure || expanded) return;
    const update = () => setClamped(clampWithMore(measure, text, 3));
    update();
    return observeResize(measure, update);
  }, [text, expanded]);
  return (
    <>
      <p className="whisk-li-pure-note">Exactly as a reader sees it. Click “…more”.</p>
      <article
        className="whisk-li-card whisk-li-pure-card"
        aria-label="LinkedIn post as readers see it"
      >
        <LinkedInCardHead profile={profile} onEditProfile={onEditProfile} />
        <div className="whisk-li-pure-text">
          <div className="whisk-li-pure-measure" ref={measureRef} aria-hidden="true" />
          {!expanded && clamped !== null ? (
            <div data-clamped="">
              {clamped}
              <button type="button" className="whisk-li-more" onClick={() => setExpanded(true)}>
                …more
              </button>
            </div>
          ) : (
            <div>{text}</div>
          )}
        </div>
        {image && <LinkedInImageSlot image={image} loaded={loadedImage ?? null} />}
        <LinkedInCardFooter profile={profile} comment={comment} readOnly />
      </article>
    </>
  );
}

export function LinkedInPhoneTop({ avatar }: { avatar?: string | undefined } = {}) {
  return (
    <>
      <div className="whisk-li-ph-status" aria-hidden="true">
        <span>9:41</span>
        <span>▂▄▆ ◔</span>
      </div>
      <div className="whisk-li-ph-top" aria-hidden="true">
        <Avatar small src={avatar} />
        <div className="whisk-li-ph-search">
          <Search size={15} /> Search
        </div>
        <MessageCircleMore size={22} />
      </div>
    </>
  );
}

export function LinkedInPhoneNav() {
  return (
    <nav className="whisk-li-ph-nav" aria-hidden="true">
      {(
        [
          [House, "Home"],
          [Users, "My Network"],
          [Plus, "Post"],
          [Bell, "Notifications"],
          [BriefcaseBusiness, "Jobs"],
        ] as const
      ).map(([Icon, label], index) => (
        <span key={label} data-on={index === 0 || undefined}>
          <Icon size={20} strokeWidth={1.75} />
          {label}
        </span>
      ))}
    </nav>
  );
}

export function LinkedInLaptopNav() {
  return (
    <div className="whisk-li-nav" aria-hidden="true">
      <div className="whisk-li-logo">in</div>
      <div className="whisk-li-search">
        <Search size={15} /> Search
      </div>
      <div className="whisk-li-items">
        {(
          [
            [House, "Home"],
            [Users, "My Network"],
            [BriefcaseBusiness, "Jobs"],
            [MessageCircleMore, "Messaging"],
            [Bell, "Notifications"],
            [UserRound, "Me ▾"],
            [Grid3x3, "For Business ▾"],
          ] as const
        ).map(([Icon, label], index) => (
          <span key={label} data-on={index === 0 || undefined}>
            <Icon size={22} strokeWidth={1.75} />
            {label}
          </span>
        ))}
      </div>
    </div>
  );
}

export function LinkedInLaptopLeft({ profile }: { profile: LinkedInProfile }) {
  return (
    <div className="whisk-li-left" aria-hidden="true">
      <div className="whisk-li-box whisk-li-profile">
        <div className="whisk-li-cover" />
        <div
          className="whisk-li-profile-avatar"
          style={profile.avatar ? { backgroundImage: `url("${profile.avatar}")` } : undefined}
        />
        <div>
          <b>{profile.name || LINKEDIN_PROFILE_FALLBACK}</b>
          {profile.headline && <p>{profile.headline}</p>}
        </div>
      </div>
      <div className="whisk-li-box whisk-li-stats">
        <div>
          Profile viewers<b>94</b>
        </div>
        <div>
          Post impressions<b>3,119</b>
        </div>
      </div>
    </div>
  );
}

export function LinkedInStartPost({ avatar }: { avatar?: string | undefined } = {}) {
  return (
    <div aria-hidden="true">
      <div className="whisk-li-box whisk-li-start">
        <div>
          <Avatar src={avatar} />
          <span>Start a post</span>
        </div>
        <div className="whisk-li-start-options">
          <span>
            <SquarePlay size={18} color="#5f9b41" /> Video
          </span>
          <span>
            <Image size={18} color="#378fe9" /> Photo
          </span>
          <span>
            <Newspaper size={18} color="#e06847" /> Write article
          </span>
        </div>
      </div>
      <div className="whisk-li-sortline">
        <hr />
        Select feed view: <b>Most relevant first</b> ▾
      </div>
    </div>
  );
}

export function LinkedInSkeletonPost() {
  return (
    <div className="whisk-li-box whisk-li-skeleton" aria-hidden="true">
      <div className="whisk-li-skel-head">
        <i className="whisk-li-skel-circle" />
        <div>
          <i style={{ width: "40%" }} />
          <i style={{ width: "65%" }} />
        </div>
      </div>
      <i style={{ width: "96%", marginTop: 14 }} />
      <i style={{ width: "90%" }} />
      <i style={{ width: "55%" }} />
      <div className="whisk-li-skel-media" />
    </div>
  );
}

export function LinkedInLaptopRight() {
  return (
    <div className="whisk-li-box whisk-li-feed" aria-hidden="true">
      <h3>Add to your feed</h3>
      {[60, 50, 55].map((width) => (
        <div className="whisk-li-feed-row" key={width}>
          <i className="whisk-li-skel-circle" />
          <div>
            <i style={{ width: `${width}%` }} />
            <i style={{ width: `${width + 25}%`, height: 8 }} />
            <span>+ Follow</span>
          </div>
        </div>
      ))}
    </div>
  );
}

export type ShipCheck = { readonly ok: boolean; readonly text: string };

/** Where the post's lines fall on one device: rendered lines per text line, and the fold. */
export interface LinkedInDeviceFacts {
  /** Rendered lines each line of the post takes. */
  readonly lineCounts: readonly number[];
  /** Post lines (1-based) that wrap before "…more". */
  readonly wrapsBeforeFold: readonly number[];
  /** Post lines (1-based) whose start is above "…more" (the first three rendered lines). */
  readonly linesAboveFold: number;
}

/**
 * The measured facts the checks (and the editor) rely on: how the post renders on a phone and
 * a laptop, where the hook sits, and which first-comment lines wrap on a phone or run long.
 */
export interface LinkedInRenderFacts {
  readonly phone: LinkedInDeviceFacts;
  readonly laptop: LinkedInDeviceFacts;
  /** The hook's post lines (1-based, inclusive), or null when the post has none. */
  readonly hook: { readonly label: string; readonly first: number; readonly last: number } | null;
  readonly comment: readonly {
    readonly line: number;
    readonly characters: number;
    readonly wrapsOnPhone: boolean;
    readonly overMax: boolean;
  }[];
  readonly commentMax: number | undefined;
}

function deviceFacts(counts: readonly number[]): LinkedInDeviceFacts {
  let rendered = 0;
  let above = 0;
  const wraps: number[] = [];
  counts.forEach((count, index) => {
    if (rendered < 3) {
      above = index + 1;
      if (count > 1) wraps.push(index + 1);
    }
    rendered += count;
  });
  return { lineCounts: counts, wrapsBeforeFold: wraps, linesAboveFold: above };
}

/** Where the hook is in the post: its own slot's text, or else the opening paragraph. */
function hookLines(post: string, hook: string | null) {
  if (!post.trim()) return null;
  if (hook !== null) {
    const index = hook.trim() ? post.indexOf(hook) : -1;
    if (index === -1) return null;
    const first = post.slice(0, index).split("\n").length;
    return { label: "Hook", first, last: first + hook.split("\n").length - 1 };
  }
  const lines = post.split("\n");
  const blank = lines.findIndex((line) => !line.trim());
  return { label: "Opening", first: 1, last: blank === -1 ? lines.length : blank };
}

export function measureLinkedInPost(
  host: Element,
  post: string,
  comment: string,
  options: { hook: string | null; commentMax?: number | undefined },
): LinkedInRenderFacts {
  const postLines = post ? post.split("\n") : [];
  const commentLines = comment ? comment.split("\n") : [];
  const commentCounts = renderedLineCounts(host, commentLines, PHONE_COMMENT_WIDTH, true);
  return {
    phone: deviceFacts(renderedLineCounts(host, postLines, PHONE_POST_WIDTH, false)),
    laptop: deviceFacts(renderedLineCounts(host, postLines, LAPTOP_POST_WIDTH, false)),
    hook: hookLines(post, options.hook),
    comment: commentLines.map((line, index) => ({
      line: index + 1,
      characters: [...line].length,
      wrapsOnPhone: (commentCounts[index] ?? 1) > 1,
      overMax: options.commentMax !== undefined && [...line].length > options.commentMax,
    })),
    commentMax: options.commentMax,
  };
}

export function shipChecks(
  facts: LinkedInRenderFacts,
  post: string,
  comment: string,
  protect: boolean,
  hookEmpty: boolean,
): ShipCheck[] {
  const checks: ShipCheck[] = [];
  if (hookEmpty) checks.push({ ok: false, text: "The hook is empty" });
  if (facts.hook) {
    const { label, first, last } = facts.hook;
    for (const [device, name] of [
      [facts.phone, "phone"],
      [facts.laptop, "laptop"],
    ] as const) {
      // A hook line counts as above the fold only if it ends there, unwrapped past it.
      let rendered = 0;
      let below: number | null = null;
      for (let line = 1; line <= last; line++) {
        rendered += device.lineCounts[line - 1] ?? 1;
        if (line >= first && rendered > 3 && below === null) below = line;
      }
      checks.push(
        below === null
          ? { ok: true, text: `${label} is above the fold on ${name}` }
          : {
              ok: false,
              text: `${label} line ${below - first + 1} falls below “…more” on ${name}`,
            },
      );
    }
  }
  const over = post.length - LINKEDIN_POST_LIMIT;
  checks.push({
    ok: over <= 0,
    text:
      over > 0
        ? `${post.length.toLocaleString("en")} / 3,000 characters, ${over.toLocaleString("en")} over`
        : `${post.length.toLocaleString("en")} / 3,000 characters`,
  });
  if (facts.phone.wrapsBeforeFold.length)
    for (const line of facts.phone.wrapsBeforeFold)
      checks.push({ ok: false, text: `Post line ${line} wraps on phone before “…more”` });
  else if (post) checks.push({ ok: true, text: "No line before “…more” wraps on phone" });
  if (comment) {
    const flagged = facts.comment.filter((line) => line.wrapsOnPhone || line.overMax);
    for (const line of flagged)
      checks.push({
        ok: false,
        text: `Comment line ${line.line} ${line.wrapsOnPhone ? "wraps on phone" : "is too long"} (${line.characters} characters${facts.commentMax ? `, max ${facts.commentMax}` : ""})`,
      });
    if (!flagged.length)
      checks.push({
        ok: true,
        text: facts.commentMax
          ? `Every comment line fits on phone and within ${facts.commentMax} characters`
          : "Every comment line fits on phone",
      });
  }
  const blanks = /\n[^\S\n]*\n/.test(post) || /\n[^\S\n]*\n/.test(comment);
  checks.push(
    protect || !blanks
      ? { ok: true, text: "Blank lines protected for paste" }
      : { ok: false, text: "Blank lines will collapse when pasted" },
  );
  return checks;
}

export function PublishShip({
  post,
  comment,
  image,
  hook,
  commentMax,
  protect,
  includeTitle,
  onProtect,
  onIncludeTitle,
}: {
  post: string;
  comment: string;
  /** The image the post shows, once loaded, and its path in the project folder. */
  image: { readonly image: LinkedInImage; readonly path: string } | null;
  /** The hook slot's text, or null when the post has no hook slot. */
  hook: string | null;
  commentMax: number | undefined;
  protect: boolean;
  includeTitle: boolean;
  onProtect: (protect: boolean) => void;
  onIncludeTitle: (includeTitle: boolean) => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [checks, setChecks] = useState<readonly ShipCheck[]>([]);
  const [status, setStatus] = useState("");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measures how the post and comment wrap on a phone after the text renders
  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const facts = measureLinkedInPost(host, post, comment, { hook, commentMax });
    setChecks(shipChecks(facts, post, comment, protect, hook !== null && !hook.trim()));
  }, [post, comment, hook, commentMax, protect]);
  async function copy(text: string, what: "Post" | "First comment") {
    const { plain, html } = linkedInClipboard(text, protect);
    try {
      await writeTextToClipboard(plain, `LinkedIn ${what.toLowerCase()}`, { "text/html": html });
      setStatus(`${what} copied`);
    } catch {
      setStatus(`Could not copy the ${what.toLowerCase()}.`);
    }
  }
  return (
    <div className="whisk-publish-ship" ref={hostRef}>
      <h4>Checks</h4>
      <ul className="whisk-publish-checks" aria-label="Checks">
        {checks.map((check) => (
          <li key={check.text} data-ok={check.ok}>
            {check.ok ? (
              <Check size={14} aria-label="Fine" />
            ) : (
              <TriangleAlert size={14} aria-label="Warning" />
            )}
            {check.text}
          </li>
        ))}
      </ul>
      <h4>Copy</h4>
      <div className="whisk-publish-buttons">
        <button
          type="button"
          className="whisk-publish-button"
          data-primary
          disabled={!post}
          onClick={() => void copy(post, "Post")}
        >
          Copy post
        </button>
        {image &&
          (canCopyImage(image.image.mimeType) ? (
            <button
              type="button"
              className="whisk-publish-button"
              onClick={() => {
                copyImage(image.image).then(
                  () => setStatus("Image copied"),
                  (cause: unknown) =>
                    setStatus(cause instanceof Error ? cause.message : "Could not copy the image."),
                );
              }}
            >
              Copy image
            </button>
          ) : (
            <button
              type="button"
              className="whisk-publish-button"
              onClick={() => {
                saveImage(image.image, image.path);
                setStatus(`Upload the ${imageNoun(image.image.mimeType)} to the post`);
              }}
            >
              Save {imageNoun(image.image.mimeType)}
            </button>
          ))}
        <button
          type="button"
          className="whisk-publish-button"
          disabled={!comment}
          onClick={() => void copy(comment, "First comment")}
        >
          Copy first comment
        </button>
        <span className="whisk-publish-status" role="status">
          {status}
        </span>
        <label className="whisk-design-check">
          <input
            type="checkbox"
            checked={protect}
            onChange={(event) => onProtect(event.target.checked)}
          />
          Protect blank lines
        </label>
        <label className="whisk-design-check">
          <input
            type="checkbox"
            checked={includeTitle}
            onChange={(event) => onIncludeTitle(event.target.checked)}
          />
          Include document title
        </label>
      </div>
      <h4>Publish</h4>
      <div className="whisk-publish-buttons">
        <button type="button" className="whisk-publish-button" disabled>
          Post + first comment to LinkedIn
          <small>Connect LinkedIn first</small>
        </button>
      </div>
    </div>
  );
}
