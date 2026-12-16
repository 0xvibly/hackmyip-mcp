import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { API_BASE, DOCS_URL, RATE_LIMIT, callApi, type ApiResult } from "./api";

const SERVER_VERSION = "1.1.0";

type ToolResult = {
  content: { type: "text"; text: string }[];
  isError?: boolean;
};

function text(value: unknown): ToolResult {
  return {
    content: [
      {
        type: "text",
        text: typeof value === "string" ? value : JSON.stringify(value, null, 2)
      }
    ]
  };
}

function fail(message: string): ToolResult {
  return { content: [{ type: "text", text: message }], isError: true };
}

/**
 * Hand the API's JSON straight to the agent. On failure return the upstream
 * error verbatim plus enough context for the agent to decide what to do next.
 */
/** The hackmyip.com page that shows the same check, tagged utm_source=mcp so those visits can be counted. */
export function webLink(tool: string, path: string): string {
  return "https://hackmyip.com" + path + (path.includes("?") ? "&" : "?") + "utm_source=mcp&utm_medium=" + encodeURIComponent(tool);
}

function respond(result: ApiResult, note?: string, web?: string): ToolResult {
  if (!result.ok) {
    return fail(
      `HackMyIP API error: ${result.error ?? "unknown error"}` +
        (result.body ? `\n\nRaw response:\n${JSON.stringify(result.body, null, 2)}` : "")
    );
  }
  const extra: Record<string, unknown> = {};
  if (note) extra._note = note;
  if (web) extra._web = web;
  const payload = Object.keys(extra).length
    ? { ...(result.body as Record<string, unknown>), ...extra }
    : result.body;
  return text(payload);
}

/**
 * Title + MCP tool annotations for a read-only tool. Every tool here only reads:
 * each one is a GET (or, for bulk_ip_lookup, a lookup POST) to the public
 * HackMyIP API, and nothing is stored or changed anywhere. `openWorld` is true
 * when the tool reaches outside data (IP registries, DNS, WHOIS/RDAP, DNSBLs,
 * breach data, or a third-party host); false only for server_info, which
 * describes this server itself.
 *
 * The Claude Connectors Directory and the ChatGPT apps directory require a
 * `title` and `readOnlyHint` / `destructiveHint` on every tool.
 */
function readOnlyTool(title: string, openWorld = true) {
  return {
    title,
    annotations: {
      title,
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: openWorld
    }
  };
}

const IPV4_OR_IPV6 =
  /^(?:(?:\d{1,3}\.){3}\d{1,3}|[0-9a-fA-F:]{2,45})$/;

const ipSchema = z
  .string()
  .trim()
  .regex(IPV4_OR_IPV6, "Must look like an IPv4 (8.8.8.8) or IPv6 (2001:4860:4860::8888) address");

const domainSchema = z
  .string()
  .trim()
  .min(3)
  .max(253)
  .regex(/^[a-zA-Z0-9._-]+$/, "Must be a bare domain name such as github.com — no scheme, no path");

/**
 * Register every HackMyIP tool on a fresh MCP server instance.
 *
 * @param server   the per-request MCP server
 * @param clientIp public IP the MCP request itself arrived from, when known
 */
export function registerTools(server: McpServer, clientIp: string | null): void {
  // ---------------------------------------------------------------- meta ---
  server.registerTool(
    "server_info",
    {
      ...readOnlyTool("About this MCP server", false),
      description:
        "Describe this MCP server: what it wraps, the fact that it is completely free with no API key, no signup and no auth, the fair-use rate limit, the full tool list, and links to hackmyip.com and its API docs. Call this when the user asks what this server can do, whether it costs anything, or where the data comes from.",
      inputSchema: {}
    },
    async () => {
      const live = await callApi("/api/lookup?ip=8.8.8.8");
      return text({
        name: "hackmyip-mcp",
        version: SERVER_VERSION,
        tagline: "The no-key IP intelligence MCP — paste one URL, no signup.",
        upstream_api: API_BASE,
        api_docs: DOCS_URL,
        website: "https://hackmyip.com",
        source: "https://github.com/0xvibly/hackmyip-mcp",
        license: "MIT",
        auth: {
          api_key_required: false,
          signup_required: false,
          oauth_required: false,
          cost: "free"
        },
        fair_use: {
          rate_limit: RATE_LIMIT,
          scope: "per client IP, resets every 60 seconds",
          on_limit:
            "Tools return the upstream 429 message. Back off and retry — there is no paid tier to upgrade to.",
          guidance:
            "Prefer bulk_ip_lookup over looping ip_lookup when checking many addresses."
        },
        terms:
          "Free for commercial use: just link back to https://hackmyip.com. Lookups of other IPs use DB-IP Lite (CC BY 4.0): wherever you show those results, credit 'IP Geolocation by DB-IP' with a link to https://db-ip.com (each answer carries source and attribution). Breach and blocklist results pass on third-party data under those providers' own terms. Full terms: https://hackmyip.com/terms",
        data_handling:
          "This server stores nothing. Every tool is a stateless pass-through to the public hackmyip.com API and returns its JSON unchanged, plus a _web link to the matching hackmyip.com page.",
        upstream_reachable: live.ok,
        tools: [
          "my_ip — public IP + geo + ISP/ASN + VPN classification for the caller's own connection",
          "ip_lookup — geolocation, ISP, ASN and org for any IPv4/IPv6",
          "bulk_ip_lookup — up to 50 IPs in one request",
          "vpn_proxy_check — hosting/datacenter, proxy and mobile-carrier classification",
          "ip_purity — is this IP clean: network type, DNS blocklists, CGNAT hint and a verdict (flagged / mixed / clean / partial)",
          "asn_lookup — ASN details by IP, AS number or organization name",
          "reverse_dns — PTR hostname for an IP",
          "dns_lookup — A/AAAA/MX/NS/TXT/CNAME/SOA/SRV/CAA/PTR records",
          "whois_domain — RDAP registration data (registrar, dates, nameservers, status)",
          "ip_blacklist_check — 12 major spam/abuse DNSBLs",
          "email_breach_check — XposedOrNot breach database",
          "email_auth_check — MX, SPF and DMARC posture for a domain",
          "security_headers_check — graded HTTP security header audit",
          "port_scan — real server-side TCP connect scan",
          "site_status_check — is a site up or down, with status code and latency",
          "server_info — this description"
        ]
      });
    }
  );

  // ------------------------------------------------------------ ip intel ---
  server.registerTool(
    "my_ip",
    {
      ...readOnlyTool("My IP address"),
      description:
        "Get the public IP address of the machine that opened this MCP connection, enriched with city/country, coordinates, timezone, ISP, ASN and hosting/proxy classification. Use this for 'what is my IP', 'where does the internet think I am', or a quick sanity check that a VPN is actually routing traffic. Note: this reflects the IP the MCP request arrived from, so if the client sits behind a corporate proxy or remote host, it reports that egress IP.",
      inputSchema: {}
    },
    async () => {
      if (!clientIp) {
        return fail(
          "Could not determine the IP this MCP request came from (no CF-Connecting-IP header). " +
            "This usually means the request was proxied by something that strips it. " +
            "Use ip_lookup with an explicit address instead, or run `curl https://hackmyip.com/api/ip` from the machine in question."
        );
      }
      const result = await callApi(`/api/lookup?ip=${encodeURIComponent(clientIp)}`);
      return respond(
        result,
        "This is the public IP that the MCP request reached hackmyip.com from — i.e. the egress IP of the machine or network running the MCP client. To test the user's own browser for VPN, WebRTC and IPv6 leaks, send them to _web.",
        webLink("my_ip", "/vpn-test")
      );
    }
  );

  server.registerTool(
    "ip_lookup",
    {
      ...readOnlyTool("IP address lookup"),
      description:
        "Look up geolocation (city, region, country, lat/lon, estimated time zone) plus ISP, ASN, organization and AS name for any public IPv4 or IPv6 address (DB-IP Lite data, CC BY 4.0: credit IP Geolocation by DB-IP when you show it; no postal codes). The workhorse tool for 'where is this IP', triaging a log entry, or identifying who owns an address.",
      inputSchema: {
        ip: ipSchema.describe("Public IPv4 or IPv6 address, e.g. 8.8.8.8 or 2001:4860:4860::8888")
      }
    },
    async ({ ip }) => respond(await callApi(`/api/v1/ip/${encodeURIComponent(ip)}`), undefined, webLink("ip_lookup", "/lookup"))
  );

  server.registerTool(
    "bulk_ip_lookup",
    {
      ...readOnlyTool("Bulk IP lookup"),
      description:
        "Look up country, city, ISP, organization and coordinates for up to 50 IP addresses in a single request. Much faster and far kinder to the rate limit than calling ip_lookup in a loop — always prefer this when you have more than a couple of addresses (e.g. a list from access logs or a firewall export).",
      inputSchema: {
        ips: z
          .array(ipSchema)
          .min(1)
          .max(50)
          .describe("Array of 1-50 public IPv4/IPv6 addresses")
      }
    },
    async ({ ips }) =>
      respond(await callApi("/api/bulk", { method: "POST", body: { ips } }), undefined, webLink("bulk_ip_lookup", "/bulk-lookup"))
  );

  server.registerTool(
    "vpn_proxy_check",
    {
      ...readOnlyTool("VPN / proxy / datacenter check"),
      description:
        "Classify an IP as hosting/datacenter, open proxy, or mobile-carrier, alongside its geolocation and network owner. Use it to decide whether traffic is likely a VPN, a cloud server or a real residential/mobile user — for fraud triage, abuse review, or checking whether your own VPN is being detected. Omit `ip` to check the connection this MCP request came from.",
      inputSchema: {
        ip: ipSchema
          .optional()
          .describe("IP to classify. Defaults to the IP this MCP request arrived from.")
      }
    },
    async ({ ip }) => {
      const target = ip ?? clientIp;
      if (!target) {
        return fail(
          "No IP supplied and the caller's IP could not be determined from the request. Pass an explicit `ip`."
        );
      }
      const result = await callApi(`/api/lookup?ip=${encodeURIComponent(target)}`);
      return respond(
        result,
        "privacy.hosting = hosting/datacenter network, privacy.proxy = VPN or proxy provider, privacy.mobile = mobile carrier, all estimated by HackMyIP from the network (AS number and name) against its own lists, not from a proxy database. A false on all three suggests a residential connection; a new or small VPN can be missed.",
        webLink("vpn_proxy_check", "/vpn-test")
      );
    }
  );

  server.registerTool(
    "ip_purity",
    {
      ...readOnlyTool("IP purity check"),
      description:
        "Is this IP clean? Returns the network type (isp, mobile, hosting or vpn, estimated from the AS number and name), the DNS blocklist lookups of ip_blacklist_check (IPv4), a CGNAT hint and a verdict: flagged (on a blocklist), mixed (a hosting or VPN network), clean (an ISP or mobile network on no blocklist) or partial (no blocklist answered). Use it for 'is my IP clean / flagged / residential', or before trusting an address. Omit `ip` to check the connection this MCP request came from. It does not test whether a particular AI, streaming or payment site accepts the address.",
      inputSchema: {
        ip: ipSchema
          .optional()
          .describe("IP to check. Defaults to the IP this MCP request arrived from.")
      }
    },
    async ({ ip }) => {
      const target = ip ?? clientIp;
      if (!target) {
        return fail("No IP supplied and the caller's IP could not be determined from the request. Pass an explicit `ip`.");
      }
      // Always pass ?ip=: without it the API would check this MCP server's own egress address.
      return respond(
        await callApi(`/api/purity?ip=${encodeURIComponent(target)}`),
        "The rules for each line are at https://hackmyip.com/ip-purity#how. In a terminal the same check is: curl -sL hackmyip.com/check | sh",
        webLink("ip_purity", "/ip-purity")
      );
    }
  );

  server.registerTool(
    "asn_lookup",
    {
      ...readOnlyTool("ASN lookup"),
      description:
        "Resolve an Autonomous System by IP address, AS number, or organization name. Returns the AS number, network name, holder, description, RIR and whether the AS is currently announced. Use it to answer 'which network is this IP on', 'who is AS15169', or to find the ASNs belonging to a company.",
      inputSchema: {
        query: z
          .string()
          .trim()
          .min(1)
          .max(100)
          .describe("An IP (8.8.8.8), an AS number (AS15169 or 15169), or an org name (google)")
      }
    },
    async ({ query }) => respond(await callApi(`/api/asn?q=${encodeURIComponent(query)}`), undefined, webLink("asn_lookup", "/asn"))
  );

  server.registerTool(
    "reverse_dns",
    {
      ...readOnlyTool("Reverse DNS (PTR) lookup"),
      description:
        "Get the PTR hostname for an IPv4 or IPv6 address. Useful for identifying mail servers, confirming that a crawler really belongs to the bot it claims to be, or adding a human-readable name to a raw log IP.",
      inputSchema: {
        ip: ipSchema.describe("IPv4 or IPv6 address to reverse-resolve")
      }
    },
    async ({ ip }) => respond(await callApi(`/api/rdns?ip=${encodeURIComponent(ip)}`), undefined, webLink("reverse_dns", "/rdns"))
  );

  // ----------------------------------------------------------- dns/whois ---
  server.registerTool(
    "dns_lookup",
    {
      ...readOnlyTool("DNS record lookup"),
      description:
        "Query live DNS records for a domain over public resolvers. Supports A, AAAA, CNAME, MX, NS, TXT, SOA, SRV, CAA and PTR. Use it to verify a deployment's DNS, inspect MX/SPF/DKIM/DMARC TXT records, check nameserver delegation, or confirm propagation after a change.",
      inputSchema: {
        domain: domainSchema.describe("Domain name, e.g. github.com"),
        type: z
          .enum(["A", "AAAA", "CNAME", "MX", "NS", "TXT", "SOA", "SRV", "CAA", "PTR"])
          .optional()
          .describe("Record type. Defaults to A.")
      }
    },
    async ({ domain, type }) => {
      const qs = type ? `?type=${encodeURIComponent(type)}` : "";
      return respond(await callApi(`/api/v1/dns/${encodeURIComponent(domain)}${qs}`), undefined, webLink("dns_lookup", "/dns"));
    }
  );

  server.registerTool(
    "whois_domain",
    {
      ...readOnlyTool("WHOIS / RDAP domain lookup"),
      description:
        "Fetch registration data for a domain via RDAP: registrar, creation/expiration/last-updated dates, nameservers and EPP status codes. Use it to check domain age (a common trust signal), see when a domain expires, or find who it is registered through. Note that RDAP is a third-party registry service and can be temporarily unavailable — a failure here is upstream, not a bad query.",
      inputSchema: {
        domain: domainSchema.describe("Domain name, e.g. github.com")
      }
    },
    async ({ domain }) =>
      respond(await callApi(`/api/v1/whois/${encodeURIComponent(domain)}`), undefined, webLink("whois_domain", "/whois"))
  );

  // ------------------------------------------------------------ security ---
  server.registerTool(
    "ip_blacklist_check",
    {
      ...readOnlyTool("IP blacklist (DNSBL) check"),
      description:
        "Check an IPv4 address against 12 major spam and abuse blacklists (Spamhaus ZEN, Barracuda, SpamCop, UCEPROTECT and others) with a per-list LISTED / CLEAN / unavailable breakdown. Run this before sending bulk email from a new IP, or when mail is being rejected. Lists that refuse public queries are reported as 'unavailable' rather than falsely clean, so read total_checked alongside listed_count.",
      inputSchema: {
        ip: ipSchema.describe("IPv4 address to check (DNSBLs are IPv4-only in practice)")
      }
    },
    async ({ ip }) => respond(await callApi(`/api/blacklist?ip=${encodeURIComponent(ip)}`), undefined, webLink("ip_blacklist_check", "/blacklist"))
  );

  server.registerTool(
    "email_breach_check",
    {
      ...readOnlyTool("Email breach check"),
      description:
        "Check whether an email address appears in known data breaches, using the XposedOrNot breach database. Returns the number of breaches and the named services involved. Free alternative to paid breach-lookup APIs. The address is partially masked in the response.",
      inputSchema: {
        email: z
          .string()
          .trim()
          .email()
          .describe("Email address to check, e.g. someone@example.com")
      }
    },
    async ({ email }) => respond(await callApi(`/api/breach?email=${encodeURIComponent(email)}`), undefined, webLink("email_breach_check", "/breach"))
  );

  server.registerTool(
    "email_auth_check",
    {
      ...readOnlyTool("Email authentication (MX / SPF / DMARC) check"),
      description:
        "Audit a domain's email authentication setup: MX records, SPF record and DMARC policy, with a pass/warn/fail verdict per mechanism and an overall grade. Use it when diagnosing deliverability, hardening a domain against spoofing, or reviewing a vendor's email posture.",
      inputSchema: {
        domain: domainSchema.describe("Domain to audit, e.g. github.com")
      }
    },
    async ({ domain }) =>
      respond(await callApi(`/api/email-auth?domain=${encodeURIComponent(domain)}`), undefined, webLink("email_auth_check", "/email-auth"))
  );

  server.registerTool(
    "security_headers_check",
    {
      ...readOnlyTool("HTTP security headers audit"),
      description:
        "Fetch a site and grade its HTTP security headers (A-F): CSP, HSTS, X-Frame-Options, X-Content-Type-Options, Referrer-Policy, Permissions-Policy, plus information-leak headers like Server and X-Powered-By. Each check comes back with the actual header value and an explanation. Use it for a quick security review of your own site or a third party's. Rate limited to 20 requests/minute.",
      inputSchema: {
        url: z
          .string()
          .trim()
          .min(3)
          .max(2000)
          .describe("Site to analyze. Scheme optional — https is assumed. e.g. example.com")
      }
    },
    async ({ url }) =>
      respond(await callApi(`/api/security-headers?url=${encodeURIComponent(url)}`, { timeoutMs: 30_000 }), undefined, webLink("security_headers_check", "/security-headers"))
  );

  server.registerTool(
    "port_scan",
    {
      ...readOnlyTool("TCP port scan"),
      description:
        "Run a real server-side TCP connect scan against a public host. Each port comes back as open (handshake completed), closed (refused/reset), filtered (no response, likely firewalled) or blocked (Cloudflare blocks outbound to that port, e.g. 25/SMTP). With no `ports` argument a curated common-port catalog is scanned. Private, reserved and internal addresses are rejected. Only scan hosts you are authorized to test. Rate limited to 20 requests/minute and can take 20+ seconds.",
      inputSchema: {
        host: z
          .string()
          .trim()
          .min(1)
          .max(253)
          .describe("Public hostname or IP to scan, e.g. example.com. Required — do not scan third parties without permission."),
        ports: z
          .string()
          .trim()
          .regex(/^\d{1,5}(,\d{1,5})*$/, "Comma-separated port numbers, e.g. 22,80,443")
          .optional()
          .describe("Optional comma-separated port list. Omit to scan the common-port catalog.")
      }
    },
    async ({ host, ports }) => {
      const qs = new URLSearchParams({ host });
      if (ports) qs.set("ports", ports);
      return respond(
        await callApi(`/api/ports?${qs.toString()}`, { timeoutMs: 45_000 })
      );
    }
  );

  server.registerTool(
    "site_status_check",
    {
      ...readOnlyTool("Is a site up or down"),
      description:
        "Check whether a site is reachable from Cloudflare's network. Returns an up/down boolean, HTTP status code, response time in milliseconds, and the server / content-type headers. Use it to confirm an outage is real rather than local, or to verify a deployment is serving.",
      inputSchema: {
        url: z
          .string()
          .trim()
          .min(3)
          .max(2000)
          .describe("URL or bare domain to check, e.g. example.com or https://example.com/health")
      }
    },
    async ({ url }) =>
      respond(await callApi(`/api/down?url=${encodeURIComponent(url)}`, { timeoutMs: 30_000 }), undefined, webLink("site_status_check", "/down"))
  );
}
