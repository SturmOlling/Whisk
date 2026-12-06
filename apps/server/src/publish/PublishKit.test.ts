import * as NodeServices from "@effect/platform-node/NodeServices";
import { PUBLISH_KIT_MAX_BYTES } from "@t3tools/contracts";
import { symlinksSupported } from "@t3tools/shared/testing/symlinks";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { makePublishKit } from "./PublishKit.ts";

const failure = <A, E extends { readonly failure: string }>(effect: Effect.Effect<A, E>) =>
  Effect.map(Effect.flip(effect), (error) => error.failure);

it.layer(NodeServices.layer)("makePublishKit", (it) => {
  describe("PublishKit", () => {
    it.effect(
      "lives at a fixed path in Whisk's home and saves only over what the caller read",
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const base = yield* fs.makeTempDirectoryScoped({ prefix: "whisk-publish-kit-" });
          const kit = makePublishKit(base);
          expect(kit.path).toBe(path.join(base, "publish", "linkedin-kit.json"));
          expect(yield* kit.read()).toEqual({ contents: null, path: kit.path });
          yield* kit.write({ contents: '{"version":1}', expectedContents: null });
          expect((yield* kit.read()).contents).toBe('{"version":1}');
          // A second client that read nothing, or an older version, is refused.
          expect(yield* failure(kit.write({ contents: "{}", expectedContents: null }))).toBe(
            "changed",
          );
          expect(yield* failure(kit.write({ contents: "{}", expectedContents: '{"old":1}' }))).toBe(
            "changed",
          );
          yield* kit.write({ contents: '{"version":2}', expectedContents: '{"version":1}' });
          expect(yield* fs.readFileString(kit.path)).toBe('{"version":2}');
          expect((yield* fs.readDirectory(path.dirname(kit.path))).toSorted()).toEqual([
            "linkedin-kit.json",
          ]);
        }),
    );

    it.effect("serializes competing saves so only one replaces a version", () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const kit = makePublishKit(
          yield* fs.makeTempDirectoryScoped({ prefix: "whisk-publish-kit-" }),
        );
        yield* kit.write({ contents: "{}", expectedContents: null });
        const results = yield* Effect.forEach(
          ['{"a":1}', '{"b":1}'],
          (contents) => Effect.exit(kit.write({ contents, expectedContents: "{}" })),
          { concurrency: "unbounded" },
        );
        expect(results.filter(Exit.isSuccess)).toHaveLength(1);
      }),
    );

    it.effect("refuses kits that are too large or not JSON and leaves the file untouched", () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const kit = makePublishKit(
          yield* fs.makeTempDirectoryScoped({ prefix: "whisk-publish-kit-" }),
        );
        yield* kit.write({ contents: "{}", expectedContents: null });
        const large = JSON.stringify({ text: "x".repeat(PUBLISH_KIT_MAX_BYTES) });
        expect(yield* failure(kit.write({ contents: large, expectedContents: "{}" }))).toBe(
          "too_large",
        );
        expect(yield* failure(kit.write({ contents: "{not json", expectedContents: "{}" }))).toBe(
          "invalid_json",
        );
        expect(yield* fs.readFileString(kit.path)).toBe("{}");
        yield* fs.writeFileString(kit.path, large);
        expect(yield* failure(kit.read())).toBe("too_large");
      }),
    );

    it.effect("keeps an unreadable kit beside the new one when asked", () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const kit = makePublishKit(
          yield* fs.makeTempDirectoryScoped({ prefix: "whisk-publish-kit-" }),
        );
        yield* fs.makeDirectory(path.dirname(kit.path), { recursive: true });
        yield* fs.writeFileString(kit.path, "{broken");
        const result = yield* kit.write({
          contents: '{"version":1}',
          expectedContents: "{broken",
          keepInvalid: true,
        });
        expect(result.invalidCopy).toMatch(/^linkedin-kit\.invalid-[\dT-]+Z\.json$/);
        expect(
          yield* fs.readFileString(path.join(path.dirname(kit.path), result.invalidCopy!)),
        ).toBe("{broken");
        expect(yield* fs.readFileString(kit.path)).toBe('{"version":1}');
      }),
    );

    it.effect("does not follow a link put in the kit's place", () =>
      Effect.gen(function* () {
        if (!symlinksSupported) return;
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const base = yield* fs.makeTempDirectoryScoped({ prefix: "whisk-publish-kit-" });
        const outside = yield* fs.makeTempDirectoryScoped({ prefix: "whisk-publish-kit-" });
        const kit = makePublishKit(base);
        yield* fs.makeDirectory(path.dirname(kit.path), { recursive: true });
        yield* fs.writeFileString(path.join(outside, "secret.json"), '{"secret":true}');
        yield* fs.symlink(path.join(outside, "secret.json"), kit.path);
        expect(yield* failure(kit.read())).toBe("operation_failed");
      }),
    );
  });
});
