import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import Login from "./Login";

vi.mock("../lib/api", () => ({ api: { post: vi.fn() }, setToken: vi.fn() }));
import { api, setToken } from "../lib/api";

beforeEach(() => vi.clearAllMocks());

describe("Login", () => {
  it("signs in and reports the user", async () => {
    api.post.mockResolvedValue({ token: "t", user: { id: 1, email: "a@b.co" } });
    const onSignedIn = vi.fn();
    render(<Login onSignedIn={onSignedIn} />);
    await userEvent.type(screen.getByLabelText("Email"), "a@b.co");
    await userEvent.type(screen.getByLabelText("Password"), "a long password");
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(onSignedIn).toHaveBeenCalledWith({ id: 1, email: "a@b.co" }));
    expect(api.post).toHaveBeenCalledWith("/auth/login", { email: "a@b.co", password: "a long password" });
    expect(setToken).toHaveBeenCalledWith("t");
  });

  it("shows the server's error", async () => {
    api.post.mockRejectedValue(new Error("Email or password is incorrect"));
    render(<Login onSignedIn={vi.fn()} />);
    await userEvent.type(screen.getByLabelText("Email"), "a@b.co");
    await userEvent.type(screen.getByLabelText("Password"), "wrong password");
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Email or password is incorrect");
  });

  it("switches to account creation with a length hint", async () => {
    render(<Login onSignedIn={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: /Create an account/ }));
    expect(screen.getByRole("heading", { name: "Create an account" })).toBeInTheDocument();
    expect(screen.getByText("At least 10 characters.")).toBeInTheDocument();
  });

  it("warns that it is not for real patient data", () => {
    render(<Login onSignedIn={vi.fn()} />);
    expect(screen.getByText(/Do not use it with real patient information/)).toBeInTheDocument();
  });
});
