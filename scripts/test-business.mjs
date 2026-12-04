import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const files = Array.from(new Bun.Glob('backend/*.test.mjs').scanSync({ cwd: root }))
  .sort()
  .map(path => `./${path.replaceAll('\\', '/')}`);
if (!files.length) throw new Error('No business test files found');

const runner = Bun.spawn([process.execPath, 'test', '--isolate', '--timeout', '150000', ...files, ...process.argv.slice(2)], {
  cwd: root,
  stdout: 'inherit',
  stderr: 'inherit',
});
process.exitCode = await runner.exited;
