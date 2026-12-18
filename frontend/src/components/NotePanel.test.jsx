import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import NotePanel from "./NotePanel";

vi.mock("../lib/api", () => ({ api: { post: vi.fn(), download: vi.fn() } }));
import { api } from "../lib/api";

const segments = [{ idx: 3, start: 125, end: 130, text: "I think it is a chest infection." }];
const note = {
  content: {
    provider: "ollama",
    generatedAt: "2026-12-18T10:00:00.000Z",
    warnings: ["1 bullet could not be matched to the transcript. Check them before use."],
    sections: {
      subjective: [],
      objective: [],
      assessment: [
        { text: "Likely chest infection", sources: [3], supported: true },
        { text: "History of asthma", sources: [3], supported: false },
      ],
      plan: [],
    },
    medicines: [{ term: "amoxicillin", sources: [3] }],
    conditions: [{ term: "chest infection", sources: [3] }],
    tests: [],
  },
};

beforeEach(() => vi.clearAllMocks());

describe("NotePanel", () => {
  it("creates a draft with the chosen method", async () => {
    api.post.mockResolvedValue({});
    const onCreated = vi.fn();
    render(<NotePanel encounterId="5" note={null} segments={segments} onCreated={onCreated} onSeek={vi.fn()} />);
    await userEvent.selectOptions(screen.getByLabelText("Method"), "ollama");
    await userEvent.click(screen.getByRole("button", { name: "Create draft" }));
    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(api.post).toHaveBeenCalledWith("/encounters/5/note", { provider: "ollama" });
  });

  it("flags bullets the transcript does not support", () => {
    render(<NotePanel encounterId="5" note={note} segments={segments} onCreated={vi.fn()} onSeek={vi.fn()} />);
    expect(screen.getByText(/could not be matched/)).toBeInTheDocument();
    expect(screen.getByText("History of asthma").closest("li")).toHaveClass("unverified");
    expect(screen.getByText("Likely chest infection").closest("li")).not.toHaveClass("unverified");
    expect(screen.getByText(/Unverified: not found in the transcript/)).toBeInTheDocument();
    expect(screen.getByText("amoxicillin")).toBeInTheDocument();
    expect(screen.getByText("chest infection")).toBeInTheDocument();
    expect(screen.queryByText(/Tests mentioned/)).not.toBeInTheDocument();
  });

  it("lets the reader jump to the source of a bullet", async () => {
    const onSeek = vi.fn();
    render(<NotePanel encounterId="5" note={note} segments={segments} onCreated={vi.fn()} onSeek={onSeek} />);
    await userEvent.click(screen.getAllByTitle("Show the source line")[0]);
    expect(onSeek).toHaveBeenCalledWith(125);
  });

  it("shows an error when the note cannot be made", async () => {
    api.post.mockRejectedValue(new Error("Gemini is not configured on this server"));
    render(<NotePanel encounterId="5" note={null} segments={segments} onCreated={vi.fn()} onSeek={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: "Create draft" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Gemini is not configured");
  });

  it("states that a clinician must check the draft", () => {
    render(<NotePanel encounterId="5" note={null} segments={segments} onCreated={vi.fn()} onSeek={vi.fn()} />);
    expect(screen.getByText(/A clinician must check it/)).toBeInTheDocument();
  });
});
