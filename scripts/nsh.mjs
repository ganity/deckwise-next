import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("../", import.meta.url));
const cache = resolve(root, ".tools/cache");
const temporary = resolve(root, ".tools/tmp");
await mkdir(cache, { recursive: true });
await mkdir(temporary, { recursive: true });
const args=process.argv.slice(2);
const hostTarget = process.platform === "win32" ? "windows" : process.platform === "darwin" ? "macos" : "linux";
if(args[0]==='run'&&!args.includes('--window-size')&&!args.some(arg=>arg.startsWith('--window-size='))){
 const target=args.find(arg=>arg.startsWith('--target='))?.slice(9)??(args.includes('--target')?args[args.indexOf('--target')+1]:hostTarget);
 if(['linux','macos','windows','gpui'].includes(target))args.push('--window-size','1200x800');
}
const executable = resolve(root, process.platform === "win32"
  ? ".tools/nsh-v0.8.0/nsh/bin/nsh.exe"
  : ".tools/nsh-v0.8.0/nsh/bin/nsh");
const child = spawn(executable, args, {
  cwd: root, stdio: "inherit",
  env: { ...process.env, NSH_CACHE: cache, XDG_CACHE_HOME: cache, XDG_DATA_HOME: resolve(root, ".tools/data"), XDG_CONFIG_HOME: resolve(root, ".tools/config"), TMPDIR: temporary },
});
child.once("error", (error) => { console.error(`NSH could not start: ${error.message}. Run npm run setup:nsh first.`); process.exitCode = 1; });
for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => child.kill(signal));
child.once("exit", (code) => { process.exitCode = code ?? 1; });
