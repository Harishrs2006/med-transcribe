"use strict";

const fs = require("node:fs");

class AsrError extends Error {
  constructor(message, { status = null, retryable = false } = {}) {
    super(message);
    this.name = "AsrError";
    this.status = status;
    this.retryable = retryable;
  }
}

/** Send one recording to the speech service and return its JSON result. */
async function transcribeFile({ asrUrl, filePath, mime, language, termsHint, timeoutMs, fetchImpl = fetch }) {
  const form = new FormData();
  form.append("file", await fs.openAsBlob(filePath, { type: mime || "application/octet-stream" }), "recording");
  if (language) form.append("language", language);
  if (termsHint) form.append("terms_hint", termsHint);
  form.append("correct", "true");

  let response;
  try {
    response = await fetchImpl(`${asrUrl}/transcribe`, { method: "POST", body: form, signal: AbortSignal.timeout(timeoutMs) });
  } catch (error) {
    // The service is down, restarting or too slow: worth trying again later.
    throw new AsrError(`Speech service unavailable: ${error.message}`, { retryable: true });
  }
  if (!response.ok) {
    let detail = "";
    try {
      detail = (await response.json()).detail ?? "";
    } catch {
      /* ignore */
    }
    throw new AsrError(`Speech service returned ${response.status}${detail ? `: ${detail}` : ""}`, {
      status: response.status,
      retryable: response.status >= 500,
    });
  }
  return response.json();
}

async function asrHealth(asrUrl, fetchImpl = fetch) {
  try {
    const response = await fetchImpl(`${asrUrl}/health`, { signal: AbortSignal.timeout(2000) });
    return response.ok ? { reachable: true, ...(await response.json()) } : { reachable: false };
  } catch {
    return { reachable: false };
  }
}

module.exports = { transcribeFile, asrHealth, AsrError };
