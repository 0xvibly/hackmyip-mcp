# hackmyip-mcp — handoff

Status as of **2026-08-07**. Everything below was verified live, not assumed.

---

## 1. What this is

A **separate** Cloudflare Worker (`hackmyip-mcp`) that exposes the free, no-key
[HackMyIP](https://hackmyip.com) public REST API as MCP tools over Streamable HTTP.

It does **not** touch the main hackmyip.com worker or its repo. One concern per worker:
this one only speaks MCP and forwards to `https://hackmyip.com/api/*` over plain HTTPS
like any other public client.

- Source: `D:\projects\hackmyip-mcp`
- Repo: <https://github.com/0xvibly/hackmyip-mcp> (public, MIT)
- Worker account: Shitcoinape (wrangler OAuth)

## 2. Endpoints

| | |
|---|---|
| **Canonical** | `https://hackmyip.com/mcp` |
| Mirror | `https://hackmyip-mcp.shitcoinape.workers.dev/mcp` |
| Discovery (plain JSON, not JSON-RPC) | `https://hackmyip.com/mcp/info` and `/.well-known/mcp` |
| Transport | Streamable HTTP, stateless (no `Mcp-Session-Id`) |
| Protocol revisions served | `2025-06-18` (legacy, SSE framed) and `2026-07-28` (modern envelope) |
| Auth | none |
| CORS | `*` |

Deployed version ID at time of writing: `30fa2ffa-fbce-4a76-971e-8e938339283a`.

### Route isolation

`wrangler.toml` declares one route:

```toml
[[routes]]
pattern = "hackmyip.com/mcp*"
zone_name = "hackmyip.com"
```

This is **more specific** than the main site's catch-all, so Cloudflare gives it priority
for `/mcp` only. Verified before the change that `hackmyip.com/mcp` returned 404 (nothing
was shadowed), and verified after that the main site is untouched:

```
/                    200      /asn                 200
/api/ip              200      /blacklist           200
/api-docs            200      /api/v1/ip/1.1.1.1   200
/lookup              200      /llms.txt            200
/sitemap.xml         200      /robots.txt          200
/nonexistent-path    404   (still a real 404, no soft-404)
curl hackmyip.com/ip -> 1.165.21.201  (CLI text mode intact)
```

**Note on propagation:** immediately after adding the route, the first 1-2 requests to
`hackmyip.com/mcp` still hit the main worker and 404'd. It settled within ~1 minute
(12/12 subsequent requests returned 200). Expect the same lag on future route changes.

## 3. Deploy

```powershell
cd D:\projects\hackmyip-mcp
npm install
npx wrangler deploy
```

After **every** deploy confirm the output line reads `Uploaded hackmyip-mcp`. If it says
anything else, stop — you are deploying to the wrong worker.

Local dev: `npm run dev` → `http://localhost:8787/mcp`.
Typecheck: `npm run typecheck`.

## 4. Architecture

- `src/server.ts` — worker entrypoint. `createMcpHandler` from Cloudflare's `agents`
  SDK (`agents/mcp/server`), stateless, **no Durable Objects**. `allowedHostnames` must
  list `hackmyip.com` explicitly — the handler defaults to localhost/workers.dev only and
  will reject custom-domain traffic otherwise.
- `src/tools.ts` — the 15 tool definitions with zod input schemas.
- `src/api.ts` — the HTTP client. Never throws; returns structured `{ok, status, body,
  error}` so tools can hand the agent an actionable message instead of a stack trace.

Deps: `@modelcontextprotocol/server@2.0.0`, `agents@^0.20.1`, `zod@^4`.

`server.json` at repo root is the MCP Registry manifest. Bump its `version` whenever the
server changes materially, then re-run the publish workflow.

## 5. Tools (15)

`server_info`, `my_ip`, `ip_lookup`, `bulk_ip_lookup`, `vpn_proxy_check`, `ip_purity`,
`asn_lookup`, `reverse_dns`, `dns_lookup`, `whois_domain`, `ip_blacklist_check`,
`email_auth_check`, `security_headers_check`, `port_scan`, `site_status_check`.

Updated 2026-12-16 for 2.0.0: `ip_purity` added, `email_breach_check` removed (the terms of
its upstream breach data source do not allow it for us; see the README changelog).

Every tool maps 1:1 onto an endpoint documented at <https://hackmyip.com/api-docs>, and
each was curl-verified against production before being wrapped. Two behaviours worth
remembering:

- `my_ip` reads `CF-Connecting-IP` from the **MCP request itself**, then calls
  `/api/lookup?ip=<that>`. That is why it returns the user's real IP rather than the
  worker's egress. The header cannot be spoofed by a client (Cloudflare rejects it with
  error 1000), so this is safe.
- `/api/ports` and `/api/score` are caller-relative upstream. `port_scan` therefore always
  passes an explicit `host`. `/api/score`'s A-D grade is **not** exposed as a tool because
  it can only ever describe the worker's own IP — `vpn_proxy_check` uses
  `/api/lookup`'s `hosting`/`proxy`/`mobile` flags instead, which work for any address.

## 6. Verification performed

MCP handshake, `tools/list` (15 tools) and live `tools/call` against **both** the
workers.dev mirror and the canonical `hackmyip.com/mcp`. Sample real responses:

- `my_ip` → `1.165.21.201`, Chang-hua TW, AS3462 Chunghwa Telecom, hosting/proxy/mobile all false
- `ip_lookup 8.8.8.8` → Ashburn US, AS15169 Google LLC, `hosting: true`
- `bulk_ip_lookup [8.8.8.8, 1.1.1.1, 208.67.222.222]` → 3/3 resolved
- `whois_domain github.com` → MarkMonitor, created 2007-10-09, 8 nameservers
- `ip_blacklist_check 8.8.8.8` → CLEAN, 10/12 lists checked, 2 unavailable
- `email_auth_check github.com` → overall pass (MX + SPF + DMARC)
- `security_headers_check github.com` → grade A, score 85
- `port_scan example.com 22,80,443` → all closed
- `site_status_check example.com` → up, 200, 11 ms
- `dns_lookup github.com MX`, `asn_lookup AS13335`, `reverse_dns 8.8.8.8` → all correct

Error paths verified too: `ip_lookup {"ip":"not-an-ip"}` → zod validation error with a
readable message; `port_scan 192.168.1.1` → upstream "private, reserved, or internal
addresses are blocked", surfaced verbatim. `GET /mcp` → 405 (correct: no server-initiated
SSE stream). `OPTIONS /mcp` → 200 with wildcard CORS.

## 7. Directory submissions

| Directory | Status | Notes |
|---|---|---|
| **Official MCP Registry** | ✅ **DONE — live** | `io.github.0xvibly/hackmyip-mcp`, status `active`, published 2026-08-07T03:21Z. Verify: `curl "https://registry.modelcontextprotocol.io/v0/servers?search=hackmyip"` |
| **PulseMCP** | ✅ Submitted (queued) | Public form POST accepted (302 → `/submit/success`). They also state they ingest the official registry daily and process weekly, so it lands either way. Listing appears after their manual review. |
| **Glama** | ⏳ Automatic | Glama documents itself as "a superset of the official registry" and ingests + re-publishes everything in it. No action needed; it should appear on its own. To force it sooner, sign in at <https://glama.ai> with GitHub and use *Add Server* — Glama verifies write/admin access to the repo via GitHub OAuth, which is why it can't be done from here. |
| **Smithery** | ❌ Needs you (2 min) | Requires an interactive browser OAuth login. See below. |
| **mcp.so** | ❌ Needs you | <https://mcp.so/submit?type=server> requires sign-in. The page prominently offers a **$39 one-time paid submission** (immediate publish, verified badge, dofollow link, featured placement). A free-with-review path may exist behind sign-in. **No payment was made** — that's your call. |

PR-based catalogs (e.g. `punkpeye/awesome-mcp-servers`, `modelcontextprotocol/servers`)
were deliberately **skipped** — hard rule: never open PRs/issues on repos we don't own.

### Smithery — exact steps

```bash
npx -y @smithery/cli@latest auth login
# opens a browser for OAuth; in a non-TTY it prints JSON containing an auth_url instead

npx -y @smithery/cli@latest mcp publish https://hackmyip.com/mcp -n 0xvibly/hackmyip-mcp
```

No `--config-schema` is needed — the server takes no configuration and needs no auth.
Verify afterwards with `npx -y @smithery/cli@latest mcp search hackmyip`.

### Re-publishing to the official registry

Fully automated via GitHub Actions OIDC — no token to manage:

```bash
gh workflow run publish-mcp.yml --ref main       # or push a v* tag
```

Bump `version` in `server.json` first; the registry rejects a duplicate version.

## 8. Known upstream quirks

- **RDAP flakiness.** `whois_domain` failed with "RDAP lookup failed (HTTP 520/522)" for
  ~20 minutes during the build, then recovered on its own. It is a third-party registry
  service. The tool description tells the agent to retry rather than assume a bad query.
- **Rate limit** is 60 req/min per client IP (20/min for `port_scan` and
  `security_headers_check`). Because the *worker* makes the upstream call, that budget is
  shared across all MCP users hitting the same Cloudflare colo. If usage grows, the fix
  lives in the main hackmyip worker's rate limiter, not here.
- **Cloudflare error 1042/1104** appeared twice on the workers.dev mirror during rapid
  scripted testing and cleared immediately. Transient edge throttling, not a code bug.

## 9. Possible next steps (not done)

- Announce the endpoint on hackmyip.com itself — a `/mcp` mention in `llms.txt`,
  `llms-full.txt` and `/api-docs` would let agents discover it the same way they discover
  the REST API. That change belongs in the **main** hackmyip repo, not this one.
- Add `outputSchema` + `structuredContent` to tools once client support is broad; today
  they return pretty-printed JSON as text, which every client handles.
