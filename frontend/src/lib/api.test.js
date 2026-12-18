import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, ApiError, onUnauthorized, setToken } from "./api";

const reply = (status, body) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
  blob: async () => new Blob(["x"]),
  headers: new Headers(),
});

beforeEach(() => {
  setToken("");
  vi.stubGlobal("fetch", vi.fn());
});
afterEach(() => vi.unstubAllGlobals());

describe("api", () => {
  it("sends the token and a JSON body", async () => {
    setToken("abc");
    fetch.mockResolvedValue(reply(200, { ok: true }));
    await api.post("/patients", { name: "A" });
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe("/api/patients");
    expect(init.headers.Authorization).toBe("Bearer abc");
    expect(init.headers["Content-Type"]).toBe("application/json");
    expect(init.body).toBe('{"name":"A"}');
  });

  it("returns null for 204 responses", async () => {
    fetch.mockResolvedValue(reply(204));
    expect(await api.delete("/patients/1")).toBeNull();
  });

  it("turns error responses into ApiError with the server's message", async () => {
    fetch.mockResolvedValue(reply(400, { error: "Name is required" }));
    await expect(api.post("/patients", {})).rejects.toMatchObject({ message: "Name is required", status: 400 });
  });

  it("explains when the server cannot be reached", async () => {
    fetch.mockRejectedValue(new TypeError("failed"));
    const error = await api.get("/me").catch((e) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error.message).toMatch(/Cannot reach the server/);
  });

  it("calls the sign-out handler on 401 when signed in", async () => {
    const handler = vi.fn();
    onUnauthorized(handler);
    setToken("abc");
    fetch.mockResolvedValue(reply(401, { error: "expired" }));
    await api.get("/me").catch(() => {});
    expect(handler).toHaveBeenCalledOnce();
  });

  it("does not call the handler for a failed sign-in", async () => {
    const handler = vi.fn();
    onUnauthorized(handler);
    fetch.mockResolvedValue(reply(401, { error: "Email or password is incorrect" }));
    await api.post("/auth/login", {}).catch(() => {});
    expect(handler).not.toHaveBeenCalled();
  });
});
