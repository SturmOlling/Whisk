import { useEffect, useState } from "react";
import {
  AuthFilesystemReadScope,
  AuthFilesystemWriteScope,
  type EnvironmentId,
} from "@t3tools/contracts";
import { runAtomCommand, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { publishKitEnvironment } from "../state/publishKit";
import { useEnvironmentScope } from "../state/session";
import { useEnvironments, usePrimaryEnvironmentId } from "../state/environments";
import {
  PublishKitChangedError,
  createPublishKitStore,
  type PublishKitApi,
  type PublishKitStore,
} from "./writing.kit";

function failureOf(result: { _tag: string }) {
  const cause = squashAtomCommandFailure(result as never);
  if (
    typeof cause === "object" &&
    cause !== null &&
    "failure" in cause &&
    cause.failure === "changed"
  )
    return new PublishKitChangedError({ message: "The kit changed outside Whisk." });
  return cause instanceof Error ? cause : new Error("The kit could not be reached.");
}

function kitApi(environmentId: EnvironmentId, canWrite: boolean): PublishKitApi {
  return {
    async read() {
      const result = await runAtomCommand(
        appAtomRegistry,
        publishKitEnvironment.read,
        { environmentId, input: {} },
        { label: "Open Publish kit", reportFailure: false },
      );
      if (result._tag === "Failure") throw failureOf(result);
      return result.value;
    },
    async write(contents, expectedContents, keepInvalid) {
      if (!canWrite) throw new Error("This connection cannot save the kit.");
      const result = await runAtomCommand(
        appAtomRegistry,
        publishKitEnvironment.write,
        {
          environmentId,
          input: { contents, expectedContents, ...(keepInvalid ? { keepInvalid } : {}) },
        },
        { label: "Save Publish kit", reportFailure: false },
      );
      if (result._tag === "Failure") throw failureOf(result);
      return result.value;
    },
  };
}

/** The app's one Publish kit, kept in the primary environment's home when it can be reached. */
export function useWritingKit(): PublishKitStore {
  const [kit] = useState(() =>
    createPublishKitStore({
      getItem: (key) => window.localStorage.getItem(key),
      setItem: (key, value) => window.localStorage.setItem(key, value),
    }),
  );
  const { isReady } = useEnvironments();
  const primaryId = usePrimaryEnvironmentId();
  const canRead = useEnvironmentScope(primaryId, AuthFilesystemReadScope);
  const canWrite = useEnvironmentScope(primaryId, AuthFilesystemWriteScope);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- connects the kit to the server's kit file while an environment can read it
  useEffect(() => {
    if (!isReady || !primaryId || !canRead) return;
    return kit.start(kitApi(primaryId, canWrite));
  }, [kit, isReady, primaryId, canRead, canWrite]);
  return kit;
}
