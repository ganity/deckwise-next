import { once } from 'node:events';
import { writeSync } from 'node:fs';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';

function checkPeak(limitKiB) {
  if (process.resourceUsage().maxRSS <= limitKiB) return;
  writeSync(2, 'PPTX_MEMORY_LIMIT: worker exceeded the configured memory budget\n');
  process.kill(process.pid, 'SIGKILL');
}

if (!isMainThread) {
  setInterval(() => checkPeak(workerData), 50);
  parentPort.postMessage('ready');
} else if (process.versions.bun) {
  // Bun accepts the exporter's V8 flag without enforcing it. Watch peak RSS even while parsing blocks JS.
  const flag = process.execArgv.find(arg => /^--max-old-space-size=\d+$/.test(arg));
  if (flag) {
    const limitKiB = Number(flag.split('=')[1]) * 1024;
    const monitor = new Worker(new URL(import.meta.url), { workerData: limitKiB });
    await once(monitor, 'message');
    monitor.unref();
    process.once('exit', () => checkPeak(limitKiB));
  }
}
