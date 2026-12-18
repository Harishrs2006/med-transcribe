import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import Transcript from "./Transcript";

vi.mock("../lib/api", () => ({ api: { patch: vi.fn() } }));
import { api } from "../lib/api";

const segments = [
  { idx: 0, start: 0, end: 3, text: "I take metformin every day.", raw_text: "I take metformen every day.", edited: 0 },
  { idx: 1, start: 65, end: 70, text: "Any chest pain?", raw_text: "Any chest pain?", edited: 1 },
];
const corrections = [{ id: 11, segment_idx: 0, original: "metformen", replacement: "metformin", accepted: 1 }];

function setup(props = {}) {
  const onSeek = vi.fn();
  const onChanged = vi.fn();
  render(<Transcript encounterId="5" segments={segments} corrections={corrections} activeIndex={-1} redacted={false} onSeek={onSeek} onChanged={onChanged} {...props} />);
  return { onSeek, onChanged };
}

beforeEach(() => vi.clearAllMocks());

describe("Transcript", () => {
  it("shows each line with its time and marks hand-edited lines", () => {
    setup();
    expect(screen.getByText(/I take metformin every day/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Play from 1:05" })).toBeInTheDocument();
    expect(screen.getByText("(edited)")).toBeInTheDocument();
  });

  it("jumps the audio when a time is clicked", async () => {
    const { onSeek } = setup();
    await userEvent.click(screen.getByRole("button", { name: "Play from 1:05" }));
    expect(onSeek).toHaveBeenCalledWith(65);
  });

  it("highlights the line being played", () => {
    setup({ activeIndex: 1 });
    expect(document.getElementById("seg-1")).toHaveClass("active");
    expect(document.getElementById("seg-0")).not.toHaveClass("active");
  });

  it("saves an edited line", async () => {
    api.patch.mockResolvedValue({});
    const { onChanged } = setup();
    await userEvent.click(screen.getAllByRole("button", { name: "Edit" })[0]);
    const box = screen.getByLabelText("Edit line at 0:00");
    await userEvent.clear(box);
    await userEvent.type(box, "I take metformin twice a day.");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith("/encounters/5/segments/0", { text: "I take metformin twice a day." }));
    expect(onChanged).toHaveBeenCalled();
  });

  it("lets the user undo an automatic spelling fix", async () => {
    api.patch.mockResolvedValue({});
    setup();
    await userEvent.click(screen.getByRole("button", { name: "metformen → metformin" }));
    expect(api.patch).toHaveBeenCalledWith("/encounters/5/corrections/11", { accepted: false });
  });

  it("shows a server error instead of failing silently", async () => {
    api.patch.mockRejectedValue(new Error("This line was edited by hand."));
    setup();
    await userEvent.click(screen.getByRole("button", { name: "metformen → metformin" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("edited by hand");
  });

  it("hides editing controls in the redacted view", () => {
    setup({ redacted: true });
    expect(screen.queryByRole("button", { name: "Edit" })).not.toBeInTheDocument();
    expect(screen.queryByText("metformen → metformin")).not.toBeInTheDocument();
  });

  it("says so when there is no speech", () => {
    setup({ segments: [], corrections: [] });
    expect(screen.getByText("No speech was found in this recording.")).toBeInTheDocument();
  });
});
