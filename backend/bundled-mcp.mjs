import { BUILTIN_MCP_CATALOG } from './domain.mjs';

export function bundledMcpServer(server) {
  if (!process.versions.bun || server.transport !== 'stdio' || server.command !== 'npx') return server;
  const template = BUILTIN_MCP_CATALOG.servers.find(entry => entry.id === server.id && entry.command === 'npx');
  const args = server.args ?? [];
  if (!template || template.args.length !== args.length ||
      !template.args.every((arg, index) => arg === args[index] || /^\$\{\w+\}$/.test(arg))) return server;
  // bun x does its own install. --bun also handles executables with a Node shebang.
  return { ...server, command: process.execPath, args: ['x', '--bun', ...args.slice(1)] };
}
