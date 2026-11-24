import { afterEach, describe, expect, it, vi } from "vitest";
import { createTimelineAudioEngine } from "./audioPlaybackEngine.js";

interface FakeSource {
  buffer: unknown;
  onended: (() => void) | null;
  connect: ReturnType<typeof vi.fn>;
  disconnect: ReturnType<typeof vi.fn>;
  start: ReturnType<typeof vi.fn>;
  stop: ReturnType<typeof vi.fn>;
}

function installAudioContext(options: { decodeFails?: boolean } = {}) {
  const sources: FakeSource[] = [];
  const close = vi.fn(async () => undefined);
  const decodeAudioData = vi.fn(async () => {
    if (options.decodeFails) {
      throw new Error("decode failed");
    }
    return { duration: 10 };
  });

  class FakeAudioContext {
    state = "running";
    currentTime = 0;
    destination = {};
    decodeAudioData = decodeAudioData;
    resume = vi.fn(async () => undefined);
    close = close;
    createBufferSource = () => {
      const source: FakeSource = {
        buffer: null,
        onended: null,
        connect: vi.fn(),
        disconnect: vi.fn(),
        start: vi.fn(),
        stop: vi.fn(),
      };
      sources.push(source);
      return source;
    };
  }

  vi.stubGlobal("AudioContext", FakeAudioContext);
  return { sources, close, decodeAudioData };
}

async function flushDecode(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("createTimelineAudioEngine", () => {
  it("starts the decoded buffer at the current offset and stops it when switching clips", async () => {
    const { sources } = installAudioContext();
    const engine = createTimelineAudioEngine(
      { "a.ogg": new Uint8Array([1]), "b.ogg": new Uint8Array([2]) },
      {
        a: { path: "a.ogg", mimeType: "audio/ogg" },
        b: { path: "b.ogg", mimeType: "audio/ogg" },
      },
    );
    await flushDecode();

    engine.sync(true, { path: "a.ogg", trimStartMs: 0, trimEndMs: 5000 }, 2000);
    expect(sources).toHaveLength(1);
    expect(sources[0]?.start).toHaveBeenCalledWith(0, 2, 3);

    engine.sync(true, { path: "b.ogg", trimStartMs: 0, trimEndMs: 5000 }, 0);
    expect(sources[0]?.stop).toHaveBeenCalled();
    expect(sources).toHaveLength(2);
    expect(sources[1]?.start).toHaveBeenCalledWith(0, 0, 5);

    engine.dispose();
  });

  it("stops the active source and closes the context on dispose", async () => {
    const { sources, close } = installAudioContext();
    const engine = createTimelineAudioEngine(
      { "a.ogg": new Uint8Array([1]) },
      { a: { path: "a.ogg", mimeType: "audio/ogg" } },
    );
    await flushDecode();

    engine.sync(true, { path: "a.ogg", trimStartMs: 0, trimEndMs: 5000 }, 1000);
    expect(sources[0]?.start).toHaveBeenCalledWith(0, 1, 4);

    engine.dispose();
    expect(sources[0]?.stop).toHaveBeenCalled();
    expect(close).toHaveBeenCalled();
  });

  it("falls back to an HTMLAudioElement when decoding fails", async () => {
    installAudioContext({ decodeFails: true });
    const createObjectURL = vi.fn(() => "blob:clip");
    const revokeObjectURL = vi.fn();
    vi.stubGlobal("URL", { createObjectURL, revokeObjectURL });

    const played: string[] = [];
    class FakeAudio {
      src: string;
      currentTime = 0;
      readyState = 1;
      seeking = false;
      constructor(url: string) {
        this.src = url;
        played.push(url);
      }
      play = vi.fn(async () => undefined);
      pause = vi.fn();
      load = vi.fn();
      addEventListener = vi.fn();
    }
    vi.stubGlobal("Audio", FakeAudio);

    const engine = createTimelineAudioEngine(
      { "a.ogg": new Uint8Array([1]) },
      { a: { path: "a.ogg", mimeType: "audio/ogg" } },
    );
    engine.sync(true, { path: "a.ogg", trimStartMs: 0, trimEndMs: 5000 }, 1000);

    await vi.waitFor(() => {
      expect(played).toEqual(["blob:clip"]);
    });

    engine.dispose();
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:clip");
  });
});
