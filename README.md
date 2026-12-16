# hackmyip-mcp

**The no-key IP intelligence MCP — paste one URL, no signup.**

```
https://hackmyip.com/mcp
```

That's the whole setup. No API key. No account. No OAuth dance. No credit card. Point any
MCP client at that URL and your agent can immediately look up IPs, geolocate addresses,
classify VPN/datacenter traffic, query DNS, run WHOIS, check spam blacklists, audit
security headers, scan ports and test email authentication.

It's a thin, stateless wrapper around the free [HackMyIP](https://hackmyip.com) public
REST API ([docs](https://hackmyip.com/api-docs)) running on Cloudflare Workers at the
edge. Every tool passes the API's JSON straight back to your agent — nothing is cached,
rewritten, or invented.

---

## Install

### Claude Code

```bash
claude mcp add --transport http hackmyip https://hackmyip.com/mcp
```

### Claude Desktop

Settings → Connectors → **Add custom connector**, then paste:

```
https://hackmyip.com/mcp
```

<details>
<summary>Or edit <code>claude_desktop_config.json</code> directly</summary>

```json
{
  "mcpServers": {
    "hackmyip": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "https://hackmyip.com/mcp"]
    }
  }
}
```

`mcp-remote` is only needed on older Desktop builds that lack native remote-MCP support.
</details>

### Cursor

`~/.cursor/mcp.json` (global) or `.cursor/mcp.json` (per project):

```json
{
  "mcpServers": {
    "hackmyip": {
      "url": "https://hackmyip.com/mcp"
    }
  }
}
```

### Codex CLI

`~/.codex/config.toml`:

```toml
[mcp_servers.hackmyip]
url = "https://hackmyip.com/mcp"
```

Restart Codex. No `codex mcp login` step — this server is authless.

### VS Code / GitHub Copilot

`.vscode/mcp.json`:

```json
{
  "servers": {
    "hackmyip": {
      "type": "http",
      "url": "https://hackmyip.com/mcp"
    }
  }
}
```

### Gemini CLI

```bash
gemini extensions install https://github.com/0xvibly/hackmyip-mcp
```

The repo root has a `gemini-extension.json` that points at the remote server, so there is nothing to build or run locally.

### Clients that only run local (stdio) servers

```json
{
  "mcpServers": {
    "hackmyip": { "command": "npx", "args": ["-y", "hackmyip-mcp"] }
  }
}
```

`npx -y hackmyip-mcp` is a small stdio bridge with no dependencies (Node 18+): each message goes to
`https://hackmyip.com/mcp` over HTTPS and the answer comes back unchanged.

### Anything else

Any client that speaks MCP **Streamable HTTP** works. Endpoint:
`https://hackmyip.com/mcp` (mirror: `https://hackmyip-mcp.shitcoinape.workers.dev/mcp`).
Both the 2025-06-18 and 2026-07-28 protocol revisions are served.

---

## Tools

| Tool | What it does |
|---|---|
| `my_ip` | Public IP of the machine that opened the MCP connection, with geo, ISP, ASN and hosting/proxy flags |
| `ip_lookup` | Geolocation, ISP, ASN, org and AS name for any IPv4/IPv6 |
| `bulk_ip_lookup` | Up to 50 IPs in one request — use this instead of looping `ip_lookup` |
| `vpn_proxy_check` | Datacenter / proxy / mobile-carrier classification for an IP (or your own) |
| `ip_purity` | Is this IP clean? Network type (ISP, mobile, hosting, VPN), DNS blocklists, CGNAT hint and a verdict |
| `asn_lookup` | ASN details by IP, AS number, or organization name |
| `reverse_dns` | PTR hostname for an IP |
| `dns_lookup` | A, AAAA, CNAME, MX, NS, TXT, SOA, SRV, CAA, PTR records |
| `whois_domain` | RDAP registration data: registrar, creation/expiry dates, nameservers, EPP status |
| `ip_blacklist_check` | 7 spam/abuse DNSBLs whose terms allow our use (SpamCop, Spam Eating Monkey, UCEPROTECT L1, PSBL, Mailspike, s5h, 0spam), per-list LISTED / CLEAN / unavailable |
| `email_auth_check` | MX / SPF / DMARC posture for a domain with a pass-warn-fail verdict per mechanism |
| `security_headers_check` | Graded (A–F) HTTP security header audit: CSP, HSTS, XFO, Referrer-Policy and more |
| `port_scan` | Real server-side TCP connect scan — open / closed / filtered / blocked per port |
| `site_status_check` | Is a site up or down, with status code and response time |
| `server_info` | Describes this server, its free/no-key nature, and the fair-use limits |

### Things worth knowing

- **Every answer has a `_web` link** to the hackmyip.com page that shows the same check (for example
  the VPN leak test for `my_ip`), so an agent can hand the user a page to check their own browser.
- **The hosting / proxy / mobile flags are an estimate** from the network (AS number and name) against
  HackMyIP's own lists, not a proxy database. A new or small VPN can be missed.
- **`my_ip` reports the IP the MCP request arrived from.** If your client runs on your
  laptop, that's your real public IP — which is exactly what makes "is my VPN actually
  working?" answerable. If it runs on a remote host or behind a corporate proxy, you get
  that egress IP instead. The tool says so in its response.
- **`ip_blacklist_check` never fakes a clean result.** Lists that refuse public queries
  come back as `unavailable`, so read `total_checked` next to `listed_count`.
- **`port_scan` is a real scan from Cloudflare's network.** Only point it at hosts you're
  authorized to test. Private and reserved ranges are rejected upstream.
- **`whois_domain` depends on third-party RDAP registries** which occasionally 5xx. A
  failure there is upstream, not a malformed query — retry.

---

## Fair use

The upstream API allows **60 requests/minute per client IP** (20/min for `port_scan` and
`security_headers_check`), resetting every 60 seconds. There is no paid tier to upgrade
to and no key that lifts it — it exists so the service stays free for everyone. If you
hit it, tools return the upstream 429 message and you should back off.

Prefer `bulk_ip_lookup` over a loop of `ip_lookup` calls.

## Terms

Free for commercial use: just link back to [hackmyip.com](https://hackmyip.com). Your own IP's location
comes from Cloudflare's data for the connection; lookups of other IPs use the DB-IP Lite database, licensed
CC BY 4.0, so wherever you show those results, credit
[IP Geolocation by DB-IP](https://db-ip.com). Each answer names its `source` and carries an
`attribution` object. Blocklist results pass on third-party data under those providers' own terms.
Full terms: <https://hackmyip.com/terms>

## Privacy

This server stores nothing. It holds no session state, writes no logs of your queries,
and requires no identity. Each tool call is a stateless pass-through to
`https://hackmyip.com/api/*`.

---

## Run it yourself

```bash
git clone https://github.com/0xvibly/hackmyip-mcp
cd hackmyip-mcp
npm install
npm run dev          # local dev server at http://localhost:8787/mcp
npm run deploy       # deploy to your own Cloudflare account
```

Built with [`@modelcontextprotocol/server`](https://www.npmjs.com/package/@modelcontextprotocol/server)
and Cloudflare's [`agents`](https://www.npmjs.com/package/agents) `createMcpHandler` —
stateless, no Durable Objects, no database.

## Links

- Website — <https://hackmyip.com>
- API docs — <https://hackmyip.com/api-docs>
- Check your own IP and VPN in the browser — <https://hackmyip.com/vpn-test?utm_source=github&utm_medium=hackmyip-mcp>
- IP purity check (also `curl -sL hackmyip.com/check | sh`) — <https://hackmyip.com/ip-purity?utm_source=github&utm_medium=hackmyip-mcp>
- Browser tools (VPN leak tests, fingerprinting) — <https://hackmyip.com/tools>

## Changelog

### 2.0.0 (2026-12-16)

- **Removed `email_breach_check`** on 2026-12-16: the terms of its upstream breach data source do not
  allow it for us. hackmyip.com removes its email breach check too. There is no replacement tool;
  `tools/list` now returns 15 tools.
- Added `ip_purity`: network type, DNS blocklists, a CGNAT hint and a verdict for an IP.
- Added a `_web` link (the matching hackmyip.com page) to tool answers, and the terms of use to `server_info`.
- Added the npm stdio bridge, `npx -y hackmyip-mcp`.
- These additions were prepared as 1.1.0, which was never released. The removal of a tool is a breaking
  change from 1.0.1 (the last deployed version), hence 2.0.0.

## License

MIT
