import * as Schema from "effect/Schema";
import {
  DEFAULT_LINKEDIN_KIT,
  decodeLinkedInKit,
  encodeLinkedInKit,
  type LinkedInKit,
} from "./writing.publish";

/**
 * The Publish kit is saved once for the whole app: on the server in Whisk's home when one is
 * reachable, otherwise only in this browser. Saves are debounced and guarded by the file's
 * contents as last read, and the browser keeps a recovery copy until a save lands.
 */
export interface PublishKitApi {
  read: () => Promise<{ contents: string | null; path: string }>;
  write: (
    contents: string,
    expectedContents: string | null,
    keepInvalid?: boolean,
  ) => Promise<{ invalidCopy?: string | undefined }>;
}

/** A save refused because the file changed since it was read. */
export class PublishKitChangedError extends Schema.TaggedError<PublishKitChangedError>()(
  "PublishKitChangedError",
  { message: Schema.String },
) {}
const isPublishKitChangedError = Schema.is(PublishKitChangedError);

export interface PublishKitStatus {
  readonly location: "server" | "browser";
  readonly phase: "loading" | "saving" | "saved" | "error";
  readonly message: string;
  readonly path: string | null;
  /** Something the author should know, such as a kit file that could not be read. */
  readonly notice: string | null;
  /** This browser's unsaved kit, kept when the file changed elsewhere. */
  readonly recovered: boolean;
}

export const PUBLISH_KIT_KEY = "whisk:publish-kit:v1";
const RECOVERED_KEY = "whisk:publish-kit:recovered:v1";
const SAVE_DELAY = 600;

const Local = Schema.Struct({
  kit: Schema.Unknown,
  // The server file this kit was based on, and whether it has changes the server lacks.
  base: Schema.NullOr(Schema.String),
  pending: Schema.Boolean,
});
const decodeLocal = Schema.decodeUnknownSync(Schema.fromJsonString(Local));

function readLocal(storage: Pick<Storage, "getItem">, key = PUBLISH_KIT_KEY) {
  try {
    const raw = storage.getItem(key);
    if (raw === null) return null;
    const local = decodeLocal(raw);
    return { ...local, kit: decodeLinkedInKit(JSON.stringify(local.kit)) };
  } catch {
    return null;
  }
}

export function createPublishKitStore(storage: Pick<Storage, "getItem" | "setItem">) {
  // Without a server the kit lives in this browser; `start` connects it to the server's file.
  let api: PublishKitApi | null = null;
  const local = readLocal(storage);
  let kit = local?.kit ?? DEFAULT_LINKEDIN_KIT;
  let base = local?.base ?? null;
  let pending = local?.pending ?? false;
  let status: PublishKitStatus = {
    location: "browser",
    phase: "saved",
    message: "Saved in this browser",
    path: null,
    notice: null,
    recovered: readLocal(storage, RECOVERED_KEY) !== null,
  };
  let snapshot = { kit, status };
  const listeners = new Set<() => void>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let saving: Promise<void> | null = null;
  let loaded = false;

  const emit = () => {
    snapshot = { kit, status };
    for (const listener of listeners) listener();
  };
  const setStatus = (next: Partial<PublishKitStatus>) => {
    status = { ...status, ...next };
    emit();
  };
  const keepLocal = () => {
    try {
      storage.setItem(PUBLISH_KIT_KEY, JSON.stringify({ kit, base, pending }));
    } catch {
      /* The kit stays in memory; the status reports whether the server has it. */
    }
  };

  const save = async (): Promise<void> => {
    if (!api || !loaded) return;
    for (;;) {
      if (!pending) return;
      const contents = encodeLinkedInKit(kit);
      setStatus({ phase: "saving", message: "Saving the kit…" });
      try {
        await api.write(contents, base);
      } catch (error) {
        setStatus({
          phase: "error",
          message: isPublishKitChangedError(error)
            ? "The kit file changed outside Whisk. Reload the kit; your changes are kept here."
            : `${error instanceof Error ? error.message : "Could not save the kit."} It is kept in this browser.`,
        });
        return;
      }
      base = contents;
      // Changes made while saving are saved next.
      pending = encodeLinkedInKit(kit) !== contents;
      keepLocal();
      if (!pending) {
        setStatus({ phase: "saved", message: "Saved" });
        return;
      }
    }
  };
  const flush = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    saving ??= save().finally(() => {
      saving = null;
    });
    return saving;
  };
  const schedule = () => {
    if (!api) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => void flush(), SAVE_DELAY);
  };

  const load = async () => {
    if (!api) return;
    loaded = false;
    setStatus({ phase: "loading", message: "Opening the kit…" });
    let file: { contents: string | null; path: string };
    try {
      file = await api.read();
    } catch (error) {
      loaded = true;
      setStatus({
        phase: "error",
        message: `${error instanceof Error ? error.message : "Could not open the kit."} Using this browser's copy.`,
      });
      return;
    }
    status = { ...status, path: file.path };
    if (file.contents === null) {
      // Nothing saved yet: this browser's kit, if it has one, becomes the file.
      loaded = true;
      if (local || pending) {
        base = null;
        pending = true;
        keepLocal();
        await flush();
      } else setStatus({ phase: "saved", message: "Not saved yet" });
      return;
    }
    let fromFile: LinkedInKit;
    try {
      fromFile = decodeLinkedInKit(file.contents);
    } catch {
      // Never overwrite an unreadable kit: the server keeps it beside the replacement.
      const replacement = kit;
      try {
        const result = await api.write(encodeLinkedInKit(replacement), file.contents, true);
        kit = replacement;
        base = encodeLinkedInKit(replacement);
        pending = false;
        keepLocal();
        loaded = true;
        setStatus({
          phase: "saved",
          message: "Saved",
          notice: `The kit file could not be read. It was kept as ${result.invalidCopy ?? "a copy"}, and ${local ? "this browser's copy of the kit" : "the default kit"} was loaded.`,
        });
      } catch (error) {
        loaded = true;
        setStatus({
          phase: "error",
          message: `${error instanceof Error ? error.message : "Could not replace the unreadable kit."}`,
          notice:
            "The kit file could not be read and was left untouched. Using this browser's copy until it is fixed.",
        });
      }
      return;
    }
    loaded = true;
    if (pending && base === file.contents) {
      // This browser has changes made on top of the file as it still is.
      await flush();
      return;
    }
    if (pending && encodeLinkedInKit(kit) !== file.contents) {
      // The file changed elsewhere: it wins, and this browser's version is kept to restore.
      try {
        storage.setItem(RECOVERED_KEY, JSON.stringify({ kit, base: null, pending: false }));
      } catch {
        /* Without storage the recovered kit cannot be kept; the file still wins. */
      }
      status = {
        ...status,
        recovered: true,
        notice:
          "The kit file changed while this browser had unsaved kit changes. The file was loaded; restore this browser's version from Style if you need it.",
      };
    }
    kit = fromFile;
    base = file.contents;
    pending = false;
    keepLocal();
    setStatus({ phase: "saved", message: "Saved" });
  };

  const update = (change: (kit: LinkedInKit) => LinkedInKit) => {
    const next = change(kit);
    if (next === kit) return;
    try {
      // Invalid edits never reach the file.
      kit = decodeLinkedInKit(JSON.stringify(next));
    } catch {
      setStatus({
        phase: "error",
        message: "That change does not fit the kit, so it was not made.",
      });
      return;
    }
    // Changes the server has not confirmed; a server connected later receives them.
    pending = true;
    keepLocal();
    if (api && loaded) setStatus({ phase: "saving", message: "Saving the kit…" });
    else emit();
    schedule();
  };

  return {
    getSnapshot: () => snapshot,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    update,
    /** Replaces the kit with an exported one. Throws when the file is not a kit. */
    importJson(raw: string) {
      const imported = decodeLinkedInKit(raw);
      update(() => imported);
    },
    exportJson: () => encodeLinkedInKit(kit),
    restoreRecovered() {
      const recovered = readLocal(storage, RECOVERED_KEY);
      if (!recovered) return;
      update(() => recovered.kit);
      try {
        storage.setItem(RECOVERED_KEY, "null");
      } catch {
        /* The restored kit is saved either way. */
      }
      setStatus({ recovered: false, notice: null });
    },
    dismissNotice: () => setStatus({ notice: null }),
    reload: () => load(),
    flush,
    start(server: PublishKitApi) {
      api = server;
      status = { ...status, location: "server" };
      void load();
      return () => {
        if (timer) clearTimeout(timer);
        timer = null;
        api = null;
        loaded = false;
        setStatus({ location: "browser", phase: "saved", message: "Saved in this browser" });
      };
    },
  };
}
export type PublishKitStore = ReturnType<typeof createPublishKitStore>;
