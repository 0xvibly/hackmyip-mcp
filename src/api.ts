/**
 * Thin client for the free, no-key HackMyIP public REST API.
 *
 * Every tool in this MCP server is a pass-through to https://hackmyip.com/api/*.
 * Nothing is cached, rewritten or invented here — the API's own JSON envelope
 * is handed straight back to the calling agent.
 */

export const API_BASE = "https://hackmyip.com";
export const DOCS_URL = "https://hackmyip.com/api-docs";
export const USER_AGENT =
  "hackmyip-mcp/1.0 (+https://github.com/0xvibly/hackmyip-mcp)";

/** Upstream rate limit, documented at /api-docs. Shared by all endpoints. */
export const RATE_LIMIT = "60 requests/minute per IP (20/min for port scan and security-headers)";

export type ApiResult = {
  ok: boolean;
  status: number;
  /** Parsed JSON body when the response was JSON, otherwise null. */
  body: unknown;
  /** Human-readable explanation an agent can act on. Present only on failure. */
  error?: string;
  /** Rate limit headers echoed by the upstream API, when present. */
  rateLimit?: Record<string, string>;
};

function readRateLimit(res: Response): Record<string, string> | undefined {
  const out: Record<string, string> = {};
  for (const h of [
    "x-ratelimit-limit",
    "x-ratelimit-remaining",
    "x-ratelimit-window",
    "retry-after"
  ]) {
    const v = res.headers.get(h);
    if (v !== null) out[h] = v;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * Call the HackMyIP API. Never throws — failures come back as a structured
 * result so the tool layer can hand the agent an actionable message instead of
 * a stack trace.
 */
export async function callApi(
  path: string,
  init: { method?: "GET" | "POST"; body?: unknown; timeoutMs?: number } = {}
): Promise<ApiResult> {
  const { method = "GET", body, timeoutMs = 25_000 } = init;
  const url = `${API_BASE}${path}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(url, {
      method,
      signal: controller.signal,
      headers: {
        accept: "application/json",
        "user-agent": USER_AGENT,
        ...(body !== undefined ? { "content-type": "application/json" } : {})
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {})
    });

    const rateLimit = readRateLimit(res);
    const text = await res.text();

    let parsed: unknown = null;
    try {
      parsed = text.length > 0 ? JSON.parse(text) : null;
    } catch {
      return {
        ok: false,
        status: res.status,
        body: null,
        rateLimit,
        error:
          `HackMyIP returned a non-JSON response (HTTP ${res.status}) for ${url}. ` +
          `First 200 chars: ${text.slice(0, 200)}`
      };
    }

    if (res.status === 429) {
      return {
        ok: false,
        status: 429,
        body: parsed,
        rateLimit,
        error:
          `Rate limited by HackMyIP (${RATE_LIMIT}). The limit is per client IP and resets ` +
          `within 60 seconds — wait and retry, no key or signup will raise it.`
      };
    }

    // The API uses a {success, data|error} envelope on every endpoint.
    const envelope = parsed as { success?: boolean; error?: string } | null;
    if (!res.ok || envelope?.success === false) {
      return {
        ok: false,
        status: res.status,
        body: parsed,
        rateLimit,
        error:
          envelope?.error ??
          `HackMyIP request failed with HTTP ${res.status} for ${url}.`
      };
    }

    return { ok: true, status: res.status, body: parsed, rateLimit };
  } catch (err) {
    const aborted = err instanceof Error && err.name === "AbortError";
    return {
      ok: false,
      status: 0,
      body: null,
      error: aborted
        ? `Request to ${url} timed out after ${timeoutMs}ms. The upstream check (DNS, TCP scan or remote fetch) may simply be slow — retry once before giving up.`
        : `Could not reach ${url}: ${err instanceof Error ? err.message : String(err)}`
    };
  }
}
