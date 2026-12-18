const BASE = import.meta.env.VITE_API_URL || "/api";
const KEY = "medtx.token";

let token = sessionStorage.getItem(KEY) || "";
let unauthorized = () => {};

export class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

export function getToken() {
  return token;
}

export function setToken(value) {
  token = value || "";
  if (token) sessionStorage.setItem(KEY, token);
  else sessionStorage.removeItem(KEY);
}

/** Called when the server says the session is no longer valid. */
export function onUnauthorized(handler) {
  unauthorized = handler;
}

async function send(method, path, { body, form } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  const init = { method, headers };
  if (form) init.body = form;
  else if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(body);
  }

  let response;
  try {
    response = await fetch(BASE + path, init);
  } catch {
    throw new ApiError("Cannot reach the server. Check that it is running.", 0);
  }
  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    try {
      message = (await response.json()).error || message;
    } catch {
      /* not JSON */
    }
    if (response.status === 401 && token) unauthorized();
    throw new ApiError(message, response.status);
  }
  return response;
}

const json = async (method, path, options) => {
  const response = await send(method, path, options);
  return response.status === 204 ? null : response.json();
};

export const api = {
  get: (path) => json("GET", path),
  post: (path, body) => json("POST", path, { body }),
  patch: (path, body) => json("PATCH", path, { body }),
  delete: (path, body) => json("DELETE", path, { body }),
  upload: (path, form) => json("POST", path, { form }),
  /** Fetch a protected file and return it as a Blob. */
  blob: async (path) => (await send("GET", path)).blob(),
  /** Download a protected file to the user's computer. */
  async download(path, fallbackName) {
    const response = await send("GET", path);
    const disposition = response.headers.get("content-disposition") || "";
    const name = /filename="([^"]+)"/.exec(disposition)?.[1] || fallbackName;
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  },
};
