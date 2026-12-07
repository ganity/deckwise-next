import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';

const execute = promisify(execFile);
let windowsPickerOpen = false;

export function pickerJobs(pick, label) {
  let busy = false, selection;
  const run = async input => {
    if (busy) throw Error(`${label}已打开`);
    busy = true;
    try { return await pick(input); } finally { busy = false; }
  };
  return {
    pick: run,
    start(input) {
      if (busy) throw Error(`${label}已打开`);
      const job = { requestId: randomUUID(), pending: true };
      selection = job;
      void run(input).then(result => { job.result = result; }, error => { job.error = error; })
        .finally(() => { job.pending = false; });
      return { requestId: job.requestId };
    },
    status(requestId) {
      if (selection?.requestId !== requestId || !selection) throw Error(`${label}请求已失效，请重新选择`);
      if (selection.error) throw selection.error;
      return selection.pending ? { pending: true } : selection.result;
    },
  };
}

export async function pickLocalPaths({ folders = false, multiple = true } = {}, platform = process.platform, run = execute) {
  const title = folders ? '选择项目文件夹' : '添加附件';
  const options = { maxBuffer: 1024 * 1024, windowsHide: true };
  if (platform === 'linux') {
    const args = ['--file-selection', '--separator=\n', '--title='+title];
    if (folders) args.push('--directory');
    if (multiple) args.push('--multiple');
    try {
      const { stdout } = await run('zenity', args, options);
      return stdout.replace(/\n$/, '').split('\n').filter(Boolean);
    } catch (error) {
      if (error.code === 1) return [];
      throw error;
    }
  }
  if (platform === 'darwin') {
    const script = `const app = Application.currentApplication();
app.includeStandardAdditions = true;
try {
  const result = app.${folders?'chooseFolder':'chooseFile'}({ withPrompt: ${JSON.stringify(title)}, multipleSelectionsAllowed: ${multiple} });
  JSON.stringify([].concat(result).map(path=>path.toString()));
} catch (error) {
  if (error.errorNumber !== -128) throw error;
  '[]';
}`;
    const { stdout } = await run('/usr/bin/osascript', ['-l','JavaScript','-e',script], options);
    return JSON.parse(stdout);
  }
  if (platform === 'win32') {
    if (windowsPickerOpen) throw Error('文件选择器已打开');
    const script = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -ReferencedAssemblies System.Windows.Forms.dll -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Windows.Forms;

public sealed class DeckWisePickerOwner : IWin32Window {
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string className, string title);

    [DllImport("user32.dll")]
    private static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll")]
    private static extern uint GetWindowThreadProcessId(IntPtr window, out uint processId);

    [DllImport("user32.dll")]
    private static extern IntPtr GetLastActivePopup(IntPtr window);

    [DllImport("user32.dll")]
    private static extern bool IsWindowVisible(IntPtr window);

    [DllImport("user32.dll")]
    private static extern bool IsWindowEnabled(IntPtr window);

    public IntPtr Handle { get; private set; }

    private static bool CanOwnPicker(IntPtr window) {
        return IsWindowVisible(window) && IsWindowEnabled(window);
    }

    public static DeckWisePickerOwner Find() {
        // NSH's hidden host can have the same title as the main window.
        IntPtr main = IntPtr.Zero;
        do {
            main = FindWindowEx(IntPtr.Zero, main, "NshWindow", "DeckWise Next");
            if (main == IntPtr.Zero) return null;
        } while (!IsWindowVisible(main));

        IntPtr foreground = GetForegroundWindow();
        uint mainProcess, foregroundProcess;
        GetWindowThreadProcessId(main, out mainProcess);
        if (GetWindowThreadProcessId(foreground, out foregroundProcess) != 0 &&
            foregroundProcess == mainProcess && CanOwnPicker(foreground)) {
            return new DeckWisePickerOwner { Handle = foreground };
        }

        // A native NSH modal (such as New Project) is an owned popup.
        IntPtr popup = GetLastActivePopup(main);
        if (CanOwnPicker(popup)) return new DeckWisePickerOwner { Handle = popup };
        if (CanOwnPicker(main)) return new DeckWisePickerOwner { Handle = main };
        throw new InvalidOperationException("DeckWise already has a modal dialog open.");
    }
}
'@
$owner = [DeckWisePickerOwner]::Find()
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$files = @()
${folders ? `
$dialog = New-Object System.Windows.Forms.FolderBrowserDialog
$dialog.Description = '${title}'
try {
  do {
    if ($dialog.ShowDialog($owner) -ne 'OK') { break }
    if ($files -notcontains $dialog.SelectedPath) { $files += $dialog.SelectedPath }
    if (!${multiple?'$true':'$false'}) { break }
  } while ([System.Windows.Forms.MessageBox]::Show($owner,'继续选择文件夹？','${title}',[System.Windows.Forms.MessageBoxButtons]::YesNo) -eq 'Yes')
} finally { $dialog.Dispose() }
` : `
$dialog = New-Object System.Windows.Forms.OpenFileDialog
$dialog.Title = '${title}'
$dialog.Multiselect = ${multiple?'$true':'$false'}
try { if ($dialog.ShowDialog($owner) -eq 'OK') { $files = $dialog.FileNames } }
finally { $dialog.Dispose() }
`}
ConvertTo-Json -InputObject @($files) -Compress
`;
    const encoded = Buffer.from(script, 'utf16le').toString('base64');
    windowsPickerOpen = true;
    try {
      const { stdout } = await run('powershell.exe',['-NoLogo','-NoProfile','-STA','-EncodedCommand',encoded],options);
      return JSON.parse(stdout);
    } finally {
      windowsPickerOpen = false;
    }
  }
  throw Error('当前系统没有可用的文件选择器');
}
