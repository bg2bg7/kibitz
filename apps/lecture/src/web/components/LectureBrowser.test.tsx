import { render, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LectureStudy } from "../api.js";
import { LectureBrowser } from "./LectureBrowser.js";

const study: LectureStudy = {
  id: "11111111-1111-4111-8111-111111111111",
  title: "Italian Game Essentials",
  description: "Classical development.",
  tags: ["openings"],
  ownerHandle: "coach_alice",
  ownerRole: "coach",
  visibility: "public_moderated",
  moderationStatus: "approved",
  archivePath: "studies/coach/italian.pgna",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

function json(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response;
}

function renderBrowser(overrides: Partial<Parameters<typeof LectureBrowser>[0]> = {}) {
  const onChangeFilterUrl = vi.fn();
  render(
    <LectureBrowser
      selectedTag={null}
      appliedQuery=""
      onOpenStudy={vi.fn()}
      onOpenAccount={vi.fn()}
      onChangeFilterUrl={onChangeFilterUrl}
      {...overrides}
    />,
  );
  return { onChangeFilterUrl };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("LectureBrowser", () => {
  it("renders the truncation notice when the API caps the list", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        json({ studies: [study], tags: [], authors: [], truncated: true }),
      ),
    );

    renderBrowser();

    expect(await screen.findByRole("status")).toHaveTextContent(
      "Showing the first 500 lectures.",
    );
  });

  it("applies the trimmed search query", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json({ studies: [], tags: [], authors: [], truncated: false })),
    );
    const { onChangeFilterUrl } = renderBrowser();
    const user = userEvent.setup();

    await user.type(screen.getByLabelText("Search lectures"), "  tactics  ");
    await user.click(screen.getByRole("button", { name: "Search" }));

    expect(onChangeFilterUrl).toHaveBeenCalledWith(null, "tactics");
  });

  it("renders an API error and recovers on retry", async () => {
    let attempts = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        attempts += 1;
        if (attempts === 1) {
          return json({ error: "Lecture API unavailable." }, 503);
        }
        return json({ studies: [study], tags: [], authors: [], truncated: false });
      }),
    );
    const user = userEvent.setup();
    renderBrowser();

    expect(await screen.findByRole("alert")).toHaveTextContent("Lecture API unavailable.");
    await user.click(screen.getByRole("button", { name: "Retry" }));

    await waitFor(() =>
      expect(screen.getByText("Italian Game Essentials")).toBeInTheDocument(),
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
