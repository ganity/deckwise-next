import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { access, copyFile, mkdir, rename, rm, rmdir, symlink } from 'node:fs/promises';
import { basename, join } from 'node:path';

const launcherSource = join(import.meta.dirname, 'desktop-launcher.rs');

export async function packageInstaller({ dir, temp, unpacked, native, name, label, updateLabel, updater, run }) {
  const buildLauncher = path => run('rustc', ['--edition', '2021', '-C', 'opt-level=s', '-C', 'strip=symbols',
    launcherSource, '-o', path], temp);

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
    run(join(installed, 'Contents', 'MacOS', launcher), ['--smoke'], unpacked);
    const updateArchive = updateLabel + '.tar.gz';
    run('tar', ['-czf', join(temp, updateArchive), '-C', imageRoot, appName], temp,
      { ...process.env, COPYFILE_DISABLE: '1' });
    return [artifact, updateArchive];
  }

  const launcher = name + '.exe';
  buildLauncher(join(dir, launcher));
  if (updater) {
    const updaterSource = join(import.meta.dirname, 'windows-updater');
    const target = join(temp, 'updater-build');
    run('cargo', ['build', '--release', '--locked', '--manifest-path', join(updaterSource, 'Cargo.toml'), '--target-dir', target], temp);
    await copyFile(join(target, 'release', 'deckwise-update.exe'), join(dir, 'DeckWiseUpdate.exe'));
    await copyFile(join(import.meta.dirname, 'windows-update.mjs'), join(dir, 'windows-update.mjs'));
  }
  const updateArchive = updateLabel + '.zip';
  const sevenZip = join(process.env.ProgramFiles || 'C:\\Program Files', '7-Zip', '7z.exe');
  run(existsSync(sevenZip) ? sevenZip : '7z', ['a', '-tzip', updateArchive, basename(dir)], temp);
  const artifact = label + '-Setup.exe';
  const nsis = join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'NSIS', 'makensis.exe');
  run(existsSync(nsis) ? nsis : 'makensis.exe', ['-WX', '-NOCD', `-DPAYLOAD=${basename(dir)}`, `-DOUTPUT=${artifact}`,
    join(import.meta.dirname, 'desktop-installer.nsi')], temp);

  if (process.env.GITHUB_ACTIONS === 'true') {
    // The hosted runner is disposable. A local package build leaves the user's installation alone.
    const installed = join(process.env.LOCALAPPDATA, 'Programs', name);
    const uninstaller = join(installed, 'Uninstall.exe');
    assert(!existsSync(installed), `Installer smoke test needs an empty destination: ${installed}`);
    run(join(temp, artifact), ['/S'], unpacked);
    try {
      await access(join(process.env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs', name + '.lnk'));
      run(join(installed, 'app', launcher), ['--smoke'], unpacked);
    } finally {
      // NSIS requires the last _?= argument to be unquoted and uses it to wait for uninstall in-place.
      execFileSync(uninstaller, ['/S', `_?=${installed}`], {
        argv0: `"${uninstaller}"`, windowsVerbatimArguments: true, stdio: 'inherit',
      });
      assert(!existsSync(join(installed, 'app')), 'Uninstaller left the application installed');
      await rm(uninstaller, { force: true });
      if (existsSync(installed)) await rmdir(installed);
    }
  } else {
    run(join(dir, launcher), ['--smoke'], unpacked);
  }
  return [artifact, updateArchive];
}
