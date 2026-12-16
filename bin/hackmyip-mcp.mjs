#!/usr/bin/env node
// hackmyip-mcp over stdio: a zero-dependency bridge for MCP clients that only start local (stdio) servers.
// Each JSON-RPC message read from stdin is POSTed to the remote server https://hackmyip.com/mcp (stateless
// Streamable HTTP, no key), and every JSON-RPC message in the answer (plain JSON or an SSE stream) is written
// to stdout, one per line. Nothing else runs and nothing is stored. Node 18+ (built-in fetch).
//
//   npx -y hackmyip-mcp
//
// HACKMYIP_MCP_URL overrides the endpoint (https only), e.g. the staging mirror.
import { createInterface } from 'node:readline';

const URL_ = process.env.HACKMYIP_MCP_URL || 'https://hackmyip.com/mcp';
if (!/^https:\/\//.test(URL_)) {
  process.stderr.write('hackmyip-mcp: HACKMYIP_MCP_URL must be an https:// URL\n');
  process.exit(2);
}
const UA = 'hackmyip-mcp-stdio/2.0.0 (+https://github.com/0xvibly/hackmyip-mcp)';
let protocolVersion = null;

function write(msg) {
  process.stdout.write(JSON.stringify(msg) + '\n');
}

function errorFor(msg, message) {
  if (msg && msg.id !== undefined && msg.id !== null) write({ jsonrpc: '2.0', id: msg.id, error: { code: -32603, message } });
}

async function forward(msg) {
  let res;
  try {
    res = await fetch(URL_, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'user-agent': UA,
        ...(protocolVersion ? { 'mcp-protocol-version': protocolVersion } : {}),
      },
      body: JSON.stringify(msg),
      signal: AbortSignal.timeout(60000),
    });
  } catch (e) {
    errorFor(msg, 'Could not reach ' + URL_ + ': ' + (e && e.message ? e.message : String(e)));
    return;
  }
  if (res.status === 202 || res.status === 204) return; // a notification: no answer
  const type = res.headers.get('content-type') || '';
  const body = await res.text();
  const out = [];
  if (type.includes('text/event-stream')) {
    for (const block of body.split(/\r?\n\r?\n/)) {
      const data = block.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trimStart()).join('\n');
      if (data) { try { out.push(JSON.parse(data)); } catch (e) { /* not JSON: skip */ } }
    }
  } else if (body) {
    try { const j = JSON.parse(body); out.push(...(Array.isArray(j) ? j : [j])); } catch (e) { /* handled below */ }
  }
  if (!out.length) {
    errorFor(msg, 'hackmyip.com/mcp answered HTTP ' + res.status + ' with no JSON-RPC message');
    return;
  }
  for (const m of out) {
    if (m && m.result && m.result.protocolVersion && msg && msg.method === 'initialize') protocolVersion = m.result.protocolVersion;
    write(m);
  }
}

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
let queue = Promise.resolve();
rl.on('line', (line) => {
  const t = line.trim();
  if (!t) return;
  let msg;
  try { msg = JSON.parse(t); } catch (e) {
    write({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
    return;
  }
  // Keep answers in request order (initialize must finish before the rest).
  queue = queue.then(() => forward(msg));
});
rl.on('close', () => { queue.then(() => process.exit(0)); });
