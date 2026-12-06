import { describe, expect, it, vi } from "vite-plus/test";
import {
  PUBLISH_KIT_KEY,
  PublishKitChangedError,
  createPublishKitStore,
  type PublishKitApi,
} from "./writing.kit";
import { DEFAULT_LINKEDIN_KIT, decodeLinkedInKit, encodeLinkedInKit } from "./writing.publish";

function memory(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
  };
}

function server(contents: string | null) {
  const file = { contents };
  const writes: { contents: string; expected: string | null; keepInvalid?: boolean }[] = [];
  const api: PublishKitApi = {
    read: async () => ({
      contents: file.contents,
      path: "/home/.whisk-app/publish/linkedin-kit.json",
    }),
    write: async (next, expected, keepInvalid) => {
      writes.push({ contents: next, expected, ...(keepInvalid ? { keepInvalid } : {}) });
      if (file.contents !== expected) throw new PublishKitChangedError({ message: "changed" });
      const invalidCopy = keepInvalid
        ? "linkedin-kit.invalid-2026-12-06T08-00-00-000Z.json"
        : undefined;
      file.contents = next;
      return invalidCopy ? { invalidCopy } : {};
    },
  };
  return { api, file, writes };
}

const settle = async () => {
  for (let step = 0; step < 6; step++) await Promise.resolve();
};

describe("Publish kit store", () => {
  it("keeps the kit in this browser when no server is available", () => {
    const storage = memory();
    const kit = createPublishKitStore(storage);
    expect(kit.getSnapshot().status).toMatchObject({ location: "browser", phase: "saved" });
    kit.update((current) => ({ ...current, houseStyle: "Short sentences." }));
    const reloaded = createPublishKitStore(storage);
    expect(reloaded.getSnapshot().kit.houseStyle).toBe("Short sentences.");
  });

  it("loads the file, saves changes debounced and guarded, and survives a reload", async () => {
    vi.useFakeTimers();
    try {
      const saved = encodeLinkedInKit({ ...DEFAULT_LINKEDIN_KIT, houseStyle: "From the file" });
      const { api, file, writes } = server(saved);
      const storage = memory();
      const kit = createPublishKitStore(storage);
      kit.start(api);
      await vi.runAllTimersAsync();
      expect(kit.getSnapshot().kit.houseStyle).toBe("From the file");
      expect(kit.getSnapshot().status).toMatchObject({ phase: "saved", path: expect.any(String) });
      kit.update((current) => ({ ...current, houseStyle: "One" }));
      kit.update((current) => ({ ...current, houseStyle: "Two" }));
      expect(writes).toHaveLength(0);
      await vi.advanceTimersByTimeAsync(600);
      expect(writes).toEqual([{ contents: file.contents, expected: saved }]);
      expect(decodeLinkedInKit(file.contents!).houseStyle).toBe("Two");
      const reloaded = createPublishKitStore(memory());
      reloaded.start(api);
      await vi.runAllTimersAsync();
      expect(reloaded.getSnapshot().kit.houseStyle).toBe("Two");
    } finally {
      vi.useRealTimers();
    }
  });

  it("never wipes a malformed kit: the server keeps it and the browser's copy is loaded", async () => {
    const browserKit = { ...DEFAULT_LINKEDIN_KIT, houseStyle: "Kept in the browser" };
    const storage = memory({
      [PUBLISH_KIT_KEY]: JSON.stringify({ kit: browserKit, base: null, pending: false }),
    });
    const { api, file, writes } = server('{"version":1,"faces":"broken"');
    const kit = createPublishKitStore(storage);
    kit.start(api);
    await settle();
    await settle();
    expect(writes).toEqual([
      {
        contents: encodeLinkedInKit(browserKit),
        expected: '{"version":1,"faces":"broken"',
        keepInvalid: true,
      },
    ]);
    expect(file.contents).toBe(encodeLinkedInKit(browserKit));
    expect(kit.getSnapshot().kit.houseStyle).toBe("Kept in the browser");
    expect(kit.getSnapshot().status.notice).toContain(
      "kept as linkedin-kit.invalid-2026-12-06T08-00-00-000Z.json",
    );
  });

  it("loads defaults for a malformed kit when the browser has none, and ignores a bad browser copy", async () => {
    const { api, writes } = server("not json");
    const kit = createPublishKitStore(memory({ [PUBLISH_KIT_KEY]: "{oops" }));
    kit.start(api);
    await settle();
    await settle();
    expect(kit.getSnapshot().kit).toEqual(DEFAULT_LINKEDIN_KIT);
    expect(writes[0]).toMatchObject({ expected: "not json", keepInvalid: true });
    expect(kit.getSnapshot().status.notice).toContain("the default kit was loaded");
  });

  it("keeps this browser's unsaved kit for restoring when the file changed elsewhere", async () => {
    const original = encodeLinkedInKit(DEFAULT_LINKEDIN_KIT);
    const storage = memory({
      [PUBLISH_KIT_KEY]: JSON.stringify({
        kit: { ...DEFAULT_LINKEDIN_KIT, houseStyle: "Offline edit" },
        base: original,
        pending: true,
      }),
    });
    const { api, writes } = server(
      encodeLinkedInKit({ ...DEFAULT_LINKEDIN_KIT, houseStyle: "Edited elsewhere" }),
    );
    const kit = createPublishKitStore(storage);
    kit.start(api);
    await settle();
    expect(writes).toHaveLength(0);
    expect(kit.getSnapshot().kit.houseStyle).toBe("Edited elsewhere");
    expect(kit.getSnapshot().status).toMatchObject({ recovered: true });
    kit.restoreRecovered();
    expect(kit.getSnapshot().kit.houseStyle).toBe("Offline edit");
    await kit.flush();
    expect(writes.at(-1)!.contents).toContain("Offline edit");
  });

  it("pushes offline changes made on top of the file as it still is", async () => {
    const original = encodeLinkedInKit(DEFAULT_LINKEDIN_KIT);
    const storage = memory({
      [PUBLISH_KIT_KEY]: JSON.stringify({
        kit: { ...DEFAULT_LINKEDIN_KIT, houseStyle: "Offline edit" },
        base: original,
        pending: true,
      }),
    });
    const { api, file } = server(original);
    const kit = createPublishKitStore(storage);
    kit.start(api);
    await settle();
    await settle();
    expect(decodeLinkedInKit(file.contents!).houseStyle).toBe("Offline edit");
    expect(kit.getSnapshot().status.recovered).toBe(false);
  });

  it("imports and exports kits as JSON and refuses files that are not kits", () => {
    const kit = createPublishKitStore(memory());
    const exported = kit.exportJson();
    expect(decodeLinkedInKit(exported)).toEqual(DEFAULT_LINKEDIN_KIT);
    expect(() => kit.importJson('{"version":1}')).toThrow();
    kit.importJson(encodeLinkedInKit({ ...DEFAULT_LINKEDIN_KIT, houseStyle: "Imported" }));
    expect(kit.getSnapshot().kit.houseStyle).toBe("Imported");
  });
});
