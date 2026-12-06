import { createEnvironmentRpcCommand } from "@t3tools/client-runtime/state/runtime";
import { WS_METHODS } from "@t3tools/contracts";

import { connectionAtomRuntime } from "../connection/runtime";

/** The Publish kit file in the server's home: read and guarded writes, nothing else. */
export const publishKitEnvironment = {
  read: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:publish:read-kit",
    tag: WS_METHODS.publishReadKit,
  }),
  write: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:publish:write-kit",
    tag: WS_METHODS.publishWriteKit,
    concurrency: { mode: "serial", key: ({ environmentId }) => environmentId },
  }),
};
