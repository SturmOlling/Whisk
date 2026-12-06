/* oxlint-disable shadcn/no-unknown-classes -- Publish uses the feature stylesheet. */
import { useEffect, useRef, useState, type ReactNode, type Ref } from "react";
import { ClipboardPaste, Download, GripVertical, Search, Trash2, Upload, X } from "lucide-react";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../components/ui/tooltip";
import { randomUUID } from "../lib/utils";
import {
  LINKEDIN_MAX_EPISODE,
  LINKEDIN_SLOT_LIMIT,
  type LinkedInPostSettings,
  type LinkedInSlot,
  type LinkedInSlotKind,
} from "./writing.linkedin";
import {
  SLOT_KIND_LABELS,
  TEMPLATE_VARIABLES,
  moveSlot,
  newSlot,
  normalizeSlots,
  progressBar,
  templateParts,
  type LinkedInFace,
  type LinkedInFormat,
  type LinkedInKit,
  type LinkedInSeries,
} from "./writing.publish";
import { SIGN_FILTERS, SIGN_GROUPS, type SignFilter } from "./writing.signs";
import type { PublishKitStatus } from "./writing.kit";
import type { LinkedInImage } from "./WritingPublish";

const pad = (episode: number) => String(episode).padStart(2, "0");

function Template({ template }: { template: string }) {
  return (
    <code>
      {templateParts(template).map((part, index) =>
        part.variable ? (
          // Parts have no identity beyond their position.
          // oxlint-disable-next-line react/no-array-index-key
          <span key={index} className="whisk-fmt-var">
            {part.text}
          </span>
        ) : (
          part.text
        ),
      )}
    </code>
  );
}

function slotMeta(slot: LinkedInSlot) {
  const max = slot.maxCharsPerLine ? ` · max ${slot.maxCharsPerLine} chars` : "";
  switch (slot.kind) {
    case "first-line":
      return `template · above fold${max}`;
    case "hook":
      return `your text · above fold${max}`;
    case "body":
      return "the draft";
    case "image":
      return "GIF, PNG or MP4 · 4:5";
    case "first-comment":
      return `template · pinned${max}`;
    default:
      return `${slot.position === "before" ? "above" : "below"} the body${max}`;
  }
}

/** Slot kinds a format has at most one of. */
const UNIQUE_KINDS: readonly LinkedInSlotKind[] = [
  "first-line",
  "hook",
  "body",
  "image",
  "first-comment",
];

function SlotEditor({
  slot,
  onChange,
  onRemove,
  onDone,
}: {
  slot: LinkedInSlot;
  onChange: (slot: LinkedInSlot) => void;
  onRemove: () => void;
  onDone: () => void;
}) {
  return (
    <div className="whisk-fmt-slot-edit" aria-label={`Edit ${slot.label || "slot"}`} role="group">
      <label className="whisk-field">
        <span>Label</span>
        <input
          value={slot.label}
          maxLength={200}
          onChange={(event) => onChange({ ...slot, label: event.target.value })}
        />
      </label>
      {slot.kind !== "body" && (
        <label className="whisk-field">
          <span>{slot.kind === "hook" ? "Placeholder" : "Template"}</span>
          <textarea
            className="whisk-fmt-template"
            value={slot.template}
            maxLength={2_000}
            rows={Math.min(8, slot.template.split("\n").length + 1)}
            spellCheck={false}
            onChange={(event) => onChange({ ...slot, template: event.target.value })}
          />
        </label>
      )}
      {slot.kind !== "body" && slot.kind !== "image" && (
        <label className="whisk-field">
          <span>Max characters per line</span>
          <input
            type="number"
            min={0}
            max={2_000}
            value={slot.maxCharsPerLine ?? ""}
            placeholder="No limit"
            onChange={(event) => {
              const value = Number.parseInt(event.target.value, 10);
              const { maxCharsPerLine: _previous, ...rest } = slot;
              onChange(value > 0 ? { ...rest, maxCharsPerLine: Math.min(value, 2_000) } : rest);
            }}
          />
        </label>
      )}
      {slot.kind !== "body" && slot.kind !== "hook" && (
        <p className="whisk-panel-hint">
          Variables: {TEMPLATE_VARIABLES.map(([name]) => name).join(" ")}
        </p>
      )}
      <div className="whisk-fmt-row">
        <button type="button" className="whisk-fmt-button" data-small onClick={onDone}>
          Done
        </button>
        {slot.kind !== "body" && (
          <button type="button" className="whisk-fmt-button" data-small onClick={onRemove}>
            Remove slot
          </button>
        )}
      </div>
    </div>
  );
}

function SlotList({
  slots,
  onChange,
}: {
  slots: readonly LinkedInSlot[];
  onChange: (slots: LinkedInSlot[]) => void;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const [dragging, setDragging] = useState<number | null>(null);
  const [adding, setAdding] = useState(false);
  const [moved, setMoved] = useState("");
  const gripRefs = useRef(new Map<string, HTMLButtonElement>());
  const move = (from: number, to: number) => {
    const slot = slots[from];
    if (!slot || to < 0 || to >= slots.length) return;
    onChange(moveSlot(slots, from, to));
    setMoved(
      `${slot.label || SLOT_KIND_LABELS[slot.kind]} moved to place ${to + 1} of ${slots.length}`,
    );
    // Keep the keyboard on the slot that moved.
    requestAnimationFrame(() => gripRefs.current.get(slot.id)?.focus());
  };
  const missing = UNIQUE_KINDS.filter((kind) => !slots.some((slot) => slot.kind === kind));
  return (
    <>
      <ul className="whisk-fmt-slots" aria-label="Slots in order">
        {slots.map((slot, index) => (
          <li
            key={slot.id}
            data-dragging={dragging === index || undefined}
            onDragOver={(event) => {
              if (dragging === null) return;
              event.preventDefault();
              event.dataTransfer.dropEffect = "move";
            }}
            onDrop={(event) => {
              event.preventDefault();
              if (dragging !== null) move(dragging, index);
              setDragging(null);
            }}
          >
            <Tooltip>
              <TooltipTrigger
                render={
                  <button
                    type="button"
                    className="whisk-fmt-grip"
                    draggable
                    ref={(node) => {
                      if (node) gripRefs.current.set(slot.id, node);
                      else gripRefs.current.delete(slot.id);
                    }}
                    aria-label={`Move ${slot.label || SLOT_KIND_LABELS[slot.kind]}`}
                    aria-keyshortcuts="ArrowUp ArrowDown"
                    onDragStart={(event) => {
                      event.dataTransfer.effectAllowed = "move";
                      event.dataTransfer.setData("text/plain", slot.id);
                      setDragging(index);
                    }}
                    onDragEnd={() => setDragging(null)}
                    onKeyDown={(event) => {
                      if (event.key === "ArrowUp" || event.key === "ArrowDown") {
                        event.preventDefault();
                        move(index, index + (event.key === "ArrowUp" ? -1 : 1));
                      }
                    }}
                  >
                    <GripVertical size={14} aria-hidden="true" />
                  </button>
                }
              />
              <TooltipPopup>Drag, or use the arrow keys, to move</TooltipPopup>
            </Tooltip>
            <button
              type="button"
              className="whisk-fmt-slot-name"
              aria-expanded={editing === slot.id}
              onClick={() => setEditing(editing === slot.id ? null : slot.id)}
            >
              {slot.label || SLOT_KIND_LABELS[slot.kind]}
            </button>
            <span className="whisk-fmt-meta">{slotMeta(slot)}</span>
            {slot.kind !== "body" && slot.template && <Template template={slot.template} />}
            {editing === slot.id && (
              <SlotEditor
                slot={slot}
                onChange={(next) =>
                  onChange(slots.map((item) => (item.id === slot.id ? next : item)))
                }
                onRemove={() => {
                  setEditing(null);
                  onChange(normalizeSlots(slots.filter((item) => item.id !== slot.id)));
                }}
                onDone={() => setEditing(null)}
              />
            )}
          </li>
        ))}
      </ul>
      <span className="whisk-sr-only" role="status">
        {moved}
      </span>
      <div className="whisk-fmt-row">
        <button
          type="button"
          className="whisk-fmt-button"
          data-small
          aria-expanded={adding}
          disabled={slots.length >= LINKEDIN_SLOT_LIMIT}
          onClick={() => setAdding(!adding)}
        >
          + Slot
        </button>
        {adding &&
          (["text", ...missing] as LinkedInSlotKind[]).map((kind) => (
            <button
              key={kind}
              type="button"
              className="whisk-fmt-button"
              data-small
              onClick={() => {
                const slot = newSlot(kind);
                // New slots go below the body, except a first line or hook, which open the post.
                const top = kind === "first-line" || kind === "hook";
                const next = top ? [slot, ...slots] : [...slots, slot];
                onChange(normalizeSlots(next));
                setAdding(false);
                setEditing(slot.id);
              }}
            >
              {SLOT_KIND_LABELS[kind]}
            </button>
          ))}
      </div>
    </>
  );
}

function Faces({
  faces,
  current,
  enabled,
  onFace,
  onAdd,
}: {
  faces: readonly LinkedInFace[];
  current: string | undefined;
  enabled: boolean;
  onFace: (glyph: string | undefined) => void;
  onAdd: (face: LinkedInFace) => void;
}) {
  const [adding, setAdding] = useState<LinkedInFace | null>(null);
  return (
    <>
      <div className="whisk-fmt-faces" role="group" aria-label="Today's mood">
        {faces.map((face) => (
          <button
            key={face.glyph}
            type="button"
            aria-pressed={current === face.glyph}
            disabled={!enabled}
            onClick={() => onFace(current === face.glyph ? undefined : face.glyph)}
          >
            <b>{face.glyph}</b>
            <span>{face.mood}</span>
          </button>
        ))}
        <button
          type="button"
          aria-label="Add a face"
          aria-expanded={adding !== null}
          onClick={() => setAdding(adding ? null : { glyph: "", mood: "" })}
        >
          <b aria-hidden="true">+</b>
          <span>add</span>
        </button>
      </div>
      {adding && (
        <form
          className="whisk-fmt-row whisk-fmt-add-face"
          onSubmit={(event) => {
            event.preventDefault();
            if (!adding.glyph.trim()) return;
            onAdd({ glyph: adding.glyph.trim(), mood: adding.mood.trim() });
            setAdding(null);
          }}
        >
          <input
            aria-label="Face"
            placeholder="(ᵔᴥᵔ)"
            maxLength={40}
            value={adding.glyph}
            onChange={(event) => setAdding({ ...adding, glyph: event.target.value })}
          />
          <input
            aria-label="Mood"
            placeholder="mood"
            maxLength={40}
            value={adding.mood}
            onChange={(event) => setAdding({ ...adding, mood: event.target.value })}
          />
          <button type="submit" className="whisk-fmt-button" data-small>
            Add face
          </button>
        </form>
      )}
    </>
  );
}

function SeriesEditor({
  series,
  onChange,
}: {
  series: LinkedInSeries;
  onChange: (patch: Partial<Pick<LinkedInSeries, "name" | "total">>) => void;
}) {
  return (
    <div className="whisk-fmt-series-edit" role="group" aria-label="Edit series">
      <label className="whisk-field">
        <span>Series name</span>
        <input
          value={series.name}
          maxLength={200}
          onChange={(event) => onChange({ name: event.target.value })}
        />
      </label>
      <label className="whisk-field">
        <span>Posts in the series</span>
        <input
          type="number"
          min={1}
          max={LINKEDIN_MAX_EPISODE}
          value={series.total}
          onChange={(event) => {
            const total = Number.parseInt(event.target.value, 10);
            if (total >= 1) onChange({ total: Math.min(total, LINKEDIN_MAX_EPISODE) });
          }}
        />
      </label>
    </div>
  );
}

export function PublishFormats({
  kit,
  post,
  series,
  allSeries,
  onApply,
  onNext,
  onFace,
  onAddFace,
  onSeries,
  onFormat,
  onNewFormat,
  onSaveAsFormat,
}: {
  kit: LinkedInKit;
  post: LinkedInPostSettings;
  /** The post's own series, when it has one. */
  series: LinkedInSeries | undefined;
  /** Series stored with this post's project. */
  allSeries: readonly LinkedInSeries[];
  onApply: (format: LinkedInFormat) => void;
  onNext: () => void;
  onFace: (glyph: string | undefined) => void;
  onAddFace: (face: LinkedInFace) => void;
  onSeries: (patch: Partial<Pick<LinkedInSeries, "name" | "total">>) => void;
  /** Changes or (with null) deletes a format in the kit. */
  onFormat: (id: string, format: LinkedInFormat | null) => void;
  onNewFormat: () => string;
  onSaveAsFormat: (name: string, kind: LinkedInFormat["kind"]) => string;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<string | null>(post.formatId ?? null);
  const [editingSeries, setEditingSeries] = useState(false);
  const [editingFormat, setEditingFormat] = useState<string | null>(null);
  const [saving, setSaving] = useState<{ name: string; kind: LinkedInFormat["kind"] } | null>(null);
  const search = query.trim().toLowerCase();
  const shown = kit.formats.filter((format) => format.name.toLowerCase().includes(search));
  const seriesFor = (format: LinkedInFormat) =>
    post.formatId === format.id && series
      ? series
      : allSeries.findLast((item) => item.formatId === format.id);
  const meta = (format: LinkedInFormat): ReactNode => {
    if (format.kind === "series") {
      const found = seriesFor(format);
      if (!found) return "series · not started";
      const at =
        post.formatId === format.id && post.episode !== undefined ? post.episode : found.current;
      return (
        <>
          post {at} of {found.total} ·{" "}
          <span className="whisk-fmt-prog">{progressBar(at, found.total)}</span>
        </>
      );
    }
    return format.uses ? `used ${format.uses}×` : "never used";
  };
  const card = (format: LinkedInFormat) => {
    const applied = post.formatId === format.id;
    const expanded = open === format.id;
    const usesFace = format.slots.some((slot) => slot.template.includes("{face}"));
    return (
      <div
        key={format.id}
        className="whisk-fmt"
        data-open={expanded || undefined}
        data-applied={applied || undefined}
      >
        <button
          type="button"
          className="whisk-fmt-title"
          aria-expanded={expanded}
          onClick={() => {
            setOpen(expanded ? null : format.id);
            setEditingSeries(false);
          }}
        >
          <b>{format.name || "Untitled format"}</b>
          <span className="whisk-fmt-meta">{meta(format)}</span>
        </button>
        {expanded && (
          <div className="whisk-fmt-body">
            <div className="whisk-fmt-row">
              {applied && format.kind === "series" ? (
                <>
                  <button
                    type="button"
                    className="whisk-fmt-button"
                    data-primary
                    disabled={(post.episode ?? 0) >= LINKEDIN_MAX_EPISODE}
                    onClick={onNext}
                  >
                    + Next post ({pad((post.episode ?? 0) + 1)})
                  </button>
                  <button
                    type="button"
                    className="whisk-fmt-button"
                    aria-expanded={editingSeries}
                    disabled={!series}
                    onClick={() => setEditingSeries(!editingSeries)}
                  >
                    Edit series
                  </button>
                </>
              ) : applied ? (
                <span className="whisk-fmt-meta">Applied to this post</span>
              ) : (
                <button
                  type="button"
                  className="whisk-fmt-button"
                  data-primary
                  onClick={() => onApply(format)}
                >
                  Apply to this post
                </button>
              )}
              <button
                type="button"
                className="whisk-fmt-button"
                aria-expanded={editingFormat === format.id}
                onClick={() => setEditingFormat(editingFormat === format.id ? null : format.id)}
              >
                Edit format
              </button>
            </div>
            {applied && series && editingSeries && (
              <SeriesEditor series={series} onChange={onSeries} />
            )}
            {editingFormat === format.id && (
              <div className="whisk-fmt-series-edit" role="group" aria-label="Edit format">
                <label className="whisk-field">
                  <span>Format name</span>
                  <input
                    value={format.name}
                    maxLength={200}
                    onChange={(event) =>
                      onFormat(format.id, { ...format, name: event.target.value })
                    }
                  />
                </label>
                <label className="whisk-field">
                  <span>Kind</span>
                  <select
                    value={format.kind}
                    onChange={(event) =>
                      onFormat(format.id, {
                        ...format,
                        kind: event.target.value === "series" ? "series" : "single",
                      })
                    }
                  >
                    <option value="series">Series: numbered posts</option>
                    <option value="single">Single posts</option>
                  </select>
                </label>
                <button
                  type="button"
                  className="whisk-fmt-button"
                  data-small
                  onClick={() => {
                    setEditingFormat(null);
                    onFormat(format.id, null);
                  }}
                >
                  <Trash2 size={13} aria-hidden="true" /> Delete format
                </button>
              </div>
            )}
            {usesFace && (
              <>
                <h4>Today's mood</h4>
                <Faces
                  faces={kit.faces}
                  current={applied ? post.face : undefined}
                  enabled={applied}
                  onFace={onFace}
                  onAdd={onAddFace}
                />
              </>
            )}
            <h4>Slots in order</h4>
            <SlotList
              slots={format.slots}
              onChange={(slots) => onFormat(format.id, { ...format, slots })}
            />
          </div>
        )}
      </div>
    );
  };
  const groups = [
    ["Series", shown.filter((format) => format.kind === "series")],
    ["Single posts", shown.filter((format) => format.kind === "single")],
  ] as const;
  return (
    <div className="whisk-fmts">
      <label className="whisk-publish-search">
        <Search size={14} aria-hidden="true" />
        <input
          type="search"
          aria-label="Search formats"
          placeholder="Search formats"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </label>
      {groups.map(([title, formats]) =>
        formats.length ? (
          <section key={title} aria-label={title}>
            <div className="whisk-fmt-group">{title}</div>
            <div className="whisk-fmt-list">{formats.map(card)}</div>
          </section>
        ) : null,
      )}
      {!shown.length && (
        <p className="whisk-panel-hint">
          {kit.formats.length ? "No format matches." : "No formats yet."}
        </p>
      )}
      <div className="whisk-fmt-row whisk-fmt-end">
        <button
          type="button"
          className="whisk-fmt-button"
          onClick={() => {
            const id = onNewFormat();
            setQuery("");
            setOpen(id);
            setEditingFormat(id);
          }}
        >
          + New format
        </button>
        <button
          type="button"
          className="whisk-fmt-button"
          aria-expanded={saving !== null}
          onClick={() => setSaving(saving ? null : { name: "", kind: "single" })}
        >
          Save this post as a format
        </button>
      </div>
      {saving && (
        <form
          className="whisk-fmt-series-edit"
          aria-label="Save this post as a format"
          onSubmit={(event) => {
            event.preventDefault();
            const id = onSaveAsFormat(saving.name, saving.kind);
            setSaving(null);
            setQuery("");
            setOpen(id);
          }}
        >
          <label className="whisk-field">
            <span>Format name</span>
            <input
              value={saving.name}
              maxLength={200}
              placeholder="My format"
              onChange={(event) => setSaving({ ...saving, name: event.target.value })}
            />
          </label>
          <label className="whisk-field">
            <span>Kind</span>
            <select
              value={saving.kind}
              onChange={(event) =>
                setSaving({
                  ...saving,
                  kind: event.target.value === "series" ? "series" : "single",
                })
              }
            >
              <option value="single">Single posts</option>
              <option value="series">Series: numbered posts</option>
            </select>
          </label>
          <button type="submit" className="whisk-fmt-button" data-primary>
            Save format
          </button>
        </form>
      )}
    </div>
  );
}

export function PublishSigns({
  mine,
  letters,
  onInsert,
  onRemoveMine,
}: {
  mine: LinkedInKit["signs"];
  /** The letter styles, applied to the selected text. */
  letters: ReactNode;
  onInsert: (text: string) => void;
  onRemoveMine: (id: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<SignFilter>("all");
  const search = query.trim().toLowerCase();
  const matches = (...texts: string[]) =>
    !search || texts.some((text) => text.toLowerCase().includes(search));
  const shownMine =
    filter === "all" || filter === "mine"
      ? mine.filter((sign) => matches(sign.label, sign.text, "mine"))
      : [];
  const groups = SIGN_GROUPS.filter((group) => filter === "all" || filter === group.id)
    .map((group) => ({
      ...group,
      signs: group.signs.filter((sign) => matches(group.title, sign.name, sign.text)),
    }))
    .filter((group) => group.signs.length);
  const showLetters =
    (filter === "all" || filter === "letters") && matches("letters styles bold italic");
  return (
    <div className="whisk-signs">
      <label className="whisk-publish-search">
        <Search size={14} aria-hidden="true" />
        <input
          type="search"
          aria-label="Search signs"
          placeholder="Search signs: bar, frame, face, arrow…"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </label>
      <div className="whisk-chips" role="group" aria-label="Sign groups">
        {SIGN_FILTERS.map(([id, label]) => (
          <button key={id} type="button" aria-pressed={filter === id} onClick={() => setFilter(id)}>
            {label}
          </button>
        ))}
      </div>
      {(filter === "all" || filter === "mine") && (
        <section aria-label="Mine">
          <h4>Mine</h4>
          {shownMine.length ? (
            <div className="whisk-signs-mine">
              {shownMine.map((sign) => (
                <div key={sign.id}>
                  <button
                    type="button"
                    aria-label={`Insert ${sign.label || sign.text}`}
                    onClick={() => onInsert(sign.text)}
                  >
                    {sign.label && <small>{sign.label}</small>}
                    {sign.text}
                  </button>
                  <button
                    type="button"
                    className="whisk-signs-remove"
                    aria-label={`Remove ${sign.label || sign.text} from Mine`}
                    onClick={() => onRemoveMine(sign.id)}
                  >
                    <X size={12} aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <p className="whisk-panel-hint">
              {mine.length
                ? "None of yours match."
                : "Select text in the post and choose “Save to Mine” to keep it here."}
            </p>
          )}
        </section>
      )}
      {groups.map((group) => (
        <section key={group.id} aria-label={group.title}>
          <h4>{group.title}</h4>
          <div className="whisk-signs-grid">
            {group.signs.map((sign) => (
              <Tooltip key={sign.text}>
                <TooltipTrigger
                  type="button"
                  aria-label={sign.mono ? `${sign.name}, needs a monospace font` : sign.name}
                  data-mono={sign.mono || undefined}
                  data-wide={sign.wide || undefined}
                  onClick={() => onInsert(sign.text)}
                >
                  {sign.text}
                </TooltipTrigger>
                <TooltipPopup>{sign.name}</TooltipPopup>
              </Tooltip>
            ))}
          </div>
        </section>
      ))}
      {showLetters && (
        <section aria-label="Letters">
          <h4>Letters</h4>
          {letters}
        </section>
      )}
      {groups.some((group) => group.signs.some((sign) => sign.mono)) && (
        <p className="whisk-signs-legend">
          <i aria-hidden="true" />
          Needs a monospace font. LinkedIn's text can't line these up, so they're for images.
        </p>
      )}
      {!groups.length && !shownMine.length && !showLetters && (
        <p className="whisk-panel-hint">No sign matches.</p>
      )}
    </div>
  );
}

const IMAGE_TYPES: Readonly<Record<string, string>> = {
  "image/png": "png",
  "image/gif": "gif",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "video/mp4": "mp4",
};
const IMAGE_MAX_BYTES = 15 * 1024 * 1024;

function base64Of(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("load", () => {
      const result = String(reader.result);
      resolve(result.slice(result.indexOf(",") + 1));
    });
    reader.addEventListener("error", () => reject(new Error("The file could not be read.")));
    reader.readAsDataURL(file);
  });
}

/** Reads an image file for upload: its type, extension and contents. */
export async function readImageFile(file: File) {
  const extension = IMAGE_TYPES[file.type];
  if (!extension) throw new Error("Use a GIF, PNG, JPEG, WebP or MP4 file.");
  if (file.size > IMAGE_MAX_BYTES) throw new Error("Images and clips can be at most 15 MB.");
  return { extension, base64: await base64Of(file) };
}

function Thumb({
  label,
  image,
  current,
}: {
  label: string;
  image: LinkedInImage | null;
  current: boolean;
}) {
  return (
    <figure className="whisk-images-thumb" data-current={current || undefined} aria-label={label}>
      {image?.mimeType.startsWith("video/") ? (
        <video src={image.url} muted playsInline />
      ) : image ? (
        <img src={image.url} alt="" />
      ) : null}
      <figcaption>{label}</figcaption>
    </figure>
  );
}

export function PublishImages({
  series,
  episode,
  folder,
  imageCache,
  onUpload,
  onRemove,
}: {
  series: LinkedInSeries | undefined;
  episode: number | undefined;
  /** Whether the post's project is saved to a folder, which images need. */
  folder: boolean;
  imageCache: ImageCache | null;
  onUpload: (file: File) => Promise<void>;
  onRemove: () => void;
}) {
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  if (!series || episode === undefined)
    return (
      <div className="whisk-images">
        <h4>Series images</h4>
        <p className="whisk-panel-hint">
          Images belong to a series, one per post. Apply a series format in Formats first.
        </p>
      </div>
    );
  if (!folder)
    return (
      <div className="whisk-images">
        <h4>Series images · {series.name}</h4>
        <p className="whisk-images-notice" role="note">
          Save the project to a folder to add images. Images are kept as files beside the posts.
        </p>
      </div>
    );
  const upload = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      await onUpload(file);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The image could not be saved.");
    }
    setBusy(false);
  };
  const last = Math.max(series.total, episode, ...Object.keys(series.images).map(Number));
  const episodes = Array.from(
    { length: Math.min(last, LINKEDIN_MAX_EPISODE) },
    (_, index) => index + 1,
  );
  return (
    <div className="whisk-images">
      <h4>Series images · {series.name}</h4>
      <button
        type="button"
        className="whisk-images-drop"
        data-over={over || undefined}
        disabled={busy}
        onClick={() => inputRef.current?.click()}
        onDragOver={(event) => {
          event.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(event) => {
          event.preventDefault();
          setOver(false);
          void upload(event.dataTransfer.files[0]);
        }}
      >
        <Upload size={16} aria-hidden="true" />
        {busy ? "Saving…" : `Drop a GIF, PNG or MP4 for post ${pad(episode)}`}
        <small>4:5 · 1080×1350 fills the phone feed</small>
      </button>
      <input
        ref={inputRef}
        type="file"
        hidden
        aria-label="Choose an image"
        accept="image/gif,image/png,image/jpeg,image/webp,video/mp4"
        onChange={(event) => {
          void upload(event.target.files?.[0]);
          event.target.value = "";
        }}
      />
      {error && (
        <p className="whisk-images-error" role="alert">
          {error}
        </p>
      )}
      <div className="whisk-images-thumbs">
        {episodes.map((item) => (
          <EpisodeThumb
            key={item}
            episode={item}
            path={series.images[String(item)]}
            current={item === episode}
            imageCache={imageCache}
          />
        ))}
      </div>
      {series.images[String(episode)] && (
        <div className="whisk-fmt-row whisk-fmt-end">
          <button type="button" className="whisk-fmt-button" data-small onClick={onRemove}>
            Take the image off post {pad(episode)}
          </button>
        </div>
      )}
      <h4>Frame template</h4>
      <p className="whisk-panel-hint">
        Logo, counter, today's number. The first frame has to work as a still.
      </p>
    </div>
  );
}

function EpisodeThumb({
  episode,
  path,
  current,
  imageCache,
}: {
  episode: number;
  path: string | undefined;
  current: boolean;
  imageCache: ImageCache | null;
}) {
  const image = useCachedImage(imageCache, path);
  return (
    <Thumb
      label={`${path ? "" : current ? "+ " : ""}post ${pad(episode)}`}
      image={image}
      current={current}
    />
  );
}

/** A square avatar small enough to keep in the kit. */
async function avatarDataUrl(file: Blob): Promise<string> {
  if (!file.type.startsWith("image/")) throw new Error("Choose an image for the avatar.");
  const bitmap = await createImageBitmap(file);
  const size = 96;
  const canvas = window.document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("The avatar could not be drawn.");
  const side = Math.min(bitmap.width, bitmap.height);
  context.drawImage(
    bitmap,
    (bitmap.width - side) / 2,
    (bitmap.height - side) / 2,
    side,
    side,
    0,
    0,
    size,
    size,
  );
  bitmap.close();
  return canvas.toDataURL("image/jpeg", 0.85);
}

/** The first picture among pasted or dropped files. */
const pictureIn = (data: DataTransfer | null) =>
  [...(data?.files ?? [])].find((file) => file.type.startsWith("image/")) ?? null;

/** The first picture on the clipboard, such as one copied from a LinkedIn profile. */
async function clipboardPicture(): Promise<Blob> {
  for (const item of await navigator.clipboard.read()) {
    const type = item.types.find((candidate) => candidate.startsWith("image/"));
    if (type) return item.getType(type);
  }
  throw new Error("There is no picture on the clipboard. Copy one first, then paste it here.");
}

export function PublishStyle({
  kit,
  status,
  nameRef,
  onKit,
  onImport,
  onExport,
  onRestore,
  onDismissNotice,
  onReload,
}: {
  kit: LinkedInKit;
  status: PublishKitStatus;
  /** The profile's name field, which the post preview's author line focuses. */
  nameRef?: Ref<HTMLInputElement>;
  onKit: (change: (kit: LinkedInKit) => LinkedInKit) => void;
  onImport: (raw: string) => void;
  onExport: () => void;
  onRestore: () => void;
  onDismissNotice: () => void;
  onReload: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const importRef = useRef<HTMLInputElement>(null);
  const avatarRef = useRef<HTMLInputElement>(null);
  const [pictureError, setPictureError] = useState<string | null>(null);
  const [dropping, setDropping] = useState(false);
  const setProfile = (values: Partial<LinkedInKit["profile"]>) =>
    onKit((current) => ({ ...current, profile: { ...current.profile, ...values } }));
  const takePicture = (picture: Blob | Promise<Blob>) => {
    setPictureError(null);
    Promise.resolve(picture)
      .then(avatarDataUrl)
      .then((avatar) => setProfile({ avatar }))
      .catch((cause: unknown) =>
        setPictureError(cause instanceof Error ? cause.message : "The picture could not be used."),
      );
  };
  return (
    <div className="whisk-style">
      {status.notice && (
        <div className="whisk-images-notice" role="alert">
          <p>{status.notice}</p>
          <div className="whisk-fmt-row">
            {status.recovered && (
              <button type="button" className="whisk-fmt-button" data-small onClick={onRestore}>
                Restore this browser's kit
              </button>
            )}
            <button type="button" className="whisk-fmt-button" data-small onClick={onDismissNotice}>
              Dismiss
            </button>
          </div>
        </div>
      )}
      <section aria-label="House style">
        <h4>House style · read by you and the editor</h4>
        <textarea
          className="whisk-style-house"
          aria-label="House style"
          placeholder={
            "FIRST LINE\nWhat every post opens with.\n\nABOVE THE FOLD\nWhat the first three lines must do.\n\nSIGNS\nWhich signs, where, and how wide.\n\nVOICE\nHow the posts sound."
          }
          maxLength={20_000}
          value={kit.houseStyle}
          onChange={(event) => onKit((current) => ({ ...current, houseStyle: event.target.value }))}
        />
      </section>
      <section
        aria-label="LinkedIn profile"
        onPaste={(event) => {
          const picture = pictureIn(event.clipboardData);
          if (!picture) return;
          event.preventDefault();
          takePicture(picture);
        }}
      >
        <h4>LinkedIn profile · shown in the preview</h4>
        <label className="whisk-field">
          <span>Name</span>
          <input
            ref={nameRef}
            placeholder="Your name"
            maxLength={2_000}
            value={kit.profile.name}
            onChange={(event) => setProfile({ name: event.target.value })}
          />
        </label>
        <label className="whisk-field">
          <span>Headline</span>
          <input
            placeholder="What you do, as on your profile"
            maxLength={2_000}
            value={kit.profile.headline}
            onChange={(event) => setProfile({ headline: event.target.value })}
          />
        </label>
        <div
          className="whisk-fmt-row whisk-style-avatar"
          data-dropping={dropping || undefined}
          onDragOver={(event) => {
            if (![...event.dataTransfer.items].some((item) => item.type.startsWith("image/")))
              return;
            event.preventDefault();
            setDropping(true);
          }}
          onDragLeave={() => setDropping(false)}
          onDrop={(event) => {
            setDropping(false);
            const picture = pictureIn(event.dataTransfer);
            if (!picture) return;
            event.preventDefault();
            takePicture(picture);
          }}
        >
          <span
            className="whisk-li-avatar"
            aria-hidden="true"
            style={
              kit.profile.avatar ? { backgroundImage: `url("${kit.profile.avatar}")` } : undefined
            }
          />
          <button
            type="button"
            className="whisk-fmt-button"
            data-small
            onClick={() => avatarRef.current?.click()}
          >
            {kit.profile.avatar ? "Change picture" : "Add a picture"}
          </button>
          <button
            type="button"
            className="whisk-fmt-button"
            data-small
            onClick={() => takePicture(clipboardPicture())}
          >
            <ClipboardPaste size={13} aria-hidden="true" /> Paste picture
          </button>
          {kit.profile.avatar && (
            <button
              type="button"
              className="whisk-fmt-button"
              data-small
              onClick={() =>
                onKit((current) => {
                  const { avatar: _avatar, ...profile } = current.profile;
                  return { ...current, profile };
                })
              }
            >
              Remove picture
            </button>
          )}
          <input
            ref={avatarRef}
            type="file"
            hidden
            aria-label="Choose a profile picture"
            accept="image/png,image/jpeg,image/webp,image/gif"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) takePicture(file);
            }}
          />
        </div>
        <p className="whisk-panel-hint">
          On LinkedIn, right-click your profile picture and choose Copy Image, then paste it here.
          You can also drop a picture on it or choose a file.
        </p>
        {pictureError && (
          <p className="whisk-images-error" role="alert">
            {pictureError}
          </p>
        )}
      </section>
      <section aria-label="Kit">
        <h4>Kit · formats, faces, signs, style and profile</h4>
        <p className="whisk-panel-hint" role="status">
          {status.location === "server"
            ? `${status.message}${status.path ? ` · ${status.path}` : ""}`
            : "Kept in this browser only. Open Whisk with its server to keep the kit in Whisk's home folder."}
        </p>
        <div className="whisk-fmt-row">
          <button type="button" className="whisk-fmt-button" data-small onClick={onExport}>
            <Download size={13} aria-hidden="true" /> Export kit
          </button>
          <button
            type="button"
            className="whisk-fmt-button"
            data-small
            onClick={() => importRef.current?.click()}
          >
            <Upload size={13} aria-hidden="true" /> Import kit
          </button>
          {status.location === "server" && status.phase === "error" && (
            <button type="button" className="whisk-fmt-button" data-small onClick={onReload}>
              Reload the kit
            </button>
          )}
        </div>
        <input
          ref={importRef}
          type="file"
          hidden
          aria-label="Choose a kit file"
          accept="application/json,.json"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (!file) return;
            setError(null);
            file
              .text()
              .then(onImport)
              .catch(() => setError("That file is not a Whisk kit."));
          }}
        />
        {error && (
          <p className="whisk-images-error" role="alert">
            {error}
          </p>
        )}
      </section>
    </div>
  );
}

/** A new format with just the body, ready to have slots added. */
export function blankFormat(): LinkedInFormat {
  return {
    id: randomUUID(),
    name: "New format",
    kind: "single",
    slots: [{ ...newSlot("body"), position: "before" }],
  };
}

/**
 * Loads project images for the preview as object URLs, once per file. Files are never replaced
 * (uploads get new names), so a path's contents stay the same for the session.
 */
function createImageCache(
  read: (path: string) => Promise<{ base64: string; mimeType: string } | null>,
) {
  const entries = new Map<string, LinkedInImage | null | Promise<void>>();
  const listeners = new Set<() => void>();
  const load = (path: string) => {
    if (entries.has(path)) return;
    entries.set(
      path,
      read(path)
        .then((file) => {
          if (!file) return entries.set(path, null);
          const bytes = Uint8Array.from(atob(file.base64), (char) => char.charCodeAt(0));
          const url = URL.createObjectURL(new Blob([bytes], { type: file.mimeType }));
          entries.set(path, { url, mimeType: file.mimeType });
        })
        .catch(() => entries.set(path, null))
        .then(() => {
          for (const listener of listeners) listener();
        }),
    );
  };
  return {
    get(path: string): LinkedInImage | null {
      const entry = entries.get(path);
      if (entry === undefined) load(path);
      return entry && !(entry instanceof Promise) ? entry : null;
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    /** Shows a just-uploaded file without reading it back. */
    put(path: string, image: LinkedInImage) {
      entries.set(path, image);
      for (const listener of listeners) listener();
    },
  };
}
export type ImageCache = ReturnType<typeof createImageCache>;

/** Keeps one image cache per project folder so loaded previews survive re-renders. */
export function useImageCache(
  key: string | null,
  read: ((path: string) => Promise<{ base64: string; mimeType: string } | null>) | undefined,
): ImageCache | null {
  const [state, setState] = useState<{ key: string | null; cache: ImageCache | null }>(() => ({
    key,
    cache: key && read ? createImageCache(read) : null,
  }));
  if (state.key !== key) {
    const cache = key && read ? createImageCache(read) : null;
    setState({ key, cache });
    return cache;
  }
  return state.cache;
}

export function useCachedImage(cache: ImageCache | null, path: string | undefined) {
  const [, setVersion] = useState(0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- re-renders when an image this card shows finishes loading
  useEffect(() => cache?.subscribe(() => setVersion((version) => version + 1)), [cache]);
  return cache && path ? cache.get(path) : null;
}
