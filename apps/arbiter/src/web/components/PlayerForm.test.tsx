import { fireEvent, render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { Player } from "../../shared/arbiter.js";
import { PlayerForm } from "./PlayerForm.js";

const ada: Player = {
  id: "player-1",
  clubId: "club-1",
  fullName: "Ada Lovelace",
  kibitzId: "ada",
  rating: 2100,
  group: "KNIGHTS",
};

describe("PlayerForm", () => {
  it("rounds a submitted rating to the nearest integer", async () => {
    const onSubmit = vi.fn(async () => undefined);
    const user = userEvent.setup();
    render(<PlayerForm onSubmit={onSubmit} onCancel={vi.fn()} />);

    await user.type(screen.getByLabelText("Full name"), "Grace Hopper");
    await user.type(screen.getByLabelText("KibitzID"), "grace");
    await user.selectOptions(screen.getByLabelText("Group"), "ROOKS");
    await user.type(screen.getByLabelText("Rating"), "2100.4");
    await user.click(screen.getByRole("button", { name: "Save player" }));

    expect(onSubmit).toHaveBeenCalledWith({
      fullName: "Grace Hopper",
      kibitzId: "grace",
      group: "ROOKS",
      rating: 2100,
    });
  });

  it("ignores an invalid group value and keeps the default", async () => {
    const onSubmit = vi.fn(async () => undefined);
    const user = userEvent.setup();
    render(<PlayerForm onSubmit={onSubmit} onCancel={vi.fn()} />);

    await user.type(screen.getByLabelText("Full name"), "Ada Lovelace");
    fireEvent.change(screen.getByLabelText("Group"), { target: { value: "DRAGONS" } });
    await user.click(screen.getByRole("button", { name: "Save player" }));

    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ group: "PAWNS", rating: null }),
    );
  });

  it("prefills edit mode and labels the submit action", () => {
    render(<PlayerForm initialPlayer={ada} onSubmit={vi.fn(async () => undefined)} onCancel={vi.fn()} />);

    expect(screen.getByLabelText("Full name")).toHaveValue("Ada Lovelace");
    expect(screen.getByLabelText("KibitzID")).toHaveValue("ada");
    expect(screen.getByLabelText("Group")).toHaveValue("KNIGHTS");
    expect(screen.getByLabelText("Rating")).toHaveValue(2100);
    expect(screen.getByRole("button", { name: "Save changes" })).toBeInTheDocument();
  });
});
