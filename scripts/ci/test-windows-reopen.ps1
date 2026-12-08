param([Parameter(Mandatory=$true)][string]$Launcher)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -ReferencedAssemblies System.Windows.Forms.dll -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Windows.Forms;

public sealed class DesktopReceiver : Form {
    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool SetProp(IntPtr window, string name, IntPtr value);
    [StructLayout(LayoutKind.Sequential)]
    private struct CopyData { public UIntPtr kind; public int size; public IntPtr bytes; }
    public bool Reopened;
    public void Register(string id) {
        if (!SetProp(Handle, "nsh.app." + id, new IntPtr(1))) throw new InvalidOperationException("SetProp failed");
    }
    protected override void WndProc(ref Message msg) {
        if (msg.Msg == 0x004A) {
            CopyData data = (CopyData)Marshal.PtrToStructure(msg.LParam, typeof(CopyData));
            Reopened = data.kind.ToUInt64() == 0x4E534849 && Marshal.PtrToStringAnsi(data.bytes, data.size) == "{\"args\":[]}";
            msg.Result = new IntPtr(Reopened ? 1 : 0);
            return;
        }
        base.WndProc(ref msg);
    }
}
'@

$mutex = [Threading.Mutex]::new($false, 'Local\DeckWiseNextDesktop')
$receiver = [DesktopReceiver]::new()
try {
    # An installer holds the same mutex without publishing an NSH receiver.
    $busy = [Diagnostics.Process]::Start($Launcher)
    if (!$busy.WaitForExit(10000)) { $busy.Kill(); throw 'Launcher did not respect the installation lock' }
    if ($busy.ExitCode -eq 0) { throw 'Launcher ignored an active installation' }
    $id = (Get-Content -LiteralPath (Join-Path $PSScriptRoot '../../nsh.json') -Raw | ConvertFrom-Json).id
    $receiver.Register($id)
    $update = [Threading.Mutex]::new($false, 'Local\DeckWiseNextUpdate')
    try {
        $again = [Diagnostics.Process]::Start($Launcher)
        $clock = [Diagnostics.Stopwatch]::StartNew()
        while (!$again.HasExited -and !$receiver.Reopened -and $clock.ElapsedMilliseconds -lt 500) {
            [Windows.Forms.Application]::DoEvents()
            Start-Sleep -Milliseconds 20
        }
        if ($again.HasExited -or $receiver.Reopened) { throw 'Launcher did not wait for the pending update' }
    } finally {
        $update.Dispose()
    }
    $clock = [Diagnostics.Stopwatch]::StartNew()
    while (!$again.HasExited -and $clock.Elapsed.TotalSeconds -lt 10) {
        [Windows.Forms.Application]::DoEvents()
        Start-Sleep -Milliseconds 20
    }
    if (!$again.HasExited) { $again.Kill(); throw 'Second launch did not exit' }
    if ($again.ExitCode -ne 0 -or !$receiver.Reopened) { throw 'Hidden desktop did not receive reopen' }
} finally {
    $receiver.Dispose()
    $mutex.Dispose()
}
