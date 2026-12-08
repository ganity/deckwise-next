import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { access, copyFile, mkdir, readFile, readdir, rename, rm, rmdir, symlink, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';

const launcherSource = join(import.meta.dirname, 'desktop-launcher.rs');

export async function packageInstaller({ dir, temp, unpacked, native, name, label, updateLabel, updater, run }) {
  const buildLauncher = (path, args = []) => run('rustc', ['--edition', '2021', '-C', 'opt-level=s', '-C', 'strip=symbols',
    ...args, launcherSource, '-o', path], temp);

  if (process.platform === 'darwin') {
    const appName = name + '.app';
    const imageRoot = join(temp, 'image');
    const app = join(imageRoot, appName);
    const resources = join(app, 'Contents', 'Resources');
    const launcher = 'DeckWiseLauncher';
    await mkdir(imageRoot);
    await rename(join(native, appName), app);
    await mkdir(resources, { recursive: true });
    await rename(dir, join(resources, 'deckwise'));
    buildLauncher(join(app, 'Contents', 'MacOS', launcher));
    run('/usr/libexec/PlistBuddy', ['-c', `Set :CFBundleExecutable ${launcher}`, join(app, 'Contents', 'Info.plist')], temp);
    // The old main executable is now a helper and must no longer seal the original Info.plist.
    run('codesign', ['--force', '--sign', '-', '--preserve-metadata=entitlements', join(app, 'Contents', 'MacOS', 'DeckWiseNext')], temp);
    run('codesign', ['--force', '--sign', '-', app], temp);
    await symlink('/Applications', join(imageRoot, 'Applications'));

    const artifact = label + '.dmg';
    run('hdiutil', ['create', '-srcfolder', imageRoot, '-volname', name, '-fs', 'HFS+', '-format', 'UDZO', join(temp, artifact)], temp);
    const mount = join(unpacked, 'mount');
    const installed = join(unpacked, appName);
    await mkdir(mount);
    run('hdiutil', ['attach', '-readonly', '-nobrowse', '-mountpoint', mount, join(temp, artifact)], temp);
    try {
      run('ditto', [join(mount, appName), installed], temp);
    } finally {
      run('hdiutil', ['detach', mount], temp);
    }
    run('codesign', ['--verify', '--deep', '--strict', installed], temp);
    const icon = execFileSync('/usr/libexec/PlistBuddy', ['-c', 'Print :CFBundleIconFile',
      join(installed, 'Contents', 'Info.plist')], { encoding: 'utf8' }).trim();
    assert.equal(icon, 'AppIcon');
    await access(join(installed, 'Contents', 'Resources', icon + '.icns'));
    run(join(installed, 'Contents', 'MacOS', launcher), ['--smoke'], unpacked);
    const updateArchive = updateLabel + '.tar.gz';
    run('tar', ['-czf', join(temp, updateArchive), '-C', imageRoot, appName], temp,
      { ...process.env, COPYFILE_DISABLE: '1' });
    return [artifact, updateArchive];
  }

  const launcher = name + '.exe';
  assert.equal(process.arch, 'x64', 'The bundled WebView2 loader is for Windows x64');
  const sdkVersion = '1.0.4370.26';
  const sdk = join(temp, 'webview2.nupkg');
  run('curl.exe', ['--fail', '--location', '--retry', '3', '--output', sdk,
    `https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/${sdkVersion}/microsoft.web.webview2.${sdkVersion}.nupkg`], temp);
  assert.equal(createHash('sha256').update(await readFile(sdk)).digest('hex'),
    '1c0dacac84b70109b3fd42f90c53a0ba942abc3a87590d7a4e0ccd86e4a06cf4', 'WebView2 SDK checksum mismatch');
  run('tar.exe', ['-xf', sdk, 'build/native/x64/WebView2Loader.dll', 'lib/net462/Microsoft.Web.WebView2.Core.dll',
    'lib/net462/Microsoft.Web.WebView2.WinForms.dll'], temp);
  await copyFile(join(temp, 'build/native/x64/WebView2Loader.dll'), join(dir, 'desktop/WebView2Loader.dll'));
  const { key, sha256 } = JSON.parse(await readFile(join(import.meta.dirname, 'webview2-runtime.json'), 'utf8'));
  const url = new URL(key, updater?.url ?? 'https://trainwise.oss-cn-beijing.aliyuncs.com/deckwise-next/');
  assert.equal(url.protocol, 'https:');
  await writeFile(join(dir, 'webview2-runtime.json'), JSON.stringify({ url: url.href, sha256 }));
  await copyFile(join(import.meta.dirname, 'ensure-webview2.ps1'), join(dir, 'ensure-webview2.ps1'));
  const programFilesX86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  const sdkBin = join(programFilesX86, 'Windows Kits', '10', 'bin');
  const sdkVersions = existsSync(sdkBin) ? await readdir(sdkBin) : [];
  const rc = sdkVersions.sort().reverse().map(version => join(sdkBin, version, 'x64', 'rc.exe')).find(existsSync) || 'rc.exe';
  // NSH creates this ICO from the same PNG used for the macOS bundle.
  const icon = join(temp, 'app.ico');
  await copyFile(join(dir, 'desktop', 'nsh', 'icon.ico'), icon);
  await writeFile(join(temp, 'launcher.rc'), '1 ICON "app.ico"\n');
  run(rc, ['/nologo', '/fo', 'launcher.res', 'launcher.rc'], temp);
  buildLauncher(join(dir, launcher), ['-C', `link-arg=${join(temp, 'launcher.res')}`]);
  if (updater) {
    const updaterSource = join(import.meta.dirname, 'windows-updater');
    const target = join(temp, 'updater-build');
    run('cargo', ['build', '--release', '--locked', '--manifest-path', join(updaterSource, 'Cargo.toml'), '--target-dir', target], temp);
    await copyFile(join(target, 'release', 'deckwise-update.exe'), join(dir, 'DeckWiseUpdate.exe'));
    await copyFile(join(import.meta.dirname, 'windows-update.mjs'), join(dir, 'windows-update.mjs'));
  }
  const updateArchive = updateLabel + '.zip';
  const sevenZipPath = join(process.env.ProgramFiles || 'C:\\Program Files', '7-Zip', '7z.exe');
  const sevenZip = existsSync(sevenZipPath) ? sevenZipPath : '7z';
  run(sevenZip, ['a', '-tzip', updateArchive, basename(dir)], temp);
  const artifact = label + '-Setup.exe';
  const nsis = join(programFilesX86, 'NSIS', 'makensis.exe');
  run(existsSync(nsis) ? nsis : 'makensis.exe', ['-WX', `-DPAYLOAD=${dir}`, `-DOUTPUT=${join(temp, artifact)}`,
    `-DICON=${icon}`, join(import.meta.dirname, 'desktop-installer.nsi')], temp);

  if (process.env.GITHUB_ACTIONS === 'true') {
    // The hosted runner is disposable. A local package build leaves the user's installation alone.
    const installed = join(process.env.LOCALAPPDATA, 'Programs', name);
    const uninstaller = join(installed, 'Uninstall.exe');
    assert(!existsSync(installed), `Installer smoke test needs an empty destination: ${installed}`);
    run(join(temp, artifact), ['/S'], unpacked);
    try {
      const app = join(installed, 'app');
      run('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass', '-File',
        join(import.meta.dirname, 'test-packaged-webview2.ps1'), app, join(temp, 'lib/net462')], unpacked);
      run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File',
        join(import.meta.dirname, 'test-windows-icons.ps1'), join(temp, artifact), uninstaller,
        join(app, launcher), join(app, 'desktop', launcher)], unpacked);
      run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `
        $ErrorActionPreference = 'Stop'
        $shell = New-Object -ComObject WScript.Shell
        $app = Join-Path $env:LOCALAPPDATA 'Programs\\DeckWise Next\\app'
        foreach ($folder in @('Programs', 'DesktopDirectory')) {
          $path = Join-Path ([Environment]::GetFolderPath($folder)) 'DeckWise Next.lnk'
          if (!(Test-Path -LiteralPath $path)) { throw "Missing shortcut: $path" }
          $shortcut = $shell.CreateShortcut($path)
          if ($shortcut.TargetPath -ne (Join-Path $app 'DeckWise Next.exe') -or $shortcut.WorkingDirectory -ne $app) {
            throw "Incorrect shortcut target or working directory: $path"
          }
        }
      `], unpacked);
      run('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass', '-File',
        join(import.meta.dirname, 'test-windows-reopen.ps1'), join(app, launcher)], unpacked);
      run(join(app, launcher), ['--smoke'], unpacked);
    } finally {
      // NSIS requires the last _?= argument to be unquoted and uses it to wait for uninstall in-place.
      execFileSync(uninstaller, ['/S', `_?=${installed}`], {
        argv0: `"${uninstaller}"`, windowsVerbatimArguments: true, stdio: 'inherit',
      });
      assert(!existsSync(join(installed, 'app')), 'Uninstaller left the application installed');
      run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `
        foreach ($folder in @('Programs', 'DesktopDirectory')) {
          $path = Join-Path ([Environment]::GetFolderPath($folder)) 'DeckWise Next.lnk'
          if (Test-Path -LiteralPath $path) { throw "Uninstaller left shortcut: $path" }
        }
      `], unpacked);
      await rm(uninstaller, { force: true });
      if (existsSync(installed)) await rmdir(installed);
    }
  } else {
    run(join(dir, launcher), ['--smoke'], unpacked);
  }
  return [artifact, updateArchive];
}
