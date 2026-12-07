/* oxlint-disable shadcn/no-unknown-classes -- This feature supplies its own classes in writing.css. */
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ReactNode,
  type PointerEvent,
} from "react";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { APP_BUILD_TIME, APP_VERSION } from "../branding";
import { isMacPlatform, randomUUID } from "../lib/utils";
import { useNativeTitlebarHeight } from "../lib/windowControlsOverlay";
import { useMediaQuery } from "../hooks/useMediaQuery";
import { RESIZABLE_WIDTH_PROPERTY, useResizableWidth } from "../hooks/useResizableWidth";
import { observeResize } from "../lib/observeResize";
import { Link } from "@tanstack/react-router";
import { Dialog } from "@base-ui/react/dialog";
import { Tooltip, TooltipTrigger, TooltipPopup } from "../components/ui/tooltip";
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  ChevronDown,
  FileText,
  FolderPlus,
  PanelLeft,
  PanelRight,
  Plus,
  Search,
  Settings2,
  ListTree,
  X,
  Feather,
  RefreshCw,
  ArrowUpRight,
  Bot,
  ListTodo,
  StickyNote,
  History,
  MessageSquare,
  Target,
} from "lucide-react";
import {
  assistanceSource,
  createWritingStore,
  documentMarkdown,
  markWritingRevision,
  newWritingDocument,
  newStandaloneProject,
  newWritingAnnotation,
  saveWritingAnnotation,
  setWritingTodoDone,
  restoreWritingRevision,
  writingContextProject,
  writingHeadline,
  writingPublishDestination,
  type WritingAnnotation,
  type WritingPublishDestination,
  type WritingPublishTab,
  type WritingPurpose,
  type WritingConversationTurn,
  type WritingDocument,
  type WritingStore,
  type WritingWorkspaceState,
} from "./writing.logic";
import {
  HighlightReply,
  ReviewText,
  ReviewNotes,
  TodoPanel,
  type WritingSelection,
} from "./WritingReview";
import "./writing.css";
import { WritingProjectDialog } from "./WritingProjectDialog";
import type { WritingFolderActions } from "./useWritingFiles";
import type { WritingFileStatus } from "./writing.files";
import { WritingEditor, type WritingEditorHandle } from "./WritingEditor";
import { WritingSelectionToolbar } from "./WritingSelectionToolbar";
import { WritingFindBar } from "./WritingFindBar";
import { WritingRevisionHistory } from "./WritingRevisionHistory";
import { WritingConversationPanel } from "./WritingConversationPanel";
import { WritingPurposeFlow, WritingStartDialog } from "./WritingStart";
import { blankDocument, commitPurposeSeries } from "./writing.start";
import {
  applyWritingConversationActions,
  resolvePublishReplaceTarget,
  type WritingConversationInput,
} from "./writing.conversation";
import {
  clearWritingFind,
  collectWritingFindRanges,
  findTextRangeInElement,
  paintEditorHighlight,
  paintWritingFind,
} from "./writing.find";
import {
  fitLinkedInStage,
  LinkedInCardFooter,
  LinkedInCardHead,
  LinkedInImageSlot,
  LinkedInLaptopLeft,
  LinkedInLaptopNav,
  LinkedInLaptopRight,
  LinkedInPhoneNav,
  LinkedInPhoneTop,
  LinkedInPureCard,
  LinkedInSkeletonPost,
  LinkedInSlotLines,
  LinkedInStartPost,
  placeLinkedInFold,
  PublishDestinations,
  publishDestinationLabel,
  PublishShip,
  PublishStageBar,
  type LinkedInDevice,
  type LinkedInProfile,
} from "./WritingPublish";
import { PublishEditor } from "./WritingPublishEditor";
import {
  blankFormat,
  PublishFormats,
  PublishImages,
  PublishSigns,
  PublishStyle,
  useCachedImage,
  useImageCache,
} from "./WritingPublishTools";
import {
  DEFAULT_LINKEDIN_POST,
  LINKEDIN_FIELD_LENGTH,
  LINKEDIN_MAX_EPISODE,
  letterStyledText,
  linkedInPostText,
  type LinkedInPostSettings,
  type LinkedInTextStyle,
} from "./writing.linkedin";
import { createPublishKitStore, type PublishKitStore } from "./writing.kit";
import { postImageFileIn, readImageFile } from "./writing.images";
import {
  addPostImage,
  applyLinkedInFormat,
  choosePostImage,
  editLinkedInComment,
  editLinkedInSlot,
  linkedInFormatFromPost,
  nextLinkedInPost,
  normalizeSlots,
  postImageChoices,
  postImagePath,
  removePostImage,
  resetLinkedInSlot,
  resolveLinkedInPost,
  seriesSlug,
  type LinkedInFace,
  type LinkedInFormat,
  type LinkedInSeries,
} from "./writing.publish";
import {
  LinkedInStyleOptions,
  WritingDesignPalette,
  WritingPageEmphasis,
} from "./WritingDesignPalette";
import { WritingDesignDirections, WritingPageAppearance } from "./WritingDesignControls";

const EMPTY_FILE_STATUS: Readonly<Record<string, WritingFileStatus>> = {};
const noFileStatus = () => EMPTY_FILE_STATUS;
const noFileSubscription = () => () => {};

function formatBuildTimecode(iso: string): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

const BUILD_TIMECODE = formatBuildTimecode(APP_BUILD_TIME);

export interface WritingAssistant {
  readonly busy: boolean;
  readonly available: boolean;
  readonly label: string;
  readonly error: string | null;
  readonly thread: ScopedThreadRef | null;
  readonly generate: (
    document: WritingDocument,
    store: WritingStore,
    purpose?: WritingPurpose,
  ) => void;
  readonly cancel: () => void;
  readonly controls?: ReactNode;
  readonly conversation?: {
    readonly available: boolean;
    readonly busy: boolean;
    readonly error: string | null;
    readonly modelLabel?: string | undefined;
    readonly thread: ScopedThreadRef | null;
    readonly messages: readonly {
      turn: WritingConversationTurn;
      status: string | undefined;
      text: string;
      streaming: boolean;
      earlierDraft: string | undefined;
    }[];
    readonly history?: { loading: boolean; error: string | null; load: () => void };
    readonly send: (input: WritingConversationInput) => Promise<boolean>;
    readonly stop: () => void;
  };
}

const fonts = {
  serif: '"Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif',
  sans: "Inter Variable, Inter, system-ui, sans-serif",
  mono: '"SFMono-Regular", Consolas, monospace',
};

// Review replaces the Designer tab with Notes. Both use the stored "designer" panel.
const rightPaneName = (notes: boolean, design = false, publish = false) =>
  publish
    ? "publish tools"
    : design
      ? "design tools"
      : `message, todos, and ${notes ? "notes" : "designer"}`;

// The part of a scroll container that sticky headings leave uncovered.
function visibleArea(container: Element) {
  const { top, bottom } = container.getBoundingClientRect();
  const inset = Number.parseFloat(getComputedStyle(container).scrollPaddingTop) || 24;
  return { inset, top: top + inset, bottom, height: bottom - top - inset };
}

function isVisible(target: Element | Range, container: Element) {
  const box = target.getBoundingClientRect();
  const view = visibleArea(container);
  return box.top >= view.top && Math.min(box.bottom, box.top + view.height) <= view.bottom;
}

function reveal(target: Element | Range, container: Element) {
  const box = target.getBoundingClientRect();
  const view = visibleArea(container);
  container.scrollTo({
    // Center what fits; start long passages at the top.
    top: container.scrollTop + box.top - view.top - Math.max(0, (view.height - box.height) / 2),
    behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
  });
}

function WritingPane({
  side,
  visible,
  notes = false,
  design = false,
  publish = false,
  children,
}: {
  side: "left" | "right";
  visible: boolean;
  notes?: boolean;
  design?: boolean;
  /** LinkedIn's Publish tools and the destination choice: wider, with their own saved width. */
  publish?: boolean;
  children: ReactNode;
}) {
  const overlay = useMediaQuery("(max-width: 850px)");
  const compact = useMediaQuery("(max-width: 1200px)");
  const [containerWidth, setContainerWidth] = useState(() => window.innerWidth);
  const left = side === "left";
  const defaultWidth = left
    ? compact && !overlay
      ? 205
      : 235
    : publish
      ? overlay
        ? 320
        : 420
      : design
        ? 370
        : overlay
          ? 320
          : compact
            ? 280
            : 310;
  const minWidth = left ? 180 : 240;
  const maxWidth = Math.max(
    minWidth,
    Math.min(560, Math.floor(overlay ? containerWidth - 35 : (containerWidth - 360) / 2)),
  );
  const { width, setWidth, handlers } = useResizableWidth({
    storageKey: `whisk:writing:${publish ? "publish" : design ? "design" : side}-pane-width`,
    defaultWidth,
    minWidth,
    maxWidth,
    edge: left ? "right" : "left",
  });

  const tabs = rightPaneName(notes, design, publish);
  return (
    <aside
      className={left ? "whisk-sidebar" : "whisk-inspector"}
      aria-label={
        left
          ? "Projects and files"
          : publish
            ? "Publish tools"
            : design
              ? "Design tools"
              : `${tabs[0]!.toUpperCase()}${tabs.slice(1)}`
      }
      data-visible={visible}
      data-notes={notes || undefined}
      data-design={design || publish || undefined}
      data-publish={publish || undefined}
      data-whisk-feature
      style={{ [RESIZABLE_WIDTH_PROPERTY]: `${width}px` } as CSSProperties}
      ref={(host) => {
        const row = host?.parentElement;
        if (!row) return;
        const measure = () => setContainerWidth(row.clientWidth);
        measure();
        return observeResize(row, measure);
      }}
    >
      <div className="whisk-pane-body">{children}</div>
      <div
        className="whisk-pane-resize"
        role="separator"
        aria-label={left ? "Resize projects pane" : `Resize ${tabs} pane`}
        aria-orientation="vertical"
        aria-valuenow={width}
        aria-valuemin={minWidth}
        aria-valuemax={maxWidth}
        tabIndex={0}
        {...handlers}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          event.currentTarget.focus({ preventScroll: true });
          handlers.onPointerDown(event);
        }}
        onDoubleClick={() => setWidth(defaultWidth)}
        onKeyDown={(event) => {
          if (event.altKey || event.ctrlKey || event.metaKey) return;
          let nextWidth: number;
          switch (event.key) {
            case "ArrowLeft":
              nextWidth = width + (left ? -16 : 16);
              break;
            case "ArrowRight":
              nextWidth = width + (left ? 16 : -16);
              break;
            case "Home":
              nextWidth = minWidth;
              break;
            case "End":
              nextWidth = maxWidth;
              break;
            default:
              return;
          }
          event.preventDefault();
          event.stopPropagation();
          setWidth(nextWidth);
        }}
      />
    </aside>
  );
}

function Tool({
  label,
  children,
  active,
  onClick,
  hint,
}: {
  label: string;
  children: ReactNode;
  active?: boolean;
  onClick: () => void;
  hint?: string;
}) {
  const button = (
    <button
      type="button"
      className="whisk-tool"
      aria-label={label}
      aria-pressed={active}
      onClick={onClick}
    >
      {children}
    </button>
  );
  return hint ? (
    <Tooltip>
      <TooltipTrigger render={button} />
      <TooltipPopup side="bottom">{hint}</TooltipPopup>
    </Tooltip>
  ) : (
    button
  );
}

function download(contents: string, filename: string, type: string) {
  const url = URL.createObjectURL(new Blob([contents], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

export function WritingWorkspace({
  assistant,
  store: suppliedStore,
  folders,
  kit: suppliedKit,
  start,
}: {
  assistant: WritingAssistant;
  store?: WritingStore;
  folders?: WritingFolderActions;
  kit?: PublishKitStore;
  /** The start dialog, once per app launch. */
  start?: { pending: boolean; done: () => void };
}) {
  const nativeTitlebarHeight = useNativeTitlebarHeight();
  const [store] = useState(
    () =>
      suppliedStore ??
      createWritingStore({
        getItem: (key) => window.localStorage.getItem(key),
        setItem: (key, value) => window.localStorage.setItem(key, value),
      }),
  );
  const [kitStore] = useState(
    () =>
      suppliedKit ??
      createPublishKitStore({
        getItem: (key) => window.localStorage.getItem(key),
        setItem: (key, value) => window.localStorage.setItem(key, value),
      }),
  );
  const { workspace, error: saveError } = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const { kit, status: kitStatus } = useSyncExternalStore(kitStore.subscribe, kitStore.getSnapshot);
  const document = workspace.documents.find((item) => item.id === workspace.activeDocumentId)!;
  const currentProject = workspace.projects.find((item) => item.id === document.projectId)!;
  const standaloneProject = workspace.projects.find((item) => item.standalone);
  const contextProject = writingContextProject(document, workspace.projects);
  const projects = workspace.projects.filter((project) => !project.standalone);
  const fileStatuses = useSyncExternalStore(
    folders?.files.subscribe ?? noFileSubscription,
    folders?.files.getSnapshot ?? noFileStatus,
  );
  const fileStatus = fileStatuses[currentProject.id];
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [agentSettingsOpen, setAgentSettingsOpen] = useState(false);
  const [revisionsOpen, setRevisionsOpen] = useState(false);
  const [projectDialogOpen, setProjectDialogOpen] = useState(false);
  const [projectToAttach, setProjectToAttach] = useState<string | null>(null);
  const [documentToFile, setDocumentToFile] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [chromeVisible, setChromeVisible] = useState(true);
  const [startOpen, setStartOpen] = useState(() => start?.pending ?? false);
  // The document Write with purpose is filling in, while its flow is open.
  const [purposeFor, setPurposeFor] = useState<{ id: string; fromStart: boolean } | null>(null);
  const [selection, setSelection] = useState<WritingSelection | null>(null);
  const designed = workspace.view === "designed";
  const narrow = useMediaQuery("(max-width: 850px)");
  const designedPanel =
    workspace.designedPanel === undefined ? (narrow ? null : "styles") : workspace.designedPanel;
  const destination = writingPublishDestination(document);
  // Publish stays closed until the document has a destination; the titlebar reopens the choice.
  const [choosingDestination, setChoosingDestination] = useState(false);
  const choosing = designed && (choosingDestination || destination === null);
  const linkedIn = designed && destination === "linkedin" ? document.linkedInPost : undefined;
  const rightOpen = designed ? choosing || designedPanel !== null : workspace.rightPanel !== null;
  const projectSeries = (workspace.series ?? []).filter(
    (item) => item.projectId === currentProject.id,
  );
  const series = linkedIn?.seriesId
    ? projectSeries.find((item) => item.id === linkedIn.seriesId)
    : undefined;
  const currentFormat = linkedIn?.formatId
    ? kit.formats.find((item) => item.id === linkedIn.formatId)
    : undefined;
  const previousSeriesPost = (() => {
    if (!linkedIn?.seriesId) return undefined;
    const candidates = workspace.documents.filter(
      (item) =>
        item.id !== document.id &&
        item.projectId === currentProject.id &&
        item.linkedInPost?.seriesId === linkedIn.seriesId,
    );
    if (!candidates.length) return undefined;
    const episode = linkedIn.episode;
    const earlier =
      episode === undefined
        ? candidates
        : candidates.filter(
            (item) =>
              item.linkedInPost?.episode !== undefined && item.linkedInPost.episode < episode,
          );
    const pool = earlier.length ? earlier : candidates;
    const picked = pool.reduce((best, item) =>
      (item.linkedInPost?.episode ?? -1) >= (best.linkedInPost?.episode ?? -1) ? item : best,
    );
    const resolvedPrev = resolveLinkedInPost(picked.linkedInPost!, series);
    return {
      episode: picked.linkedInPost!.episode,
      title: writingHeadline(picked),
      text: linkedInPostText(picked, picked.linkedInPost!, resolvedPrev.around).slice(0, 6_000),
      ...(resolvedPrev.comment.text ? { comment: resolvedPrev.comment.text.slice(0, 2_000) } : {}),
    };
  })();
  const resolvedPost = linkedIn ? resolveLinkedInPost(linkedIn, series) : null;
  const postText =
    linkedIn && resolvedPost ? linkedInPostText(document, linkedIn, resolvedPost.around) : "";
  const commentText = resolvedPost?.comment.text ?? "";
  const device: LinkedInDevice = workspace.publishDevice ?? "laptop";
  const publishTab: WritingPublishTab = workspace.publishTab ?? "ship";
  const profile: LinkedInProfile =
    kit.profile.name || kit.profile.headline || kit.profile.avatar
      ? kit.profile
      : (workspace.preferences.linkedInProfile ?? kit.profile);
  const protectBlankLines = workspace.preferences.protectBlankLines ?? true;
  const projectFolder = currentProject.folder;
  const imageApi = folders?.images;
  const imageCache = useImageCache(
    projectFolder && imageApi ? `${projectFolder.environmentId}:${projectFolder.path}` : null,
    projectFolder && imageApi ? (path) => imageApi.read(projectFolder, path) : undefined,
  );
  const loadedPostImage = useCachedImage(imageCache, resolvedPost?.image?.path);
  const [highlightDrafts, setHighlightDrafts] = useState<
    ReadonlyArray<{ documentId: string; annotation: WritingAnnotation }>
  >([]);
  const [activeNote, setActiveNote] = useState<{
    id: string;
    scroll: "note" | "text";
    edit?: boolean;
  } | null>(null);
  const [todoDraft, setTodoDraft] = useState({ documentId: "", text: "" });
  const [conversationDrafts, setConversationDrafts] = useState<
    Readonly<Record<string, WritingConversationInput>>
  >({});
  const [editorExtraContexts, setEditorExtraContexts] = useState<Readonly<Record<string, string>>>(
    {},
  );
  const [dismissedEditorActions, setDismissedEditorActions] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [editorHighlight, setEditorHighlight] = useState<{
    documentId: string;
    target: string;
    quote: string;
    request: number;
  } | null>(null);
  const conversationDraft = conversationDrafts[document.id] ?? { text: "" };
  const setConversationDraft = (
    draft: WritingConversationInput,
    submitted?: WritingConversationInput,
  ) =>
    setConversationDrafts((current) =>
      submitted && current[document.id] !== submitted
        ? current
        : { ...current, [document.id]: draft },
    );
  // Find works over whatever text the current view shows. Navigation scrolls; edits only repaint.
  const [find, setFind] = useState({
    open: false,
    query: "",
    index: 0,
    focusRequest: 0,
    navigation: 0,
  });
  const [findCount, setFindCount] = useState(0);
  const findRanges = useRef<Range[]>([]);
  const findReturnFocus = useRef<HTMLElement | null>(null);
  const findRevealed = useRef("");
  const pageRef = useRef<HTMLElement>(null);
  const foldRef = useRef<HTMLDivElement>(null);
  const stageRefs = useRef<{
    viewport: HTMLDivElement | null;
    frame: HTMLDivElement | null;
    screen: HTMLDivElement | null;
    page: HTMLDivElement | null;
  }>({ viewport: null, frame: null, screen: null, page: null });
  // Signs go into whichever LinkedIn text last had focus: the post, the comment, or a field.
  const signTarget = useRef<HTMLTextAreaElement | null>(null);
  const panelBeforeReview = useRef<WritingWorkspaceState["rightPanel"]>(null);
  const appRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<WritingEditorHandle>(null);
  const profileNameRef = useRef<HTMLInputElement>(null);
  const importRef = useRef<HTMLInputElement>(null);
  const idleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const featureHovered = useRef(false);
  const showChrome = (event?: PointerEvent<HTMLDivElement>) => {
    if (event)
      featureHovered.current =
        event.target instanceof Element &&
        Boolean(event.target.closest("[data-whisk-feature], button, a, select"));
    setChromeVisible(true);
    if (idleTimer.current) clearTimeout(idleTimer.current);
    if (workspace.view === "sparse" && !featureHovered.current)
      idleTimer.current = setTimeout(() => setChromeVisible(false), 1_200);
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- releases the pointer-idle timer when this workspace unmounts
  useEffect(
    () => () => {
      if (idleTimer.current) clearTimeout(idleTimer.current);
    },
    [],
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls to the other half of a selected note after its pane and highlight have rendered
  useEffect(() => {
    if (!activeNote) return;
    const id = CSS.escape(activeNote.id);
    const note = appRef.current?.querySelector(`[data-note="${id}"]`);
    const pane = note?.closest(".whisk-pane-body");
    if (note && pane && (activeNote.scroll === "note" || !isVisible(note, pane)))
      reveal(note, pane);
    if (activeNote.edit) note?.querySelector("textarea")?.focus({ preventScroll: true });
    const passage = appRef.current?.querySelector(`[data-highlights~="${id}"]`);
    const canvas = passage?.closest(".whisk-canvas");
    // Opening the pane reflows the text, so keep a clicked highlight in view too.
    if (passage && canvas && (activeNote.scroll === "text" || !isVisible(passage, canvas)))
      reveal(passage, canvas);
  }, [activeNote]);
  const patch = (values: Partial<WritingDocument>) =>
    store.updateDocument(document.id, (current) => ({ ...current, ...values }));
  const setDesignPanel = (panel: NonNullable<WritingWorkspaceState["designedPanel"]> | null) => {
    if (panel !== designedPanel)
      appRef.current?.querySelector("[data-design] > .whisk-pane-body")?.scrollTo(0, 0);
    store.update((state) => ({ ...state, designedPanel: panel }));
  };
  const setView = (view: WritingWorkspaceState["view"]) => {
    setSelection(null);
    if (view === "review" && workspace.view !== "review") {
      panelBeforeReview.current = workspace.rightPanel;
      const openNotes =
        workspace.rightPanel !== "conversation" &&
        document.annotations.length > 0 &&
        window.innerWidth > 850;
      store.update((state) => ({
        ...state,
        view,
        rightPanel: openNotes ? "designer" : state.rightPanel,
      }));
    } else {
      // Remember what Letters showed before Review opened Notes.
      const closeNotes =
        workspace.view === "review" && view !== "review" && workspace.rightPanel === "designer";
      // LinkedIn's stage needs the room, so the projects pane steps aside until reopened.
      const enterLinkedIn = view === "designed" && !designed && destination === "linkedin";
      store.update((state) => ({
        ...state,
        view,
        rightPanel: closeNotes ? panelBeforeReview.current : state.rightPanel,
        ...(enterLinkedIn ? { leftOpen: false } : {}),
      }));
    }
    showChrome();
  };
  const setPanel = (panel: WritingWorkspaceState["rightPanel"]) => {
    if (designed) setView("sparse");
    store.update((state) => ({
      ...state,
      rightPanel: !designed && state.rightPanel === panel ? null : panel,
    }));
  };
  const chooseDestination = (choice: WritingPublishDestination) => {
    const active = choice === "linkedin";
    patch({
      publishDestination: choice,
      ...(active || document.linkedInPost
        ? { linkedInPost: { ...(document.linkedInPost ?? DEFAULT_LINKEDIN_POST), active } }
        : {}),
    });
    setChoosingDestination(false);
    store.update((state) => ({
      ...state,
      designedPanel: narrow ? null : (state.designedPanel ?? "styles"),
      leftOpen: narrow || active ? false : state.leftOpen,
    }));
  };
  const updateLinkedIn = (
    change:
      | Partial<LinkedInPostSettings>
      | ((current: LinkedInPostSettings) => LinkedInPostSettings),
  ) =>
    store.updateDocument(document.id, (current) => {
      const base = current.linkedInPost ?? DEFAULT_LINKEDIN_POST;
      return {
        ...current,
        linkedInPost: typeof change === "function" ? change(base) : { ...base, ...change },
      };
    });
  const setPublishTab = (tab: WritingPublishTab) => {
    if (tab !== publishTab)
      appRef.current?.querySelector("[data-publish] > .whisk-pane-body")?.scrollTo(0, 0);
    store.update((state) => ({ ...state, publishTab: tab, designedPanel: "styles" }));
  };
  /** Opens the LinkedIn profile the preview shows, from the post's author line. */
  const editProfile = () => {
    setPublishTab("style");
    window.requestAnimationFrame(() => {
      const name = profileNameRef.current;
      name?.scrollIntoView({ block: "nearest" });
      name?.focus({ preventScroll: true });
    });
  };
  const insertSign = (sign: string) => {
    const target = signTarget.current;
    if (linkedIn && target?.isConnected && !target.readOnly) {
      // Typing the sign keeps the textarea's own undo and fires its change.
      target.focus();
      if (!window.document.execCommand("insertText", false, sign)) {
        target.setRangeText(sign, target.selectionStart, target.selectionEnd, "end");
        target.dispatchEvent(new Event("input", { bubbles: true }));
      }
      return;
    }
    editorRef.current?.insertText(sign);
  };
  const applyLetterStyle = (style: LinkedInTextStyle) => {
    const target = signTarget.current;
    if (
      linkedIn &&
      target?.isConnected &&
      !target.readOnly &&
      target.selectionStart !== target.selectionEnd
    ) {
      const start = target.selectionStart;
      const end = target.selectionEnd;
      const styled = letterStyledText(target.value.slice(start, end), style);
      target.focus();
      if (!window.document.execCommand("insertText", false, styled)) {
        target.setRangeText(styled, start, end, "select");
        target.dispatchEvent(new Event("input", { bubbles: true }));
      }
      return;
    }
    editorRef.current?.setLinkedInStyle(style);
  };
  const saveSelectionToMine = () => {
    if (!pendingSelection) return;
    const text = document.text
      .slice(pendingSelection.start, pendingSelection.end)
      .trim()
      .slice(0, LINKEDIN_FIELD_LENGTH);
    if (!text) return;
    kitStore.update((current) => ({
      ...current,
      signs: [{ id: randomUUID(), label: "", text }, ...current.signs].slice(0, 200),
    }));
    setSelection(null);
  };
  const updateSeries = (id: string, change: (item: LinkedInSeries) => LinkedInSeries) =>
    store.update((state) => ({
      ...state,
      series: (state.series ?? []).map((item) => (item.id === id ? change(item) : item)),
    }));
  const applyFormat = (format: LinkedInFormat) => {
    if (!linkedIn) return;
    if (format.kind === "series") {
      const existing = projectSeries.findLast((item) => item.formatId === format.id);
      if (existing) {
        const occupied = workspace.documents.some(
          (item) =>
            item.id !== document.id &&
            item.projectId === currentProject.id &&
            item.linkedInPost?.seriesId === existing.id &&
            item.linkedInPost.episode === existing.current,
        );
        const episode =
          linkedIn.seriesId === existing.id && linkedIn.episode !== undefined
            ? linkedIn.episode
            : occupied
              ? Math.min(LINKEDIN_MAX_EPISODE, existing.current + 1)
              : Math.max(1, existing.current);
        store.update((state) => ({
          ...state,
          series: (state.series ?? []).map((item) =>
            item.id === existing.id ? { ...item, current: Math.max(item.current, episode) } : item,
          ),
          documents: state.documents.map((item) =>
            item.id === document.id
              ? {
                  ...item,
                  linkedInPost: applyLinkedInFormat(
                    item.linkedInPost ?? DEFAULT_LINKEDIN_POST,
                    format,
                    { seriesId: existing.id, episode },
                  ),
                }
              : item,
          ),
        }));
      } else {
        const created: LinkedInSeries = {
          id: randomUUID(),
          projectId: currentProject.id,
          name: format.name.trim() || "Untitled series",
          formatId: format.id,
          total: 10,
          current: 1,
          images: {},
        };
        store.update((state) => ({
          ...state,
          series: [...(state.series ?? []), created],
          documents: state.documents.map((item) =>
            item.id === document.id
              ? {
                  ...item,
                  linkedInPost: applyLinkedInFormat(
                    item.linkedInPost ?? DEFAULT_LINKEDIN_POST,
                    format,
                    { seriesId: created.id, episode: 1 },
                  ),
                }
              : item,
          ),
        }));
      }
      return;
    }
    const alreadyApplied = linkedIn.formatId === format.id;
    updateLinkedIn((current) => applyLinkedInFormat(current, format));
    if (!alreadyApplied)
      kitStore.update((current) => ({
        ...current,
        formats: current.formats.map((item) =>
          item.id === format.id
            ? { ...item, uses: Math.min(LINKEDIN_MAX_EPISODE, (item.uses ?? 0) + 1) }
            : item,
        ),
      }));
  };
  const startNextSeriesPost = () => {
    if (!linkedIn || !series) return;
    const format = kit.formats.find((item) => item.id === linkedIn.formatId);
    const nextPost = nextLinkedInPost(linkedIn, format);
    const nextEpisode = nextPost.episode ?? 1;
    setSelection(null);
    store.update((state) => {
      const nextDoc = {
        ...newWritingDocument(document.projectId),
        contextProjectId: document.contextProjectId,
        publishDestination: "linkedin" as const,
        linkedInPost: nextPost,
      };
      return {
        ...state,
        series: (state.series ?? []).map((item) =>
          item.id === series.id ? { ...item, current: Math.max(item.current, nextEpisode) } : item,
        ),
        documents: [...state.documents, nextDoc],
        activeDocumentId: nextDoc.id,
        view: "designed",
      };
    });
  };
  const editFormat = (id: string, format: LinkedInFormat | null) => {
    kitStore.update((current) => ({
      ...current,
      formats: format
        ? current.formats.map((item) => (item.id === id ? format : item))
        : current.formats.filter((item) => item.id !== id),
    }));
    if (format && linkedIn?.formatId === id)
      updateLinkedIn((current) => ({ ...current, slots: normalizeSlots(format.slots) }));
  };
  const savePostAsFormat = (name: string, kind: LinkedInFormat["kind"]) => {
    if (!linkedIn) return "";
    const created = linkedInFormatFromPost(linkedIn, name, kind);
    kitStore.update((current) => ({ ...current, formats: [...current.formats, created] }));
    if (kind === "series") {
      const episode = Math.max(1, linkedIn.episode ?? 1);
      const createdSeries: LinkedInSeries = {
        id: randomUUID(),
        projectId: currentProject.id,
        name: created.name,
        formatId: created.id,
        total: 10,
        current: episode,
        images: {},
      };
      store.update((state) => ({
        ...state,
        series: [...(state.series ?? []), createdSeries],
        documents: state.documents.map((item) =>
          item.id === document.id
            ? {
                ...item,
                linkedInPost: applyLinkedInFormat(
                  item.linkedInPost ?? DEFAULT_LINKEDIN_POST,
                  created,
                  { seriesId: createdSeries.id, episode },
                ),
              }
            : item,
        ),
      }));
    } else {
      updateLinkedIn((current) => applyLinkedInFormat(current, created));
    }
    return created.id;
  };
  const addFace = (face: LinkedInFace) =>
    kitStore.update((current) => ({
      ...current,
      faces: current.faces.some((item) => item.glyph === face.glyph)
        ? current.faces.map((item) => (item.glyph === face.glyph ? face : item))
        : [...current.faces, face],
    }));
  const uploadSeriesImage = async (file: File) => {
    if (!currentProject.folder || !folders?.images || !series || linkedIn?.episode === undefined)
      throw new Error("Save the project to a folder to add images.");
    const { extension, base64 } = await readImageFile(file);
    const episodeKey = String(linkedIn.episode);
    const path = `publish/${seriesSlug(series)}/${episodeKey.padStart(2, "0")}-${randomUUID().slice(0, 8)}.${extension}`;
    await folders.images.write(currentProject.folder, path, base64);
    imageCache?.put(path, { url: URL.createObjectURL(file), mimeType: file.type });
    updateSeries(series.id, (current) => ({
      ...current,
      images: { ...current.images, [episodeKey]: path },
    }));
  };
  const [postImageNotice, setPostImageNotice] = useState<string | null>(null);
  /** Saves an image beside the posts and shows it in the post it was added to. */
  const addImageToPost = async (file: Blob) => {
    const folder = currentProject.folder;
    if (!folder || !folders?.images) throw new Error("Save the project to a folder to add images.");
    const documentId = document.id;
    const { extension, base64 } = await readImageFile(file);
    const path = postImagePath(document.title, randomUUID().slice(0, 8), extension);
    await folders.images.write(folder, path, base64);
    imageCache?.put(path, { url: URL.createObjectURL(file), mimeType: file.type });
    setPostImageNotice(null);
    store.updateDocument(documentId, (current) => ({
      ...current,
      linkedInPost: addPostImage(current.linkedInPost ?? DEFAULT_LINKEDIN_POST, path),
    }));
  };
  const pasteImage = useEffectEvent((event: ClipboardEvent) => {
    if (!linkedIn || choosing || event.defaultPrevented) return;
    // The profile picture takes its own pastes.
    if (event.target instanceof Element && event.target.closest("[data-whisk-own-paste]")) return;
    const file = postImageFileIn(event.clipboardData);
    if (!file) return;
    event.preventDefault();
    event.stopPropagation();
    setPostImageNotice(null);
    // Without a folder, the Images tab says how to get one.
    if (!currentProject.folder || !folders?.images) return setPublishTab("images");
    addImageToPost(file).catch((cause: unknown) => {
      setPostImageNotice(
        cause instanceof Error ? cause.message : "The pasted image could not be saved.",
      );
      setPublishTab("images");
    });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- an image pasted anywhere in Publish is added to the post before the editor sees it
  useEffect(() => {
    const listener = (event: ClipboardEvent) => pasteImage(event);
    window.addEventListener("paste", listener, true);
    return () => window.removeEventListener("paste", listener, true);
  }, []);
  const removeSeriesImage = () => {
    if (!series || linkedIn?.episode === undefined) return;
    const episodeKey = String(linkedIn.episode);
    updateSeries(series.id, (current) => ({
      ...current,
      images: Object.fromEntries(
        Object.entries(current.images).filter(([key]) => key !== episodeKey),
      ),
    }));
  };
  const updateDesign = (values: Partial<WritingDocument["design"]>) =>
    store.updateDocument(document.id, (current) => ({
      ...current,
      design: { ...current.design, ...values },
    }));
  const addDocument = (
    contextProjectId: string | null = null,
    linkedInFormat?: LinkedInPostSettings,
  ) => {
    setSelection(null);
    store.update((state) => {
      const standalone = state.projects.find((project) => project.standalone);
      const storage = standalone ?? newStandaloneProject();
      const next = {
        ...newWritingDocument(storage.id),
        contextProjectId,
        ...(linkedInFormat ? { linkedInPost: linkedInFormat } : {}),
      };
      return {
        ...state,
        projects: standalone ? state.projects : [...state.projects, storage],
        documents: [...state.documents, next],
        activeDocumentId: next.id,
        view: linkedInFormat ? "designed" : "sparse",
      };
    });
  };
  /** Opens an empty unfiled document, reusing one that is already blank. */
  const openBlankDocument = () => {
    let id = "";
    store.update((state) => {
      const blank = blankDocument(state);
      if (blank) {
        id = blank.id;
        return { ...state, activeDocumentId: blank.id, view: "sparse" };
      }
      const standalone = state.projects.find((project) => project.standalone);
      const storage = standalone ?? newStandaloneProject();
      const next = { ...newWritingDocument(storage.id), contextProjectId: null };
      id = next.id;
      return {
        ...state,
        projects: standalone ? state.projects : [...state.projects, storage],
        documents: [...state.documents, next],
        activeDocumentId: next.id,
        view: "sparse",
      };
    });
    return id;
  };
  const closeStart = () => {
    setStartOpen(false);
    start?.done();
  };
  const focusEditor = (end = false) =>
    window.requestAnimationFrame(() =>
      end ? editorRef.current?.focusEnd() : editorRef.current?.focus(),
    );
  const justWrite = () => {
    closeStart();
    setSelection(null);
    openBlankDocument();
    focusEditor();
  };
  const writeWithPurpose = (id?: string) => {
    closeStart();
    setSelection(null);
    setPurposeFor({ id: id ?? openBlankDocument(), fromStart: id === undefined });
  };
  const resumeDocument = (id: string) => {
    closeStart();
    setSelection(null);
    store.update((state) => ({ ...state, activeDocumentId: id, view: "sparse" }));
    focusEditor(true);
  };
  /** Leaves Write with purpose for Letters; a finished brief opens its outline and message. */
  const finishPurpose = (finished: boolean) => {
    const id = purposeFor?.id;
    setPurposeFor(null);
    if (!id) return;
    store.update((state) => ({
      ...commitPurposeSeries(state, id),
      activeDocumentId: id,
      view: "sparse",
      ...(finished
        ? { includeOutline: true, rightPanel: narrow ? state.rightPanel : "context" }
        : {}),
    }));
    focusEditor();
  };
  const purposeDocument = purposeFor
    ? workspace.documents.find((item) => item.id === purposeFor.id)
    : undefined;
  const documentRow = (item: WritingDocument) => (
    <button
      type="button"
      className="whisk-file"
      key={item.id}
      aria-current={item.id === document.id ? "page" : undefined}
      onClick={() => {
        setSelection(null);
        store.update((state) => ({ ...state, activeDocumentId: item.id }));
      }}
    >
      <FileText size={15} />
      <span>{writingHeadline(item)}</span>
    </button>
  );
  const words = document.text.trim() ? document.text.trim().split(/\s+/u).length : 0;
  const stale =
    document.assistance !== null && document.assistance.source !== assistanceSource(document);
  const outlineVisible = workspace.includeOutline;
  const pendingSelection =
    selection?.documentId === document.id && selection.source === document.text ? selection : null;
  const drafts = highlightDrafts
    .filter((draft) => draft.documentId === document.id)
    .map((draft) => draft.annotation);
  // New highlights appear beside the saved ones while their notes are being written.
  const reviewDocument = {
    ...document,
    annotations: [
      ...document.annotations,
      ...drafts.filter((draft) => !document.annotations.some((item) => item.id === draft.id)),
    ],
  };
  const notesOpen = workspace.view === "review" && workspace.rightPanel === "designer";
  const controlsVisible =
    workspace.view !== "sparse" ||
    chromeVisible ||
    settingsOpen ||
    agentSettingsOpen ||
    revisionsOpen ||
    projectDialogOpen ||
    startOpen ||
    purposeFor !== null ||
    find.open ||
    pendingSelection !== null;
  const findIndex = findCount ? Math.min(find.index, findCount - 1) : 0;
  const openFind = () => {
    if (settingsOpen || agentSettingsOpen || projectDialogOpen || startOpen || purposeFor) return;
    const focused = window.document.activeElement;
    if (!find.open && focused instanceof HTMLElement) findReturnFocus.current = focused;
    // On narrow screens the panes cover the page, and with it every match.
    if (narrow)
      store.update((state) => ({
        ...state,
        ...(designed ? { designedPanel: null } : { rightPanel: null }),
        leftOpen: false,
      }));
    setFind((current) => ({
      ...current,
      open: true,
      focusRequest: current.focusRequest + 1,
      navigation: current.navigation + 1,
    }));
  };
  const stepFind = (delta: number) => {
    if (!findCount) return;
    setFind((current) => ({
      ...current,
      index: (Math.min(current.index, findCount - 1) + delta + findCount) % findCount,
      navigation: current.navigation + 1,
    }));
  };
  const closeFind = () => {
    const active = findRanges.current[findIndex];
    setFind((current) => ({ ...current, open: false }));
    // Like a browser's find, closing leaves the author on the match in the editable views.
    if (active && workspace.view !== "review") editorRef.current?.selectRange(active);
    else if (findReturnFocus.current?.isConnected) findReturnFocus.current.focus();
    else editorRef.current?.focus();
  };
  const onFindShortcut = useEffectEvent((event: globalThis.KeyboardEvent) => {
    const mod = isMacPlatform(navigator.platform)
      ? event.metaKey && !event.ctrlKey
      : event.ctrlKey && !event.metaKey;
    if (!mod || event.altKey || event.isComposing) return;
    const key = event.key.toLowerCase();
    if (key === "f" && !event.shiftKey) {
      event.preventDefault();
      openFind();
    } else if (key === "g" && find.open) {
      event.preventDefault();
      stepFind(event.shiftKey ? -1 : 1);
    }
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listens for the find shortcuts while the writing workspace is open
  useEffect(() => {
    const listener = (event: globalThis.KeyboardEvent) => onFindShortcut(event);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);
  const paintFind = useEffectEvent(() =>
    paintWritingFind(findRanges.current, findRanges.current[findIndex] ?? null),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- collects matches in the shown view and repaints them as the text changes
  useEffect(() => {
    const root = pageRef.current;
    if (!find.open || !root || !find.query.trim()) {
      findRanges.current = [];
      setFindCount(0);
      clearWritingFind();
      return;
    }
    const update = () => {
      findRanges.current = collectWritingFindRanges(root, find.query);
      setFindCount(findRanges.current.length);
      paintFind();
    };
    update();
    let frame: number | null = null;
    const observer = new MutationObserver(() => {
      if (frame === null)
        frame = requestAnimationFrame(() => {
          frame = null;
          update();
        });
    });
    observer.observe(root, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["hidden"],
    });
    return () => {
      observer.disconnect();
      if (frame !== null) cancelAnimationFrame(frame);
      clearWritingFind();
    };
  }, [
    find.open,
    find.query,
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Each view shows different text, so matches are collected again from the new page.
    workspace.view,
    document.id,
  ]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- repaints the current match when the author steps through matches
  useEffect(
    () => paintFind(),
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- The painter reads the latest ranges; a new current match or match count is what needs repainting.
    [findIndex, findCount],
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls to the current match after a search, a step, or a view change, but not while the author types
  useEffect(() => {
    const key = `${find.navigation}:${workspace.view}`;
    const active = findRanges.current[findIndex];
    const canvas = pageRef.current?.closest(".whisk-canvas");
    if (!find.open || findRevealed.current === key || !active || !canvas) return;
    findRevealed.current = key;
    if (!isVisible(active, canvas)) reveal(active, canvas);
  }, [find.open, find.navigation, workspace.view, findIndex]);
  const stageDevice = linkedIn ? device : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scales the LinkedIn device to the stage whenever the stage or the device changes
  useLayoutEffect(() => {
    const { viewport, frame, screen, page } = stageRefs.current;
    if (!viewport || !frame || !screen || !page) return;
    const fit = () => fitLinkedInStage(viewport, frame, screen, page, stageDevice);
    fit();
    if (stageDevice) return observeResize(viewport, fit);
  }, [stageDevice]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- places the "…more" fold from the rendered lines after every render that may have changed them
  useLayoutEffect(() => {
    const card = pageRef.current;
    const fold = foldRef.current;
    if (card && fold && stageDevice && stageDevice !== "pure") placeLinkedInFold(card, fold);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- moves the fold when the post reflows without a render, as when the window or a pane resizes
  useEffect(() => {
    const card = pageRef.current;
    const fold = foldRef.current;
    if (!card || !fold || !stageDevice || stageDevice === "pure") return;
    return observeResize(card, () => placeLinkedInFold(card, fold));
  }, [stageDevice]);
  const showInPreview = (target: string, quote: string) => {
    if (device === "pure") store.update((state) => ({ ...state, publishDevice: "phone" }));
    setEditorHighlight((current) => ({
      documentId: document.id,
      target,
      quote,
      request: (current?.request ?? 0) + 1,
    }));
  };
  const applyEditorHighlight = useEffectEvent((highlight: { target: string; quote: string }) => {
    const card = pageRef.current;
    if (!card) return;
    for (const marked of card.querySelectorAll("[data-editor-hl]"))
      marked.removeAttribute("data-editor-hl");
    const resolved = resolvePublishReplaceTarget(
      document,
      highlight.target,
      highlight.quote,
      series,
    );
    const container =
      resolved?.kind === "comment"
        ? card.querySelector(".whisk-li-comment-text .whisk-li-mirror")
        : resolved?.kind === "slot"
          ? card.querySelector(
              `[data-slot-id="${CSS.escape(resolved.part.slot.id)}"] .whisk-li-mirror`,
            )
          : card.querySelector(".whisk-editor");
    if (!container) return;
    const range = findTextRangeInElement(container, highlight.quote);
    paintEditorHighlight(range);
    const anchorElement =
      range?.startContainer.parentElement?.closest(
        "[data-li-line], p, h1, h2, h3, li, blockquote",
      ) ?? container;
    anchorElement.setAttribute("data-editor-hl", "");
    const scrollHost = card.closest(".whisk-li-scroll");
    if (scrollHost) reveal(range ?? anchorElement, scrollHost);
  });
  const isLinkedIn = Boolean(linkedIn);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls to and highlights a passage chosen from Publish's Editor tab once the editable card is shown
  useEffect(() => {
    const card = pageRef.current;
    if (
      editorHighlight &&
      editorHighlight.documentId === document.id &&
      isLinkedIn &&
      device !== "pure"
    )
      applyEditorHighlight(editorHighlight);
    return () => {
      paintEditorHighlight(null);
      if (card)
        for (const marked of card.querySelectorAll("[data-editor-hl]"))
          marked.removeAttribute("data-editor-hl");
    };
  }, [editorHighlight, document.id, isLinkedIn, device]);
  const openNote = (id: string, edit = false) => {
    setSelection(null);
    if (workspace.view !== "review") setView("review");
    store.update((state) => ({ ...state, rightPanel: "designer" }));
    setActiveNote({ id, scroll: "note", edit });
  };
  const locateHighlight = (annotation: WritingAnnotation) => {
    if (workspace.view !== "review") setView("review");
    setActiveNote({ id: annotation.id, scroll: "text" });
  };
  const putDraft = (annotation: WritingAnnotation) =>
    setHighlightDrafts((current) => [
      ...current.filter((draft) => draft.annotation.id !== annotation.id),
      { documentId: document.id, annotation },
    ]);
  const dropDraft = (annotation: WritingAnnotation) =>
    setHighlightDrafts((current) =>
      current.filter((draft) => draft.annotation.id !== annotation.id),
    );
  const editHighlight = (annotation: WritingAnnotation) => {
    putDraft(annotation);
    openNote(annotation.id, true);
  };
  const agentHighlight = (annotation: WritingAnnotation) =>
    editHighlight({
      ...(drafts.find((draft) => draft.id === annotation.id) ?? annotation),
      destination: "agent",
    });
  const selectHighlight = (
    kind: WritingAnnotation["kind"],
    destination: WritingAnnotation["destination"],
    quick = false,
  ) => {
    if (!pendingSelection) return;
    const annotation = newWritingAnnotation(
      document.text,
      pendingSelection.start,
      pendingSelection.end,
      kind,
      "",
      destination,
    );
    if (quick) {
      store.updateDocument(document.id, (current) => saveWritingAnnotation(current, annotation));
      setSelection(null);
      window.getSelection()?.removeAllRanges();
      setActiveNote({ id: annotation.id, scroll: "note" });
    } else {
      window.getSelection()?.removeAllRanges();
      editHighlight(annotation);
    }
  };
  const saveHighlight = (draft: WritingAnnotation, send: boolean) => {
    const annotationId = draft.id;
    store.updateDocument(document.id, (current) =>
      saveWritingAnnotation(current, {
        ...(current.annotations.find((item) => item.id === annotationId) ?? draft),
        kind: draft.kind,
        note: draft.note.trim(),
        destination: draft.destination,
      }),
    );
    dropDraft(draft);
    setSelection(null);
    if (draft.destination === "todo") store.update((state) => ({ ...state, rightPanel: "todos" }));
    else setActiveNote({ id: annotationId, scroll: "note" });
    if (send) {
      const latest = store
        .getSnapshot()
        .workspace.documents.find((item) => item.id === document.id)!;
      assistant.generate(latest, store, { kind: "highlight", annotationId });
      setAgentSettingsOpen(true);
    }
  };
  const resolveHighlight = (annotation: WritingAnnotation) =>
    store.updateDocument(document.id, (current) => {
      const latest = current.annotations.find((item) => item.id === annotation.id);
      return latest
        ? saveWritingAnnotation(current, { ...latest, resolved: !latest.resolved })
        : current;
    });
  const style = {
    "--whisk-paper": workspace.preferences.paper,
    "--whisk-ink": workspace.preferences.ink,
    "--whisk-font": fonts[workspace.preferences.font],
    "--whisk-size": `${workspace.preferences.fontSize}px`,
    "--whisk-design-font": fonts[document.design.font],
    "--whisk-accent": document.design.accent,
    paddingTop: nativeTitlebarHeight,
  } as CSSProperties;
  const outline = outlineVisible ? (
    <section
      className="whisk-outline"
      aria-label="Suggested unwritten passages"
      data-visible={controlsVisible}
      data-whisk-feature
    >
      <div className="whisk-outline-label">
        <ListTree size={13} /> Unwritten passages {stale && <span>· Draft has changed</span>}
      </div>
      {!document.assistance?.outline.length && (
        <div className="whisk-outline-empty">
          <p>{document.assistance ? "No unwritten passages." : "No outline yet."}</p>
          <span>
            {document.assistance
              ? "Refresh the outline in Agent settings when you want more suggestions."
              : "Generate an outline in Agent settings using your writing and context."}
          </span>
          <button type="button" onClick={() => setAgentSettingsOpen(true)}>
            <Bot size={14} /> Open Agent settings
          </button>
        </div>
      )}
      {document.assistance?.outline.map((passage, index) => (
        <div className="whisk-passage" key={passage.heading}>
          <h2>{passage.heading}</h2>
          <p>{passage.body}</p>
          <button
            type="button"
            onClick={() => {
              store.updateDocument(document.id, (current) => ({
                ...current,
                text: [
                  ...current.blocks,
                  { kind: "h2" as const, text: passage.heading },
                  { kind: "paragraph" as const, text: passage.body },
                ]
                  .map((block) => block.text)
                  .join("\n"),
                blocks: [
                  ...current.blocks,
                  { kind: "h2", text: passage.heading },
                  { kind: "paragraph", text: passage.body },
                ],
                assistance: current.assistance && {
                  ...current.assistance,
                  outline: current.assistance.outline.filter(
                    (_, passageIndex) => passageIndex !== index,
                  ),
                },
              }));
            }}
          >
            Use passage <ArrowUpRight size={12} />
          </button>
        </div>
      ))}
    </section>
  ) : null;

  const answered = Object.entries(document.answers).filter(([, answer]) => answer.trim());
  const reader = document.design.audience.trim();
  // The message: what the author is trying to do, for whom, where, and what should follow.
  const contextPanel = (
    <>
      <div className="whisk-panel-intro">
        <span className="whisk-eyebrow">THE MESSAGE</span>
        <h2>What are you trying to say?</h2>
        <p>Who it’s for, and what should happen next. Every suggestion starts here.</p>
      </div>
      {document.purpose && (
        <ol className="whisk-journey" aria-label="Where this piece is">
          <li data-state="done">
            <span aria-hidden="true">✓</span>Message
          </li>
          <li
            data-state={designed ? "done" : "current"}
            aria-current={designed ? undefined : "step"}
          >
            <span aria-hidden="true">{designed ? "✓" : "2"}</span>Write
          </li>
          <li
            data-state={designed ? "current" : undefined}
            aria-current={designed ? "step" : undefined}
          >
            <span aria-hidden="true">3</span>Design
          </li>
        </ol>
      )}
      <label className="whisk-field">
        <span>I am trying to…</span>
        <textarea
          maxLength={100_000}
          value={document.context}
          onChange={(event) => patch({ context: event.target.value })}
        />
      </label>
      <label className="whisk-field">
        <span>So that…</span>
        <textarea
          rows={2}
          maxLength={2_000}
          value={document.purpose?.outcome ?? ""}
          onChange={(event) =>
            store.updateDocument(document.id, (current) => ({
              ...current,
              purpose: { ...current.purpose, outcome: event.target.value },
            }))
          }
        />
      </label>
      <label className="whisk-field">
        <span>Who is this for?</span>
        <input
          maxLength={2_000}
          value={document.design.audience}
          onChange={(event) => updateDesign({ audience: event.target.value })}
        />
      </label>
      <label className="whisk-field">
        <span>Where is this for?</span>
        <input
          maxLength={2_000}
          value={document.design.destination}
          onChange={(event) => updateDesign({ destination: event.target.value })}
        />
      </label>
      {answered.length > 0 && (
        <section className="whisk-message-answers" aria-label="Answers">
          <span>Answers</span>
          {answered.map(([question, answer]) => (
            <div key={question}>
              <q>{question}</q>
              <p>{answer}</p>
            </div>
          ))}
        </section>
      )}
      <button
        type="button"
        className="whisk-text-action"
        onClick={() => setAgentSettingsOpen(true)}
      >
        <Bot size={14} /> Outline and questions in Agent settings
      </button>
      {document.purpose ? (
        !designed && (
          <div className="whisk-next-step">
            <b>Next: design for attention</b>
            <p>
              {destination === "linkedin"
                ? `Once the words are down, Publish works on the hook, line breaks, signs and images${reader ? ` for ${reader}` : ""}.`
                : "Once the words are down, Publish shows the piece where it is going."}
            </p>
            <button type="button" onClick={() => setView("designed")}>
              Open Publish <ArrowUpRight size={12} />
            </button>
          </div>
        )
      ) : (
        <button
          type="button"
          className="whisk-text-action"
          onClick={() => writeWithPurpose(document.id)}
        >
          <Target size={14} /> Write with purpose…
        </button>
      )}
    </>
  );
  const todoPanel = (
    <TodoPanel
      key={document.id}
      document={document}
      text={todoDraft.documentId === document.id ? todoDraft.text : ""}
      onText={(text) => setTodoDraft({ documentId: document.id, text })}
      onAdd={(text) =>
        store.updateDocument(document.id, (current) => ({
          ...current,
          todos: [...current.todos, { id: randomUUID(), text, done: false, annotationId: null }],
        }))
      }
      onToggle={(todo) =>
        store.updateDocument(document.id, (current) =>
          setWritingTodoDone(current, todo.id, !todo.done),
        )
      }
      onDelete={(todo) =>
        store.updateDocument(document.id, (current) => ({
          ...current,
          todos: current.todos.filter((item) => item.id !== todo.id),
        }))
      }
      onInspect={locateHighlight}
      onAgent={agentHighlight}
    />
  );
  const publishTabs = [
    ["editor", "Editor"],
    ["formats", "Formats"],
    ["signs", "Signs"],
    ["images", "Images"],
    ["style", "Style"],
    ["ship", "Ship"],
  ] as const;

  return (
    <div
      className="whisk-app"
      ref={appRef}
      style={style}
      onPointerMove={showChrome}
      onPointerLeave={() => {
        featureHovered.current = false;
        showChrome();
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          if (
            settingsOpen ||
            agentSettingsOpen ||
            projectDialogOpen ||
            revisionsOpen ||
            startOpen ||
            purposeFor
          )
            return;
          if (pendingSelection) {
            setSelection(null);
            return;
          }
          store.update((state) => ({
            ...state,
            ...(designed ? { designedPanel: null } : { rightPanel: null }),
            leftOpen: false,
          }));
          editorRef.current?.focus();
        }
      }}
    >
      {nativeTitlebarHeight > 0 && (
        <div
          className="whisk-native-titlebar"
          style={{ height: nativeTitlebarHeight }}
          aria-hidden="true"
          data-visible={controlsVisible}
          data-whisk-feature
        />
      )}
      <a className="whisk-skip" href="#whisk-writing">
        Skip to writing
      </a>
      {workspace.leftOpen && (
        <WritingPane side="left" visible={controlsVisible}>
          <div className="whisk-brand">
            <Feather size={22} strokeWidth={1.5} />
            <strong>Whisk</strong>
            <span>Write something.</span>
          </div>
          <button
            type="button"
            className="whisk-new-file whisk-new-document"
            onClick={() => addDocument()}
          >
            <Plus size={16} /> New document
          </button>
          <button
            type="button"
            className="whisk-new-file whisk-new-purpose"
            onClick={() => writeWithPurpose()}
          >
            <Target size={15} /> Write with purpose
          </button>
          <nav aria-label="Unfiled documents">
            <div className="whisk-sidebar-heading">Unfiled</div>
            {workspace.documents
              .filter((item) => !writingContextProject(item, workspace.projects))
              .map(documentRow)}
            {standaloneProject && !standaloneProject.folder && folders && !folders.retryDefault && (
              <button
                type="button"
                className="whisk-project-folder-action"
                onClick={() => {
                  setProjectToAttach(standaloneProject.id);
                  setDocumentToFile(null);
                  setProjectDialogOpen(true);
                }}
              >
                <FolderPlus size={12} /> Save to folder…
              </button>
            )}
          </nav>
          <div className="whisk-sidebar-heading">
            <span>PROJECTS</span>
            <Tool
              label="New project"
              onClick={() => {
                setProjectToAttach(null);
                setDocumentToFile(null);
                setProjectDialogOpen(true);
              }}
            >
              <FolderPlus size={16} />
            </Tool>
          </div>
          <label className="whisk-document-project">
            <span>Document project</span>
            <select
              value={contextProject?.id ?? ""}
              onChange={(event) => {
                if (event.target.value === "__new__") {
                  setDocumentToFile(document.id);
                  setProjectToAttach(null);
                  setProjectDialogOpen(true);
                } else patch({ contextProjectId: event.target.value || null });
              }}
            >
              <option value="">Unfiled</option>
              {projects.map((project) => (
                <option key={project.id} value={project.id}>
                  {project.name}
                </option>
              ))}
              <option value="__new__">New project…</option>
            </select>
          </label>
          <nav aria-label="Writing projects">
            {projects.map((project) => (
              <details className="whisk-project" key={project.id} open>
                <summary>
                  <ChevronDown size={14} />
                  <span>{project.name}</span>
                </summary>
                {project.folder ? (
                  <div className="whisk-project-storage">
                    <span className="whisk-folder-path">{project.folder.path}</span>
                    <button
                      type="button"
                      aria-label={`Reload ${project.name} from folder`}
                      onClick={() => {
                        void folders?.files.reload(project.id);
                      }}
                    >
                      <RefreshCw size={12} />
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="whisk-project-folder-action"
                    onClick={() => {
                      setProjectToAttach(project.id);
                      setProjectDialogOpen(true);
                    }}
                  >
                    <FolderPlus size={12} /> Save to folder…
                  </button>
                )}
                {workspace.documents
                  .filter(
                    (item) => writingContextProject(item, workspace.projects)?.id === project.id,
                  )
                  .map(documentRow)}
              </details>
            ))}
          </nav>
          <div className="whisk-sidebar-bottom">
            <span className="whisk-local">
              <span />{" "}
              {workspace.projects.some((project) => project.folder)
                ? "Files with browser recovery"
                : "Saved on this browser"}
            </span>
            <span className="whisk-build-meta">
              <span>v{APP_VERSION}</span>
              {BUILD_TIMECODE && (
                <>
                  <span aria-hidden="true">·</span>
                  <time dateTime={APP_BUILD_TIME}>{BUILD_TIMECODE}</time>
                </>
              )}
            </span>
          </div>
        </WritingPane>
      )}

      <main className="whisk-main" id="whisk-writing">
        <header className="whisk-toolbar" data-visible={controlsVisible} data-whisk-feature>
          <div className="whisk-toolbar-start">
            <Tool
              label={workspace.leftOpen ? "Hide projects" : "Show projects"}
              active={workspace.leftOpen}
              onClick={() => store.update((state) => ({ ...state, leftOpen: !state.leftOpen }))}
            >
              <PanelLeft size={17} />
            </Tool>
            <span className="whisk-breadcrumb">{writingHeadline(document)}</span>
            {designed && (
              <button
                type="button"
                className="whisk-publish-to"
                aria-expanded={choosing}
                aria-label={`Publish to ${destination ? publishDestinationLabel(destination) : "…"}, change destination`}
                disabled={destination === null}
                onClick={() => setChoosingDestination(!choosingDestination)}
              >
                <span>Publish to</span>
                <b>{destination ? publishDestinationLabel(destination) : "…"}</b> ▾
              </button>
            )}
          </div>
          <div className="whisk-views" role="group" aria-label="Writing view">
            {(
              [
                ["sparse", "Letters"],
                ["designed", "Publish"],
                ["review", "Review"],
              ] as const
            ).map(([value, label]) => (
              <button
                type="button"
                key={value}
                aria-pressed={workspace.view === value}
                onClick={() => setView(value)}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="whisk-toolbar-end">
            <Tool label="Revision history" onClick={() => setRevisionsOpen(true)}>
              <History size={17} />
            </Tool>
            <Tool
              label="Find in document"
              active={find.open}
              hint={`Find (${isMacPlatform(navigator.platform) ? "⌘" : "Ctrl+"}F)`}
              onClick={() => (find.open ? closeFind() : openFind())}
            >
              <Search size={17} />
            </Tool>
            <Tool
              label="Shadow outline"
              active={workspace.includeOutline}
              hint={workspace.includeOutline ? "Hide shadow outline" : "Show shadow outline"}
              onClick={() =>
                store.update((state) => ({ ...state, includeOutline: !state.includeOutline }))
              }
            >
              <ListTree size={17} />
            </Tool>
            <Tool
              label="Agent settings"
              active={agentSettingsOpen}
              onClick={() => setAgentSettingsOpen(true)}
            >
              <Bot size={17} />
            </Tool>
            <Tool label="Writing settings" onClick={() => setSettingsOpen(true)}>
              <Settings2 size={17} />
            </Tool>
            <Tool
              label={`${rightOpen ? "Hide" : "Show"} ${rightPaneName(workspace.view === "review", designed, designed && (choosing || Boolean(linkedIn)))}`}
              active={rightOpen}
              onClick={() => {
                if (designed && choosingDestination) setChoosingDestination(false);
                else if (designed) setDesignPanel(rightOpen ? null : "styles");
                else setPanel(workspace.rightPanel ?? "context");
              }}
            >
              <PanelRight size={17} />
            </Tool>
          </div>
        </header>
        {find.open && (
          <WritingFindBar
            query={find.query}
            count={findCount}
            index={findIndex}
            focusRequest={find.focusRequest}
            onQueryChange={(query) =>
              setFind((current) => ({
                ...current,
                query,
                index: 0,
                navigation: current.navigation + 1,
              }))
            }
            onNext={() => stepFind(1)}
            onPrevious={() => stepFind(-1)}
            onClose={closeFind}
          />
        )}

        {(saveError || importError || fileStatus?.phase === "error") && (
          <div className="whisk-notice" role="alert" data-whisk-feature>
            {saveError ?? importError ?? fileStatus?.message}
            {fileStatus?.phase === "error" && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    if (currentProject.folder) void folders?.files.flush(currentProject.id);
                    else folders?.retryDefault?.(currentProject.id);
                  }}
                >
                  Retry file save
                </button>
                {currentProject.folder && (
                  <button
                    type="button"
                    onClick={() => {
                      void folders?.files.reload(currentProject.id);
                    }}
                  >
                    Reload folder, keep recovery copy
                  </button>
                )}
              </>
            )}
            <button
              type="button"
              onClick={() =>
                download(
                  JSON.stringify(workspace, null, 2),
                  "whisk-backup.json",
                  "application/json",
                )
              }
            >
              Export backup
            </button>
          </div>
        )}
        <div
          className={`whisk-canvas ${designed ? (linkedIn ? "whisk-designed whisk-linkedin" : `whisk-designed whisk-layout-${document.design.layout}`) : ""}`}
          data-visible={controlsVisible}
          data-publish-closed={choosing || undefined}
        >
          {designed && !linkedIn && (
            <div className="whisk-preview-controls">
              <span>PAGE</span>
            </div>
          )}
          {workspace.view === "review" && (
            <div className="whisk-preview-controls">
              <span>REVIEW</span>
              <span>Select text to highlight, note, or act.</span>
            </div>
          )}
          {linkedIn && (
            <PublishStageBar
              device={device}
              focus={designedPanel === null}
              onDevice={(publishDevice) => store.update((state) => ({ ...state, publishDevice }))}
              onFocus={() => setDesignPanel(designedPanel === null ? "styles" : null)}
            />
          )}
          {/* The stage wraps the page in every view, so the editor and its undo history stay
              mounted while LinkedIn's device frames come and go around it. */}
          <div
            className={linkedIn ? "whisk-li-viewport" : "whisk-li-pass"}
            ref={(element) => {
              stageRefs.current.viewport = element;
            }}
            inert={choosing || undefined}
          >
            <div
              className={linkedIn ? `whisk-li-frame whisk-li-${device}` : "whisk-li-pass"}
              ref={(element) => {
                stageRefs.current.frame = element;
              }}
            >
              {linkedIn && device === "phone" && <LinkedInPhoneTop avatar={profile.avatar} />}
              <div
                className={linkedIn ? "whisk-li-scroll" : "whisk-li-pass"}
                ref={(element) => {
                  stageRefs.current.screen = element;
                }}
              >
                <div
                  className={linkedIn ? "whisk-li-page" : "whisk-li-pass"}
                  ref={(element) => {
                    stageRefs.current.page = element;
                  }}
                >
                  {linkedIn && device === "laptop" && <LinkedInLaptopNav />}
                  <div className={linkedIn ? "whisk-li-cols" : "whisk-li-pass"}>
                    {linkedIn && device === "laptop" && <LinkedInLaptopLeft profile={profile} />}
                    <div className={linkedIn ? "whisk-li-center" : "whisk-li-pass"}>
                      {linkedIn && device === "laptop" && (
                        <LinkedInStartPost avatar={profile.avatar} />
                      )}
                      <article
                        className={linkedIn ? "whisk-page whisk-li-card" : "whisk-page"}
                        aria-label={linkedIn ? "LinkedIn post preview" : undefined}
                        data-hide-title={linkedIn && !linkedIn.includeTitle ? true : undefined}
                        hidden={Boolean(linkedIn) && device === "pure"}
                        ref={pageRef}
                        onFocus={(event) => {
                          if (!linkedIn) return;
                          if (event.target instanceof HTMLTextAreaElement)
                            signTarget.current = event.target;
                          else if (event.target.closest(".whisk-editor")) signTarget.current = null;
                        }}
                      >
                        {linkedIn && (
                          <LinkedInCardHead profile={profile} onEditProfile={editProfile} />
                        )}
                        {linkedIn && resolvedPost && (
                          <LinkedInSlotLines
                            parts={resolvedPost.before}
                            position="before"
                            onChange={(part, value) =>
                              updateLinkedIn((current) =>
                                editLinkedInSlot(current, part.slot.id, value, part.rendered),
                              )
                            }
                            onReset={(part) =>
                              updateLinkedIn((current) => resetLinkedInSlot(current, part.slot.id))
                            }
                          />
                        )}
                        {designed && !linkedIn && (
                          <div className="whisk-design-kicker">
                            {document.design.destination || "A work in progress"}
                          </div>
                        )}
                        {workspace.view === "review" && (
                          <input
                            className="whisk-title"
                            aria-label="Document title"
                            placeholder="Untitled"
                            maxLength={200}
                            value={document.title}
                            onChange={(event) => patch({ title: event.target.value })}
                          />
                        )}
                        <WritingEditor
                          key={document.id}
                          ref={editorRef}
                          document={document}
                          hidden={workspace.view === "review"}
                          hideTitle={Boolean(linkedIn && !linkedIn.includeTitle)}
                          linkedInPaste={destination === "linkedin"}
                          audience={designed && !linkedIn ? document.design.audience : ""}
                          autoFocus={
                            workspace.view === "sparse" && !document.title && !document.text
                          }
                          readOnly={fileStatus?.phase === "loading"}
                          onSelect={setSelection}
                          onChange={(writing) => {
                            patch(writing);
                            if (!featureHovered.current) setChromeVisible(false);
                          }}
                        />
                        {linkedIn && resolvedPost && (
                          <LinkedInSlotLines
                            parts={resolvedPost.after}
                            position="after"
                            onChange={(part, value) =>
                              updateLinkedIn((current) =>
                                editLinkedInSlot(current, part.slot.id, value, part.rendered),
                              )
                            }
                            onReset={(part) =>
                              updateLinkedIn((current) => resetLinkedInSlot(current, part.slot.id))
                            }
                          />
                        )}
                        {linkedIn && (
                          <div className="whisk-li-fold" ref={foldRef} hidden aria-hidden="true">
                            <span>“…more” cuts here</span>
                          </div>
                        )}
                        {linkedIn && resolvedPost?.image && (
                          <LinkedInImageSlot image={resolvedPost.image} loaded={loadedPostImage} />
                        )}
                        {linkedIn && resolvedPost && (
                          <LinkedInCardFooter
                            profile={profile}
                            comment={commentText}
                            markWraps
                            maxCharsPerLine={resolvedPost.comment.slot?.maxCharsPerLine}
                            onComment={(value) =>
                              updateLinkedIn((current) =>
                                editLinkedInComment(current, value, resolvedPost.comment.rendered),
                              )
                            }
                            onResetComment={
                              resolvedPost.comment.detached && resolvedPost.comment.slot
                                ? () =>
                                    updateLinkedIn((current) =>
                                      resetLinkedInSlot(current, resolvedPost.comment.slot!.id),
                                    )
                                : undefined
                            }
                          />
                        )}
                        {workspace.view === "review" && (
                          <ReviewText
                            document={reviewDocument}
                            activeId={activeNote?.id ?? null}
                            onSelect={setSelection}
                            onInspect={(annotation) => openNote(annotation.id)}
                          />
                        )}
                        {!linkedIn && outline}
                      </article>
                      {linkedIn && device === "pure" && (
                        <LinkedInPureCard
                          profile={profile}
                          text={postText}
                          comment={commentText}
                          image={resolvedPost?.image}
                          loadedImage={loadedPostImage}
                          onEditProfile={editProfile}
                        />
                      )}
                      {linkedIn && document.assistance?.outline.length ? (
                        <div className="whisk-linkedin-outline">{outline}</div>
                      ) : null}
                      {linkedIn && device === "laptop" && <LinkedInSkeletonPost />}
                    </div>
                    {linkedIn && device === "laptop" && <LinkedInLaptopRight />}
                  </div>
                </div>
              </div>
              {linkedIn && device === "phone" && <LinkedInPhoneNav />}
              {linkedIn && device === "laptop" && (
                <div className="whisk-li-base" aria-hidden="true" />
              )}
            </div>
          </div>
          {designed && !linkedIn && document.design.instructions && (
            <div className="whisk-preview-footnote">{document.design.instructions}</div>
          )}
        </div>

        <footer className="whisk-status" data-visible={controlsVisible} data-whisk-feature>
          <span>
            {words.toLocaleString()} {words === 1 ? "word" : "words"}
            <span className="whisk-status-dot">·</span>
            {saveError
              ? "Export to keep your work"
              : currentProject.folder
                ? fileStatus?.phase === "saved" &&
                  /[/\\]Documents[/\\]Whisk[/\\]?$/i.test(currentProject.folder.path)
                  ? "Saved to Documents/Whisk"
                  : (fileStatus?.message ?? "Opening folder…")
                : fileStatus?.phase === "error"
                  ? "Saved in browser · Folder unavailable"
                  : "Saved in this browser"}
          </span>
          <button
            type="button"
            onClick={() => {
              if (linkedIn) {
                setPublishTab("todos");
                return;
              }
              if (designed) setView("sparse");
              store.update((state) => ({ ...state, rightPanel: "todos" }));
            }}
          >
            <ListTodo size={14} /> Todos · {document.todos.filter((todo) => !todo.done).length}
          </button>
          {workspace.view === "review" && (
            <button
              type="button"
              onClick={() => store.update((state) => ({ ...state, rightPanel: "designer" }))}
            >
              <StickyNote size={14} /> Notes · {document.annotations.length}
            </button>
          )}
          <button
            type="button"
            aria-label="Discuss document"
            onClick={() => setPanel("conversation")}
          >
            <MessageSquare size={14} /> Conversation
          </button>
          <button
            type="button"
            onClick={() => (linkedIn ? setPublishTab("context") : setPanel("context"))}
          >
            Message <ArrowUpRight size={12} />
          </button>
        </footer>
        {pendingSelection && (
          <WritingSelectionToolbar
            selection={pendingSelection}
            review={workspace.view === "review"}
            onFormat={(kind) => editorRef.current?.format(kind)}
            onHighlight={selectHighlight}
            onDiscuss={() => {
              setConversationDraft({
                ...conversationDraft,
                quote: document.text
                  .slice(pendingSelection.start, pendingSelection.end)
                  .slice(0, 2_000),
              });
              setSelection(null);
              store.update((state) => ({ ...state, rightPanel: "conversation" }));
            }}
            onSaveMine={linkedIn ? saveSelectionToMine : undefined}
            onDismiss={() => setSelection(null)}
          />
        )}
      </main>

      {choosing && (
        <WritingPane side="right" visible publish>
          <PublishDestinations current={destination} onChoose={chooseDestination} />
        </WritingPane>
      )}

      {!choosing && linkedIn && designedPanel && (
        <WritingPane side="right" visible publish>
          <div className="whisk-publish-tabs" role="group" aria-label="Publish tabs">
            {publishTabs.map(([tab, label]) => (
              <button
                type="button"
                key={tab}
                aria-pressed={publishTab === tab}
                onClick={() => setPublishTab(tab)}
              >
                {label}
              </button>
            ))}
            <span className="whisk-publish-tabs-end">
              <Tool
                label="Message"
                hint="Message"
                active={publishTab === "context"}
                onClick={() => setPublishTab("context")}
              >
                <Target size={15} />
              </Tool>
              <Tool
                label="Todos"
                hint="Todos"
                active={publishTab === "todos"}
                onClick={() => setPublishTab("todos")}
              >
                <ListTodo size={15} />
              </Tool>
            </span>
          </div>
          <div
            className="whisk-publish-pane"
            data-chat={publishTab === "editor" || undefined}
            key={document.id}
          >
            {publishTab === "editor" && resolvedPost ? (
              <PublishEditor
                document={document}
                kit={kit}
                format={currentFormat}
                series={series}
                resolvedPost={resolvedPost}
                postText={postText}
                commentText={commentText}
                protectBlankLines={protectBlankLines}
                previousPost={previousSeriesPost}
                conversation={assistant.conversation}
                draft={conversationDraft}
                extraContext={editorExtraContexts[document.id] ?? ""}
                dismissed={dismissedEditorActions}
                onDraft={setConversationDraft}
                onExtraContext={(text) =>
                  setEditorExtraContexts((current) => ({ ...current, [document.id]: text }))
                }
                onApply={(id, actions, earlierDraft) =>
                  store.updateDocument(document.id, (item) =>
                    applyWritingConversationActions(item, id, actions, earlierDraft, series),
                  )
                }
                onDismiss={(key) =>
                  setDismissedEditorActions((current) => {
                    const next = new Set(current);
                    next.add(key);
                    return next;
                  })
                }
                onShowInPost={showInPreview}
                onSettings={() => setAgentSettingsOpen(true)}
              />
            ) : publishTab === "formats" ? (
              <PublishFormats
                kit={kit}
                post={linkedIn}
                series={series}
                allSeries={projectSeries}
                onApply={applyFormat}
                onNext={startNextSeriesPost}
                onFace={(face) =>
                  updateLinkedIn((current) => {
                    const { face: _previous, ...rest } = current;
                    return face === undefined ? rest : { ...rest, face };
                  })
                }
                onAddFace={addFace}
                onSeries={(values) => {
                  if (series) updateSeries(series.id, (current) => ({ ...current, ...values }));
                }}
                onFormat={editFormat}
                onNewFormat={() => {
                  const created = blankFormat();
                  kitStore.update((current) => ({
                    ...current,
                    formats: [...current.formats, created],
                  }));
                  return created.id;
                }}
                onSaveAsFormat={savePostAsFormat}
              />
            ) : publishTab === "signs" ? (
              <PublishSigns
                mine={kit.signs}
                letters={
                  <div className="whisk-design-style-panel">
                    <p className="whisk-panel-hint">
                      Select text in the post to style it, or choose a style before typing.
                    </p>
                    <LinkedInStyleOptions label="Draft styles" onChange={applyLetterStyle} />
                    <label className="whisk-design-check">
                      <input
                        type="checkbox"
                        checked={linkedIn.unicodeEmphasis}
                        onChange={(event) =>
                          updateLinkedIn({ unicodeEmphasis: event.target.checked })
                        }
                      />
                      Convert existing bold and italic on copy
                    </label>
                    <p className="whisk-panel-hint">
                      LinkedIn styles use Unicode letters. Screen readers and search may handle
                      those letters differently.
                    </p>
                  </div>
                }
                onInsert={insertSign}
                onRemoveMine={(id) =>
                  kitStore.update((current) => ({
                    ...current,
                    signs: current.signs.filter((item) => item.id !== id),
                  }))
                }
              />
            ) : publishTab === "images" ? (
              <PublishImages
                series={series}
                episode={linkedIn.episode}
                folder={Boolean(currentProject.folder && folders?.images)}
                imageCache={imageCache}
                choices={postImageChoices(linkedIn, series)}
                shown={resolvedPost?.image?.path}
                notice={postImageNotice}
                onAdd={addImageToPost}
                onChoose={(path) => updateLinkedIn((current) => choosePostImage(current, path))}
                onTakeOff={(path) => updateLinkedIn((current) => removePostImage(current, path))}
                onUpload={uploadSeriesImage}
                onRemove={removeSeriesImage}
              />
            ) : publishTab === "style" ? (
              <PublishStyle
                kit={kit}
                status={kitStatus}
                nameRef={profileNameRef}
                onKit={kitStore.update}
                onImport={(raw) => kitStore.importJson(raw)}
                onExport={() =>
                  download(kitStore.exportJson(), "whisk-linkedin-kit.json", "application/json")
                }
                onRestore={() => kitStore.restoreRecovered()}
                onDismissNotice={() => kitStore.dismissNotice()}
                onReload={() => {
                  void kitStore.reload();
                }}
              />
            ) : publishTab === "context" ? (
              contextPanel
            ) : publishTab === "todos" ? (
              todoPanel
            ) : (
              <PublishShip
                post={postText}
                comment={commentText}
                image={
                  loadedPostImage && resolvedPost?.image?.path
                    ? { image: loadedPostImage, path: resolvedPost.image.path }
                    : null
                }
                hook={resolvedPost?.hook ? resolvedPost.hook.shown : null}
                commentMax={resolvedPost?.comment.slot?.maxCharsPerLine}
                protect={protectBlankLines}
                includeTitle={linkedIn.includeTitle}
                onIncludeTitle={(includeTitle) => updateLinkedIn({ includeTitle })}
                onProtect={(protect) =>
                  store.update((state) => ({
                    ...state,
                    preferences: { ...state.preferences, protectBlankLines: protect },
                  }))
                }
              />
            )}
          </div>
        </WritingPane>
      )}

      {!choosing && designed && !linkedIn && designedPanel && (
        <WritingPane side="right" visible design>
          <div className="whisk-inspector-heading">
            <div role="group" aria-label="Design tabs">
              <button
                type="button"
                aria-pressed={designedPanel === "styles"}
                onClick={() => setDesignPanel("styles")}
              >
                Icons &amp; styles
              </button>
              <button
                type="button"
                aria-pressed={designedPanel === "destination"}
                onClick={() => setDesignPanel("destination")}
              >
                Directions
              </button>
            </div>
            <Tool label="Close design tools" onClick={() => setDesignPanel(null)}>
              <X size={16} />
            </Tool>
          </div>
          {designedPanel === "destination" ? (
            <WritingDesignDirections
              design={document.design}
              onChange={updateDesign}
              onAgent={() => setAgentSettingsOpen(true)}
            />
          ) : (
            <div className="whisk-design-style-panel" key={document.id}>
              <section aria-label="Text styles">
                <h3>Text styles</h3>
                <p className="whisk-panel-hint">
                  Select text to style it, or choose a style before typing.
                </p>
                <WritingPageEmphasis onFormat={(kind) => editorRef.current?.format(kind)} />
              </section>
              <details className="whisk-design-details">
                <summary>Page appearance</summary>
                <WritingPageAppearance design={document.design} onChange={updateDesign} />
              </details>
              <WritingDesignPalette onInsert={insertSign} />
            </div>
          )}
        </WritingPane>
      )}

      {!designed && workspace.rightPanel && (
        <WritingPane
          side="right"
          visible={controlsVisible}
          notes={workspace.view === "review" && workspace.rightPanel !== "conversation"}
        >
          <div className="whisk-inspector-heading">
            <div role="group" aria-label="Right pane">
              <button
                type="button"
                aria-pressed={workspace.rightPanel === "context"}
                onClick={() => setPanel("context")}
              >
                Message
              </button>
              <button
                type="button"
                aria-pressed={workspace.rightPanel === "todos"}
                onClick={() => setPanel("todos")}
              >
                Todos
              </button>
              <button
                type="button"
                aria-pressed={workspace.rightPanel === "designer"}
                onClick={() => setPanel("designer")}
              >
                {workspace.view === "review" ? "Notes" : "Designer"}
              </button>
              <button
                type="button"
                aria-pressed={workspace.rightPanel === "conversation"}
                onClick={() => setPanel("conversation")}
              >
                Conversation
              </button>
            </div>
            <Tool
              label="Close right pane"
              onClick={() => store.update((state) => ({ ...state, rightPanel: null }))}
            >
              <X size={16} />
            </Tool>
          </div>
          {workspace.rightPanel === "conversation" ? (
            <WritingConversationPanel
              key={document.id}
              document={document}
              project={contextProject?.name}
              conversation={assistant.conversation}
              draft={conversationDraft}
              onDraft={setConversationDraft}
              onApply={(id, actions, earlierDraft) =>
                store.updateDocument(document.id, (item) =>
                  applyWritingConversationActions(item, id, actions, earlierDraft),
                )
              }
              onOpenTarget={(id, todo) => {
                if (todo) {
                  store.update((state) => ({ ...state, rightPanel: "todos" }));
                  return;
                }
                setView("review");
                openNote(id);
              }}
              onSettings={() => setAgentSettingsOpen(true)}
            />
          ) : workspace.rightPanel === "context" ? (
            contextPanel
          ) : workspace.rightPanel === "todos" ? (
            todoPanel
          ) : notesOpen ? (
            <ReviewNotes
              document={reviewDocument}
              drafts={drafts}
              activeId={activeNote?.id ?? null}
              busy={assistant.busy}
              available={assistant.available}
              error={assistant.error}
              onLocate={locateHighlight}
              onEdit={editHighlight}
              onDraft={putDraft}
              onCancel={dropDraft}
              onSave={saveHighlight}
              onAgent={agentHighlight}
              onResolve={resolveHighlight}
              onSettings={() => setAgentSettingsOpen(true)}
              onTodo={(annotation) => {
                store.updateDocument(document.id, (current) =>
                  saveWritingAnnotation(current, {
                    ...(current.annotations.find((item) => item.id === annotation.id) ??
                      annotation),
                    destination: "todo",
                  }),
                );
                store.update((state) => ({ ...state, rightPanel: "todos" }));
              }}
              onDelete={(annotation) => {
                store.updateDocument(document.id, (current) => ({
                  ...current,
                  annotations: current.annotations.filter((item) => item.id !== annotation.id),
                  todos: current.todos.map((todo) =>
                    todo.annotationId === annotation.id ? { ...todo, annotationId: null } : todo,
                  ),
                }));
                dropDraft(annotation);
              }}
            />
          ) : (
            <>
              <div className="whisk-panel-intro">
                <span className="whisk-eyebrow">WORDS, WITH A FORM</span>
                <h2>Make it feel right.</h2>
                <p>Think about the person on the other side of the page.</p>
              </div>
              <WritingDesignDirections
                design={document.design}
                onChange={updateDesign}
                onAgent={() => setAgentSettingsOpen(true)}
              />
              <WritingPageAppearance design={document.design} onChange={updateDesign} />
              <button type="button" className="whisk-primary" onClick={() => setView("designed")}>
                See it in Publish <ArrowUpRight size={14} />
              </button>
            </>
          )}
        </WritingPane>
      )}

      <Dialog.Root open={agentSettingsOpen} onOpenChange={setAgentSettingsOpen}>
        <Dialog.Portal>
          <Dialog.Backdrop className="whisk-dialog-backdrop" />
          <Dialog.Popup className="whisk-dialog whisk-agent-settings" data-whisk-feature>
            <div className="whisk-dialog-heading">
              <Dialog.Title>
                <Bot size={20} /> Agent settings
              </Dialog.Title>
              <Dialog.Close aria-label="Close agent settings">
                <X size={18} />
              </Dialog.Close>
            </div>
            <Dialog.Description>
              Choose your agent, refresh suggestions, and manage requests. Your writing stays yours.
            </Dialog.Description>
            <div className="whisk-assistant-info">
              {assistant.controls}
              <p>{assistant.label}</p>
              {stale && <p>Your draft or context has changed. Refresh when you’re ready.</p>}
              {assistant.error && (
                <p role="alert" className="whisk-error">
                  {assistant.error}
                </p>
              )}
              {assistant.busy && (
                <button type="button" onClick={assistant.cancel}>
                  Stop generation
                </button>
              )}
              {assistant.thread && (
                <Link to="/$environmentId/$threadId" params={assistant.thread}>
                  Open assistant thread <ArrowUpRight size={12} />
                </Link>
              )}
              {assistant.conversation?.thread && (
                <Link to="/$environmentId/$threadId" params={assistant.conversation.thread}>
                  Open conversation thread <ArrowUpRight size={12} />
                </Link>
              )}
              <Link to="/agents">
                Agent workspace <ArrowUpRight size={12} />
              </Link>
              <Link to="/settings/providers">
                Provider settings <ArrowUpRight size={12} />
              </Link>
            </div>

            <div className="whisk-card-actions">
              <button
                type="button"
                className="whisk-primary"
                disabled={assistant.busy || !assistant.available}
                onClick={() => {
                  store.update((state) => ({ ...state, includeOutline: true }));
                  assistant.generate(document, store, "outline");
                }}
              >
                Update outline
              </button>
              <button
                type="button"
                className="whisk-primary"
                disabled={assistant.busy || !assistant.available}
                onClick={() => {
                  setView("designed");
                  assistant.generate(document, store, "design");
                }}
              >
                Apply design directions
              </button>
            </div>
            <div className="whisk-question-heading">
              <ListTree size={14} />
              <h3>Questions to think with</h3>
            </div>
            {document.assistance?.questions.length ? (
              document.assistance.questions.map((question) => (
                <label className="whisk-field whisk-question" key={question}>
                  <span>{question}</span>
                  <textarea
                    placeholder="Only if it helps…"
                    maxLength={2_000}
                    value={document.answers[question] ?? ""}
                    onChange={(event) =>
                      store.updateDocument(document.id, (current) => ({
                        ...current,
                        answers: { ...current.answers, [question]: event.target.value },
                      }))
                    }
                  />
                </label>
              ))
            ) : (
              <p className="whisk-panel-hint">
                Your assistant will offer a few optional questions when you update the outline.
              </p>
            )}

            {document.annotations.some((item) => item.reply) && (
              <section className="whisk-agent-results" aria-label="Highlight resolutions">
                <h3>Highlight resolutions</h3>
                {document.annotations
                  .filter((item) => item.reply)
                  .map((annotation) => (
                    <article key={annotation.id} className="whisk-review-card">
                      <blockquote>{annotation.quote}</blockquote>
                      <HighlightReply document={document} annotation={annotation} />
                      <button
                        type="button"
                        className="whisk-text-action"
                        onClick={() => {
                          setAgentSettingsOpen(false);
                          locateHighlight(annotation);
                        }}
                      >
                        See in Review
                      </button>
                    </article>
                  ))}
              </section>
            )}
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>

      <Dialog.Root open={settingsOpen} onOpenChange={setSettingsOpen}>
        <Dialog.Portal>
          <Dialog.Backdrop className="whisk-dialog-backdrop" />
          <Dialog.Popup className="whisk-dialog">
            <div className="whisk-dialog-heading">
              <Dialog.Title>Make room for your words.</Dialog.Title>
              <Dialog.Close aria-label="Close settings">
                <X size={18} />
              </Dialog.Close>
            </div>
            <Dialog.Description>
              Writing preferences apply to Letters and Review. Publish has its own typography.
            </Dialog.Description>
            <label className="whisk-field">
              <span>Writing font</span>
              <select
                value={workspace.preferences.font}
                onChange={(event) =>
                  store.update((state) => ({
                    ...state,
                    preferences: {
                      ...state.preferences,
                      font: event.target.value as WritingWorkspaceState["preferences"]["font"],
                    },
                  }))
                }
              >
                <option value="serif">Serif</option>
                <option value="sans">Sans serif</option>
                <option value="mono">Monospace</option>
              </select>
            </label>
            <label className="whisk-field">
              <span>Text size · {workspace.preferences.fontSize}px</span>
              <input
                type="range"
                min="16"
                max="32"
                value={workspace.preferences.fontSize}
                onChange={(event) =>
                  store.update((state) => ({
                    ...state,
                    preferences: { ...state.preferences, fontSize: Number(event.target.value) },
                  }))
                }
              />
            </label>
            {(
              [
                ["paper", "Paper color"],
                ["ink", "Text color"],
              ] as const
            ).map(([key, label]) => (
              <label className="whisk-field whisk-color" key={key}>
                <span>{label}</span>
                <input
                  type="color"
                  value={workspace.preferences[key]}
                  onChange={(event) =>
                    store.update((state) => ({
                      ...state,
                      preferences: { ...state.preferences, [key]: event.target.value },
                    }))
                  }
                />
              </label>
            ))}
            <div className="whisk-export-actions">
              <button
                type="button"
                onClick={() =>
                  download(
                    documentMarkdown(document),
                    `${(document.title || "Untitled").replace(/[^a-z0-9 -]/gi, "").slice(0, 80) || "Untitled"}.md`,
                    "text/markdown",
                  )
                }
              >
                <ArrowDownToLine size={15} /> Export document
              </button>
              <button
                type="button"
                onClick={() =>
                  download(
                    JSON.stringify(workspace, null, 2),
                    "whisk-backup.json",
                    "application/json",
                  )
                }
              >
                <ArrowDownToLine size={15} /> Back up workspace
              </button>
              <button type="button" onClick={() => importRef.current?.click()}>
                <ArrowUpFromLine size={15} /> Import workspace…
              </button>
            </div>
            <p className="whisk-panel-hint">
              Drafts are saved in this browser. A backup includes every project, draft, context,
              design setting, highlight, and todo. Import replaces this workspace; export a backup
              first.
            </p>
            <input
              ref={importRef}
              type="file"
              accept=".json,application/json"
              hidden
              onChange={async (event) => {
                const file = event.target.files?.[0];
                if (!file) return;
                if (file.size > 10_000_000) {
                  setImportError(
                    "This backup is too large to import. Your workspace has not changed.",
                  );
                  event.target.value = "";
                  return;
                }
                try {
                  store.importBackup(await file.text());
                  setImportError(null);
                  setSettingsOpen(false);
                } catch {
                  setImportError(
                    "That file is not a valid Whisk backup. Your workspace has not changed.",
                  );
                }
                event.target.value = "";
              }}
            />
            {importError && (
              <p className="whisk-error" role="alert">
                {importError}
              </p>
            )}
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>

      {projectDialogOpen && (
        <WritingProjectDialog
          folders={folders}
          project={workspace.projects.find((project) => project.id === projectToAttach) ?? null}
          keepSelection={projectToAttach === null || projectToAttach === standaloneProject?.id}
          onOpened={(projectId) => {
            if (documentToFile)
              store.updateDocument(documentToFile, (item) => ({
                ...item,
                contextProjectId: projectId,
              }));
          }}
          onClose={() => {
            setProjectDialogOpen(false);
            setProjectToAttach(null);
            setDocumentToFile(null);
          }}
        />
      )}
      {startOpen && (
        <WritingStartDialog
          workspace={workspace}
          onJustWrite={justWrite}
          onPurpose={() => writeWithPurpose()}
          onOpen={resumeDocument}
          onShowChange={(show) =>
            store.update((state) => ({
              ...state,
              preferences: { ...state.preferences, showStart: show },
            }))
          }
        />
      )}
      {purposeFor && purposeDocument && (
        <WritingPurposeFlow
          key={purposeDocument.id}
          document={purposeDocument}
          workspace={workspace}
          formats={kit.formats}
          store={store}
          assistant={assistant}
          profile={profile}
          titlebarHeight={nativeTitlebarHeight}
          onBack={() => {
            const fromStart = purposeFor.fromStart;
            setPurposeFor(null);
            if (fromStart) setStartOpen(true);
          }}
          onSkip={() => finishPurpose(false)}
          onStart={() => finishPurpose(true)}
        />
      )}
      {revisionsOpen && (
        <WritingRevisionHistory
          key={document.id}
          document={document}
          onMark={(name) =>
            store.updateDocument(document.id, (item) => markWritingRevision(item, name))
          }
          onRestore={(id) => {
            store.updateDocument(document.id, (item) => restoreWritingRevision(item, id));
            setSelection(null);
            setRevisionsOpen(false);
          }}
          onClose={() => setRevisionsOpen(false)}
        />
      )}
    </div>
  );
}
