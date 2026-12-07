$ErrorActionPreference = 'Stop'
if ($args.Count -eq 0) { throw 'Pass at least one executable to check' }

Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;

public static class DesktopIconResources {
    private delegate bool ResourceCallback(IntPtr module, IntPtr type, IntPtr name, IntPtr parameter);

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern IntPtr LoadLibraryEx(string path, IntPtr reserved, uint flags);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    private static extern bool EnumResourceNames(IntPtr module, IntPtr type, ResourceCallback callback, IntPtr parameter);
    [DllImport("kernel32.dll")]
    private static extern bool FreeLibrary(IntPtr module);

    public static bool HasMultipleIcons(string path) {
        const uint loadAsDataFile = 2;
        const uint loadAsImageResource = 32;
        IntPtr module = LoadLibraryEx(path, IntPtr.Zero, loadAsDataFile | loadAsImageResource);
        if (module == IntPtr.Zero)
            throw new Win32Exception(Marshal.GetLastWin32Error(), "Could not read executable resources: " + path);
        try {
            IntPtr icon = new IntPtr(3);
            IntPtr groupIcon = new IntPtr(14);
            bool hasGroup = EnumResourceNames(module, groupIcon, (file, type, name, parameter) => true, IntPtr.Zero);
            int count = 0;
            return hasGroup && EnumResourceNames(module, icon, (file, type, name, parameter) => { count++; return true; }, IntPtr.Zero)
                && count > 1;
        } finally {
            FreeLibrary(module);
        }
    }
}
'@

foreach ($path in $args) {
    if (![DesktopIconResources]::HasMultipleIcons($path)) { throw "Missing multi-size application icon in $path" }
    Write-Host "Verified application icons in $path"
}
