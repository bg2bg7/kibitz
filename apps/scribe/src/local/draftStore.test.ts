import { afterEach, describe, expect, it, vi } from "vitest";
import { createDemoItalianDraft } from "./draftWorkspace.js";
import {
  deleteLocalDraft,
  listLocalDrafts,
  loadLocalDraft,
  saveLocalDraft,
} from "./draftStore.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("draftStore with IndexedDB", () => {
  it("saves, lists, loads, and deletes drafts", async () => {
    const first = { ...createDemoItalianDraft(), id: "idb-draft-one" };
    const second = { ...createDemoItalianDraft(), id: "idb-draft-two" };

    await saveLocalDraft(first);
    await saveLocalDraft(second);

    const listed = await listLocalDrafts();
    expect(listed.map((draft) => draft.id)).toEqual(
      expect.arrayContaining(["idb-draft-one", "idb-draft-two"]),
    );
    expect(listed.find((draft) => draft.id === "idb-draft-one")?.title).toBe(
      first.manifest.title,
    );

    const loaded = await loadLocalDraft("idb-draft-one");
    expect(loaded).toMatchObject({
      id: "idb-draft-one",
      pgnText: first.pgnText,
    });

    await deleteLocalDraft("idb-draft-one");
    expect(await loadLocalDraft("idb-draft-one")).toBeNull();
    await deleteLocalDraft("idb-draft-two");
  });
});

describe("draftStore memory fallback", () => {
  it("round-trips through memory when IndexedDB is unavailable", async () => {
    vi.stubGlobal("indexedDB", undefined);
    const draft = { ...createDemoItalianDraft(), id: "memory-draft" };

    await saveLocalDraft(draft);
    expect(await loadLocalDraft("memory-draft")).toMatchObject({ id: "memory-draft" });

    const listed = await listLocalDrafts();
    expect(listed.find((entry) => entry.id === "memory-draft")?.title).toBe(draft.manifest.title);

    await deleteLocalDraft("memory-draft");
    expect(await loadLocalDraft("memory-draft")).toBeNull();
  });
});
