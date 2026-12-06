// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeCrypto from "node:crypto";
import * as NodePath from "node:path";

import {
  PUBLISH_KIT_MAX_BYTES,
  PublishKitError,
  type PublishKitFailure,
  type PublishKitReadResult,
  type PublishKitWriteInput,
  type PublishKitWriteResult,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Semaphore from "effect/Semaphore";

const KIT_FOLDER = "publish";
const KIT_FILE = "linkedin-kit.json";
const CHANGED = "The kit changed since it was opened. Reload it before saving.";

type Outcome<A> =
  | { readonly ok: true; readonly value: A }
  | { readonly ok: false; readonly failure: PublishKitFailure; readonly message: string };

const refuse = (failure: PublishKitFailure, message: string) =>
  ({ ok: false, failure, message }) as const;

async function readKitFile(kitPath: string): Promise<string | null> {
  return NodeFSP.readFile(kitPath, {
    encoding: "utf8",
    // The kit is a fixed file: a link put in its place is not followed.
    flag:
      NodeFS.constants.O_RDONLY |
      (NodeFS.constants.O_NOFOLLOW ?? 0) |
      (NodeFS.constants.O_NONBLOCK ?? 0),
  }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
}

async function readKit(kitPath: string): Promise<Outcome<PublishKitReadResult>> {
  const contents = await readKitFile(kitPath);
  if (contents !== null && Buffer.byteLength(contents) > PUBLISH_KIT_MAX_BYTES)
    return refuse("too_large", `The kit at ${kitPath} is larger than 1 MB. It was left untouched.`);
  return { ok: true, value: { contents, path: kitPath } };
}

function isJson(text: string) {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

async function writeKit(
  folder: string,
  kitPath: string,
  input: PublishKitWriteInput,
  now: string,
): Promise<Outcome<PublishKitWriteResult>> {
  if (Buffer.byteLength(input.contents) > PUBLISH_KIT_MAX_BYTES)
    return refuse("too_large", "The kit is larger than 1 MB, so it was not saved.");
  if (!isJson(input.contents))
    return refuse("invalid_json", "The kit is not valid JSON, so it was not saved.");
  await NodeFSP.mkdir(folder, { recursive: true, mode: 0o700 });
  const current = await readKitFile(kitPath);
  if (current !== input.expectedContents) return refuse("changed", CHANGED);
  let invalidCopy: string | undefined;
  if (input.keepInvalid && current !== null) {
    invalidCopy = `linkedin-kit.invalid-${now.replace(/[:.]/g, "-")}.json`;
    // Exclusive create: an earlier copy is never overwritten.
    await NodeFSP.writeFile(NodePath.join(folder, invalidCopy), current, {
      flag: "wx",
      mode: 0o600,
    });
  }
  const temporaryPath = NodePath.join(folder, `.whisk-save-${NodeCrypto.randomUUID()}.tmp`);
  try {
    await NodeFSP.writeFile(temporaryPath, input.contents, { flag: "wx", mode: 0o600 });
    // Linking creates only when absent; renaming replaces in one step.
    if (current === null) await NodeFSP.link(temporaryPath, kitPath);
    else await NodeFSP.rename(temporaryPath, kitPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") return refuse("changed", CHANGED);
    throw error;
  } finally {
    await NodeFSP.unlink(temporaryPath).catch(() => {});
  }
  return { ok: true, value: invalidCopy ? { invalidCopy } : {} };
}

const run = <A>(operation: () => Promise<Outcome<A>>, message: string) =>
  Effect.tryPromise({
    try: operation,
    catch: (cause) =>
      new PublishKitError({
        failure: "operation_failed",
        message: cause instanceof Error ? `${message} ${cause.message}` : message,
      }),
  }).pipe(
    Effect.flatMap((outcome) =>
      outcome.ok
        ? Effect.succeed(outcome.value)
        : Effect.fail(new PublishKitError({ failure: outcome.failure, message: outcome.message })),
    ),
  );

const locks = new Map<string, Semaphore.Semaphore>();

/**
 * The Publish kit: one JSON file at a fixed path in Whisk's home. Callers never name a path.
 * Saves are guarded by the contents the caller last read and land atomically.
 */
export function makePublishKit(baseDir: string) {
  const folder = NodePath.join(baseDir, KIT_FOLDER);
  const kitPath = NodePath.join(folder, KIT_FILE);
  // One lock per kit file for the whole process, however many connections save.
  let lock = locks.get(kitPath);
  if (!lock) locks.set(kitPath, (lock = Semaphore.makeUnsafe(1)));
  const permit = lock;
  return {
    path: kitPath,
    read: (): Effect.Effect<PublishKitReadResult, PublishKitError> =>
      run(() => readKit(kitPath), "Could not read the Publish kit."),
    write: (input: PublishKitWriteInput): Effect.Effect<PublishKitWriteResult, PublishKitError> =>
      permit.withPermit(
        DateTime.now.pipe(
          Effect.flatMap((now) =>
            run(
              () => writeKit(folder, kitPath, input, DateTime.formatIso(now)),
              "Could not save the Publish kit.",
            ),
          ),
        ),
      ),
  };
}
