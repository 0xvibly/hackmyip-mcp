#!/usr/bin/env node
// Network test for the stdio bridge (npm run test:stdio): initialize + tools/list through bin/hackmyip-mcp.mjs
// against the live endpoint (or HACKMYIP_MCP_URL). No tool is called, so no usage is counted.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';

const bin = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'hackmyip-mcp.mjs');
const p = spawn(process.execPath, [bin], { stdio: ['pipe', 'pipe', 'inherit'] });
let out = '';
p.stdout.on('data', (d) => { out += d; });
const send = (m) => p.stdin.write(JSON.stringify(m) + '\n');
send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'stdio-test', version: '0' } } });
send({ jsonrpc: '2.0', method: 'notifications/initialized' });
send({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
send({ jsonrpc: '2.0', id: 3, method: 'no/such/method', params: {} });
p.stdin.end('not json\n');
p.on('close', (code) => {
  const msgs = out.trim().split('\n').map((l) => JSON.parse(l));
  const byId = Object.fromEntries(msgs.filter((m) => m.id !== undefined).map((m) => [String(m.id), m]));
  const checks = [
    [code === 0, 'bridge exits 0 when stdin closes'],
    [byId['1'] && byId['1'].result && byId['1'].result.serverInfo && byId['1'].result.serverInfo.name === 'hackmyip', 'initialize answers with serverInfo hackmyip'],
    [byId['2'] && Array.isArray(byId['2'].result && byId['2'].result.tools) && byId['2'].result.tools.length >= 15, 'tools/list returns the tools'],
    [byId['3'] && byId['3'].error, 'an unknown method comes back as a JSON-RPC error'],
    [msgs.some((m) => m.id === null && m.error && m.error.code === -32700), 'a non-JSON line gets a parse error'],
    [!msgs.some((m) => m.method === 'notifications/initialized'), 'a notification gets no answer'],
  ];
  let failed = 0;
  for (const [ok, msg] of checks) { console.log((ok ? 'ok   ' : 'FAIL ') + msg); if (!ok) failed++; }
  process.exit(failed ? 1 : 0);
});
