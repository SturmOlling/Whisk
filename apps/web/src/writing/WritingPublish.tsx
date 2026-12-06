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
  linkedInFieldText,
  splitLinkedInFieldValue,
  type LinkedInPostField,
} from "./writing.linkedin";
import type { WritingPublishDestination } from "./writing.logic";

export type LinkedInDevice = "phone" | "laptop" | "pure";
export interface LinkedInProfile {
  readonly name: string;
  readonly headline: string;
}

/** LinkedIn's own font stack, so lines wrap where they wrap in the feed. */
const LINKEDIN_FONT =
  '-apple-system, system-ui, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", "Fira Sans", Ubuntu, Oxygen, "Oxygen Sans", Cantarell, "Droid Sans", "Apple Color Emoji", "Segoe UI Emoji", "Segoe UI Symbol", "Lucida Grande", Helvetica, Arial, sans-serif';
/** Text widths in LinkedIn's iPhone app on a 393pt screen: the post, and a comment bubble. */
const PHONE_POST_WIDTH = 361;
const PHONE_COMMENT_WIDTH = 303;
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

/** How many phone lines each line takes, in LinkedIn's font at the phone's text width. */
function phoneLineCounts(host: Element, lines: readonly string[], comment: boolean) {
  const box = host.ownerDocument.createElement("div");
  box.setAttribute("aria-hidden", "true");
  Object.assign(box.style, {
    position: "absolute",
    visibility: "hidden",
    left: "-20000px",
    top: "0",
    width: `${comment ? PHONE_COMMENT_WIDTH : PHONE_POST_WIDTH}px`,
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
          // Lines have no identity beyond their position.
          // oxlint-disable-next-line react/no-array-index-key
          <div key={index} data-li-line="">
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

export function LinkedInFieldLines({
  fields,
  position,
  onChange,
}: {
  fields: readonly LinkedInPostField[];
  position: LinkedInPostField["position"];
  onChange: (field: LinkedInPostField) => void;
}) {
  const shown = fields.filter((field) => field.position === position);
  if (!shown.length) return null;
  return (
    <div className="whisk-li-fields" data-position={position}>
      {shown.map((field, index) => (
        <LinkedInLines
          key={field.id}
          className="whisk-li-field"
          label={field.label.trim() || `Field ${index + 1}`}
          placeholder={field.label.trim() || "Field"}
          value={field.decoration + field.text}
          shown={linkedInFieldText(field)}
          maxLength={LINKEDIN_FIELD_LENGTH * 2}
          onChange={(value) => {
            const next = splitLinkedInFieldValue(field, value);
            if (
              next.decoration.length <= LINKEDIN_FIELD_LENGTH &&
              next.text.length <= LINKEDIN_FIELD_LENGTH
            )
              onChange({ ...field, ...next });
          }}
        />
      ))}
    </div>
  );
}

function Avatar({ small = false }: { small?: boolean }) {
  return <span className="whisk-li-avatar" data-small={small || undefined} aria-hidden="true" />;
}

export function LinkedInCardHead({ profile }: { profile: LinkedInProfile }) {
  return (
    <header className="whisk-li-head" aria-label="Post author">
      <Avatar />
      <div className="whisk-li-who">
        <b>
          {profile.name || LINKEDIN_PROFILE_FALLBACK} <small>· You</small>
        </b>
        {profile.headline && <span>{profile.headline}</span>}
        <span>
          now · <Globe2 size={12} aria-label="Public" />
        </span>
      </div>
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
  onComment,
}: {
  profile: LinkedInProfile;
  comment: string;
  readOnly?: boolean;
  markWraps?: boolean;
  onComment?: (comment: string) => void;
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
            <Avatar small />
            <div>Add a comment…</div>
          </div>
          <div className="whisk-li-sort" aria-hidden="true">
            Most relevant ▾
          </div>
          <div className="whisk-li-comment">
            <Avatar small />
            <div className="whisk-li-bubble">
              <div className="whisk-li-pin">📌 Pinned</div>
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
                {...(onComment ? { onChange: onComment } : {})}
              />
            </div>
          </div>
        </div>
      )}
    </footer>
  );
}

/** The post exactly as a reader meets it: three lines, then "…more". */
export function LinkedInPureCard({
  profile,
  text,
  comment,
}: {
  profile: LinkedInProfile;
  text: string;
  comment: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const [clipped, setClipped] = useState(false);
  const textRef = useRef<HTMLDivElement>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- shows "…more" only when the collapsed text really hides lines
  useLayoutEffect(() => {
    const element = textRef.current;
    if (!element || expanded) return;
    const measure = () => setClipped(element.scrollHeight > element.clientHeight + 1);
    measure();
    return observeResize(element, measure);
  }, [
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- New text may fit in three lines or not.
    text,
    expanded,
  ]);
  return (
    <>
      <p className="whisk-li-pure-note">Exactly as a reader sees it. Click “…more”.</p>
      <article
        className="whisk-li-card whisk-li-pure-card"
        aria-label="LinkedIn post as readers see it"
      >
        <LinkedInCardHead profile={profile} />
        <div className="whisk-li-pure-text">
          <div ref={textRef} data-clamped={!expanded || undefined}>
            {text}
          </div>
          {!expanded && clipped && (
            <button type="button" className="whisk-li-more" onClick={() => setExpanded(true)}>
              …more
            </button>
          )}
        </div>
        <LinkedInCardFooter profile={profile} comment={comment} readOnly />
      </article>
    </>
  );
}

export function LinkedInPhoneTop() {
  return (
    <>
      <div className="whisk-li-ph-status" aria-hidden="true">
        <span>9:41</span>
        <span>▂▄▆ ◔</span>
      </div>
      <div className="whisk-li-ph-top" aria-hidden="true">
        <Avatar small />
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
        <div className="whisk-li-profile-avatar" />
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

export function LinkedInStartPost() {
  return (
    <div aria-hidden="true">
      <div className="whisk-li-box whisk-li-start">
        <div>
          <Avatar />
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

export function PublishPlaceholder({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="whisk-publish-placeholder" aria-label={title}>
      <h4>{title}</h4>
      <p className="whisk-publish-soon">Coming next</p>
      <p>{children}</p>
    </section>
  );
}

type ShipCheck = { ok: boolean; text: string };

function shipChecks(host: Element, post: string, comment: string, protect: boolean): ShipCheck[] {
  const checks: ShipCheck[] = [];
  const over = post.length - LINKEDIN_POST_LIMIT;
  checks.push({
    ok: over <= 0,
    text:
      over > 0
        ? `${post.length.toLocaleString("en")} / 3,000 characters, ${over.toLocaleString("en")} over`
        : `${post.length.toLocaleString("en")} / 3,000 characters`,
  });
  const postLines = post.split("\n");
  const postCounts = post ? phoneLineCounts(host, postLines, false) : [];
  let rendered = 0;
  const foldWraps: number[] = [];
  postCounts.forEach((count, index) => {
    if (rendered < 3 && count > 1) foldWraps.push(index + 1);
    rendered += count;
  });
  if (foldWraps.length)
    for (const line of foldWraps)
      checks.push({ ok: false, text: `Post line ${line} wraps on phone before “…more”` });
  else if (post) checks.push({ ok: true, text: "No line before “…more” wraps on phone" });
  if (comment) {
    const commentLines = comment.split("\n");
    const wraps = phoneLineCounts(host, commentLines, true).flatMap((count, index) =>
      count > 1 ? [index] : [],
    );
    for (const index of wraps)
      checks.push({
        ok: false,
        text: `Comment line ${index + 1} wraps on phone (${[...commentLines[index]!].length} characters)`,
      });
    if (!wraps.length) checks.push({ ok: true, text: "Every comment line fits on phone" });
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
  protect,
  includeTitle,
  onProtect,
  onIncludeTitle,
}: {
  post: string;
  comment: string;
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
    if (hostRef.current) setChecks(shipChecks(hostRef.current, post, comment, protect));
  }, [post, comment, protect]);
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
