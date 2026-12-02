import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import test from 'node:test';
import { bundledMcpServer } from './bundled-mcp.mjs';
import { BUILTIN_MCP_CATALOG } from './domain.mjs';

test('Bun launches the shipped npx templates and preserves custom commands', { skip: !process.versions.bun }, () => {
  for (const entry of BUILTIN_MCP_CATALOG.servers.filter(server => server.command === 'npx')) {
    const args = entry.args.map(arg => arg.replace(/\$\{\w+\}/g, '/example workspace'));
    const server = { ...entry, args };
    assert.deepEqual(bundledMcpServer(server), { ...server, command: process.execPath, args: ['x', '--bun', ...args.slice(1)] });
    const custom = { ...server, args: ['-y', 'another-package'] };
    assert.equal(bundledMcpServer(custom), custom);
  }
});

test('a busy Bun PPTX process is stopped when it exceeds its memory budget', { skip: !process.versions.bun }, () => {
  const guard = join(import.meta.dirname, '../.tools/business/pptx-worker/pptx-memory-guard.mjs');
  const result = spawnSync(process.execPath, ['--max-old-space-size=96', '--preload', guard, '-e',
    'const bytes = Buffer.alloc(144 * 1024 * 1024, 1); const end = Date.now() + 5000; while (Date.now() < end) bytes[0]++;'],
    { timeout: 8000, encoding: 'utf8' });
  assert.ifError(result.error);
  assert.match(result.stderr, /PPTX_MEMORY_LIMIT/);
  assert.ok(result.signal || result.status !== 0);
});
