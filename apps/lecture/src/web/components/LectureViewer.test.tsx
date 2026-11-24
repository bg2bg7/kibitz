import { render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_GAP_MS,
  DEFAULT_RETURN_PAUSE_MS,
  DEFAULT_SILENT_DURATION_MS,
  PGNA_FORMAT_VERSION,
  packPgnaArchive,
} from "@suite/pgna";
import type { LectureStudy } from "../api.js";
import { LectureViewer } from "./LectureViewer.js";

const XSS = '<img src=x onerror=alert(1)>';

let archiveBytes: Uint8Array;

beforeAll(async () => {
  const packed = await packPgnaArchive({
    manifest: {
      format: "pgna",
      version: PGNA_FORMAT_VERSION,
      pgnPath: "study.pgn",
      timelinePath: "timeline.json",
      title: `Italian ${XSS}`,
      description: `Classical development ${XSS}`,
      defaultSubtitleLang: "en",
      compilation: {
        timingMode: "flow",
        defaultSilentDurationMs: DEFAULT_SILENT_DURATION_MS,
        defaultReturnPauseMs: DEFAULT_RETURN_PAUSE_MS,
        defaultGapMs: DEFAULT_GAP_MS,
        includeUnscheduledAudio: false,
      },
      clips: {
        "clip-1": {
          id: "clip-1",
          path: "audio/clip-1.ogg",
          mimeType: "audio/ogg",
          durationMs: 2000,
          subtitles: { en: "subtitles/en/clip-1.vtt" },
        },
      },
    },
    pgnText:
      '[Event "Italian"]\n[Result "*"]\n\n1. e4 { First move [%audio clip-1] [%at #1] } *',
    audioByPath: { "audio/clip-1.ogg": new Uint8Array([1, 2, 3]) },
    subtitlesByPath: {
      "subtitles/en/clip-1.vtt": "WEBVTT\n\n00:00.000 --> 00:02.000\nWelcome to the Italian Game.\n",
    },
  });
  archiveBytes = packed.zipBytes;
});

const study: LectureStudy = {
  id: "11111111-1111-4111-8111-111111111111",
  title: `Italian ${XSS}`,
  description: `Classical development ${XSS}`,
  tags: ["openings"],
  ownerHandle: "coach_alice",
  ownerRole: "coach",
  visibility: "public_moderated",
  moderationStatus: "approved",
  archivePath: "studies/coach/italian.pgna",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

function installAudioContext() {
  class FakeAudioContext {
    state = "running";
    currentTime = 0;
    destination = {};
    decodeAudioData = async () => ({ duration: 2 });
    resume = async () => undefined;
    close = async () => undefined;
    createBufferSource = () => ({
      buffer: null,
      onended: null,
      connect: () => undefined,
      disconnect: () => undefined,
      start: () => undefined,
      stop: () => undefined,
    });
  }
  vi.stubGlobal("AudioContext", FakeAudioContext);
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) =>
    setTimeout(() => callback(performance.now()), 16),
  );
  vi.stubGlobal("cancelAnimationFrame", (id: number) => clearTimeout(id));
}

function installFetch() {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith("/archive")) {
      return {
        ok: true,
        status: 200,
        arrayBuffer: async () => archiveBytes.slice().buffer,
      } as Response;
    }
    if (url.includes("/api/studies/")) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ study, canEdit: false }),
      } as Response;
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({}),
    } as Response;
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("LectureViewer", () => {
  it("loads the archive, plays it, and renders subtitles", async () => {
    installAudioContext();
    installFetch();
    const user = userEvent.setup();
    render(
      <LectureViewer
        studyId={study.id}
        onBackToBrowser={vi.fn()}
        onOpenAccount={vi.fn()}
        onSelectTag={vi.fn()}
      />,
    );

    expect(
      await screen.findByRole("heading", { name: "Italian <img src=x onerror=alert(1)>" }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Play" }));

    expect(await screen.findByText("Welcome to the Italian Game.")).toBeInTheDocument();
  });

  it("renders markup-like title and description as inert text", async () => {
    installAudioContext();
    installFetch();
    const { container } = render(
      <LectureViewer
        studyId={study.id}
        onBackToBrowser={vi.fn()}
        onOpenAccount={vi.fn()}
        onSelectTag={vi.fn()}
      />,
    );

    await screen.findByRole("heading", { name: `Italian ${XSS}` });
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByText(`Classical development ${XSS}`)).toBeInTheDocument();
  });
});
