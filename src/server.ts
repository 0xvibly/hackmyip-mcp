/**
 * hackmyip-mcp — the no-key IP intelligence MCP server.
 *
 * A stateless remote MCP server (Streamable HTTP) that exposes the free,
 * no-signup HackMyIP public API as agent tools. No API key, no OAuth, no
 * account: point any MCP client at https://hackmyip.com/mcp and go.
 */
import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { registerTools } from "./tools";
import { API_BASE, DOCS_URL, RATE_LIMIT } from "./api";

const MCP_ROUTE = "/mcp";

const ALLOWED_HOSTNAMES = [
  "hackmyip.com",
  "www.hackmyip.com",
  "hackmyip-mcp.shitcoinape.workers.dev",
  "hackmyip-mcp-staging.shitcoinape.workers.dev",
  "localhost",
  "127.0.0.1"
];

/**
 * Optional usage counter: a service binding to the owner's private stats
 * worker (entrypoint McpCount). One call per tools/call, after the answer is
 * sent (waitUntil), so it never slows or breaks a tool call. Counts only the
 * tool name, nothing about the caller. Absent binding = no counting.
 */
interface Env {
  RV?: { countMcp(site: string, tool: string): Promise<boolean> };
}

// The real tool names, read once from registerTools itself so the list can
// never drift. Only these are counted (a made-up name in a tools/call is not).
const TOOL_NAMES = new Set<string>();
registerTools(
  { registerTool: (name: string) => TOOL_NAMES.add(name) } as unknown as McpServer,
  null
);

/** Tool names in a JSON-RPC POST body (one message or a batch); [] when none. */
async function toolCalls(request: Request): Promise<string[]> {
  if (request.method !== "POST") return [];
  try {
    const raw = await request.clone().text();
    if (raw.length > 65536) return [];
    const body: unknown = JSON.parse(raw);
    const msgs = Array.isArray(body) ? body : [body];
    const names: string[] = [];
    for (const m of msgs.slice(0, 20)) {
      const msg = m as { method?: unknown; params?: { name?: unknown } } | null;
      const name = msg && msg.method === "tools/call" && msg.params ? msg.params.name : null;
      if (typeof name === "string" && TOOL_NAMES.has(name)) names.push(name);
    }
    return names;
  } catch {
    return [];
  }
}

const handler = createMcpHandler(
  (ctx) => {
    const server = new McpServer({
      name: "hackmyip",
      version: "1.0.1",
      title: "HackMyIP — free no-key IP intelligence"
    });

    // The IP the MCP request itself arrived from. Powers my_ip and the
    // no-argument form of vpn_proxy_check.
    const clientIp = ctx.requestInfo?.headers.get("cf-connecting-ip") ?? null;

    registerTools(server, clientIp);
    return server;
  },
  {
    route: MCP_ROUTE,
    // Open CORS: this server is deliberately public and unauthenticated.
    corsOptions: { origin: "*" },
    // The handler defaults to localhost/workers.dev only; the canonical
    // endpoint lives on a custom domain, so allow it explicitly.
    allowedHostnames: ALLOWED_HOSTNAMES,
    allowedOriginHostnames: "*"
  }
);

/** Small human/agent-readable landing payload for any non-MCP path. */
function info(status: number, extra?: Record<string, unknown>): Response {
  return Response.json(
    {
      name: "hackmyip-mcp",
      description:
        "The no-key IP intelligence MCP server. Streamable HTTP transport, no API key, no signup.",
      mcp_endpoint: "https://hackmyip.com/mcp",
      transport: "streamable-http",
      auth: "none",
      rate_limit: RATE_LIMIT,
      upstream_api: API_BASE,
      api_docs: DOCS_URL,
      source: "https://github.com/0xvibly/hackmyip-mcp",
      ...extra
    },
    {
      status,
      headers: {
        "access-control-allow-origin": "*",
        "cache-control": "public, max-age=300"
      }
    }
  );
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    // Discovery helper: /mcp/info and /.well-known/mcp describe the endpoint
    // without speaking JSON-RPC. Everything else on /mcp goes to the handler.
    if (url.pathname === "/.well-known/mcp" || url.pathname === "/mcp/info") {
      return info(200);
    }

    if (url.pathname === MCP_ROUTE) {
      const calls = env.RV ? await toolCalls(request) : [];
      const res = await handler(request, env, ctx);
      if (calls.length && env.RV) {
        const rv = env.RV;
        ctx.waitUntil(
          Promise.all(calls.map((t) => rv.countMcp("hackmyip.com", t))).catch(() => undefined)
        );
      }
      return res;
    }

    // The route pattern is hackmyip.com/mcp*, so anything else that lands here
    // is an unmatched path — 404 it rather than soft-serving a landing page.
    return info(404, {
      error: `No such path: ${url.pathname}. The MCP endpoint is ${MCP_ROUTE}.`
    });
  }
} satisfies ExportedHandler<Env>;
