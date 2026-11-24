import { render, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { packPgnaArchive } from "@suite/pgna";
import type { KibitzSessionUser } from "@suite/ui";
import { createDemoItalianDraft } from "../local/draftWorkspace.js";
import { PublishModal } from "./PublishModal.js";

const coach: KibitzSessionUser = {
  sub: "00000000-0000-4000-8000-000000000001",
  handle: "coach-test",
  role: "coach",
  programIds: [],
  ver: 0,
  iat: 1_700_000_000,
  exp: 1_900_000_000,
};

const draft = createDemoItalianDraft();
let archiveBytes: Uint8Array;

beforeAll(async () => {
  const packed = await packPgnaArchive({
    manifest: draft.manifest,
    pgnText: draft.pgnText,
  });
  archiveBytes = packed.zipBytes;
});

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

interface FetchOptions {
  publish?: { status: number; body: unknown };
  login?: { status: number; body: unknown };
  capture?: (form: FormData) => void;
}

function installFetch(options: FetchOptions = {}) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("/api/accounts/")) {
      return json({ tags: [] });
    }
    if (url.endsWith("/api/studies") && init?.method === "POST") {
      options.capture?.(init.body as FormData);
      return json(
        options.publish?.body ?? {
          studyId: "study-9",
          study: { id: "study-9", ownerHandle: "coach-test", tags: ["italian"] },
        },
        options.publish?.status ?? 201,
      );
    }
    if (url.endsWith("/auth/login")) {
      return json(options.login?.body ?? { user: coach }, options.login?.status ?? 200);
    }
    return json({});
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function renderModal(
  sessionUser: KibitzSessionUser | null,
  overrides: Partial<Parameters<typeof PublishModal>[0]> = {},
) {
  return render(
    <PublishModal
      open
      manifest={draft.manifest}
      sessionUser={sessionUser}
      onSessionChange={vi.fn()}
      onClose={vi.fn()}
      onBuildArchive={async () => archiveBytes}
      onExportLocalPgna={vi.fn()}
      {...overrides}
    />,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("PublishModal", () => {
  it("signs in inline when the author is signed out", async () => {
    const fetchMock = installFetch();
    const onSessionChange = vi.fn();
    const user = userEvent.setup();
    renderModal(null, { onSessionChange });

    await user.type(screen.getByLabelText("Handle"), "coach-test");
    await user.type(screen.getByLabelText("Password"), "correct horse");
    await user.click(screen.getByRole("button", { name: "Sign In to Publish" }));

    await waitFor(() => expect(onSessionChange).toHaveBeenCalledWith(coach));
    const call = fetchMock.mock.calls.find(([input]) => String(input).endsWith("/auth/login"));
    expect(JSON.parse(String(call?.[1]?.body))).toEqual({
      handle: "coach-test",
      password: "correct horse",
    });
  });

  it("publishes and shows the Lecture study link", async () => {
    installFetch();
    const user = userEvent.setup();
    renderModal(coach);

    await user.click(screen.getByRole("button", { name: "Validate & Publish" }));

    expect(await screen.findByText("Published to Lecture (ID: study-9).")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open in Lecture Viewer →" })).toHaveAttribute(
      "href",
      expect.stringContaining("/studies/study-9"),
    );
  });

  it("drops the session on a 401 publish response", async () => {
    installFetch({ publish: { status: 401, body: { error: "Authentication required." } } });
    const onSessionChange = vi.fn();
    const user = userEvent.setup();
    renderModal(coach, { onSessionChange });

    await user.click(screen.getByRole("button", { name: "Validate & Publish" }));

    await waitFor(() => expect(onSessionChange).toHaveBeenCalledWith(null));
    expect(screen.queryByText(/Published to Lecture/)).not.toBeInTheDocument();
  });

  it("caps tags at twelve and reports the limit", async () => {
    installFetch();
    const user = userEvent.setup();
    renderModal(coach);

    const input = screen.getByLabelText("What would you like to tag this PGNA with?");
    const tags = Array.from({ length: 13 }, (_, index) => `tag${index + 1}`);
    await user.type(input, `${tags.join(",")}{Enter}`);

    expect(await screen.findByText("12/12")).toBeInTheDocument();
    expect(screen.getByText(/up to 12 tags/)).toBeInTheDocument();
  });

  it("includes uncommitted tag input text in the publish payload", async () => {
    let capturedTags: FormDataEntryValue | null = null;
    installFetch({
      capture: (form) => {
        capturedTags = form.get("tags");
      },
    });
    const user = userEvent.setup();
    renderModal(coach);

    await user.type(
      screen.getByLabelText("What would you like to tag this PGNA with?"),
      "italian",
    );
    await user.click(screen.getByRole("button", { name: "Validate & Publish" }));

    await screen.findByText("Published to Lecture (ID: study-9).");
    expect(capturedTags).toBe(JSON.stringify(["italian"]));
  });
});
