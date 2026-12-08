param([Parameter(Mandatory)][string]$App, [Parameter(Mandatory)][string]$Sdk)
$ErrorActionPreference = 'Stop'
. (Join-Path $App 'ensure-webview2.ps1')
Add-Type -AssemblyName System.Windows.Forms
$form = [Windows.Forms.Form]::new()
$profile = Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid().ToString())
try {
    $config = Get-Content (Join-Path $App 'webview2-runtime.json') -Raw | ConvertFrom-Json
    $pin = Get-Content (Join-Path $PSScriptRoot 'webview2-runtime.json') -Raw | ConvertFrom-Json
    if ($config.sha256 -ne $pin.sha256 -or -not $config.url.EndsWith('/' + $pin.key)) { throw 'Invalid packaged Runtime configuration' }
    if (-not (Test-WebView2Runtime)) {
        # The new OSS object may not exist until the first release using this pin is published.
        $config.url = $pin.source
        Install-WebView2Runtime $config $form
    }
    Add-Type -Path (Join-Path $Sdk 'Microsoft.Web.WebView2.Core.dll')
    Add-Type -Path (Join-Path $Sdk 'Microsoft.Web.WebView2.WinForms.dll')
    $desktop = Join-Path $App 'desktop'
    [Microsoft.Web.WebView2.Core.CoreWebView2Environment]::SetLoaderDllFolderPath($desktop)
    $view = [Microsoft.Web.WebView2.WinForms.WebView2]::new()
    $view.CreationProperties = [Microsoft.Web.WebView2.WinForms.CoreWebView2CreationProperties]::new()
    $view.CreationProperties.UserDataFolder = $profile
    $form.Controls.Add($view)
    $form.Show()
    $ready = $view.EnsureCoreWebView2Async($null)
    $deadline = [datetime]::UtcNow.AddSeconds(60)
    while (-not $ready.IsCompleted) {
        if ([datetime]::UtcNow -gt $deadline) { throw 'Packaged WebView2 did not initialize' }
        [Windows.Forms.Application]::DoEvents()
        Start-Sleep -Milliseconds 25
    }
    $ready.GetAwaiter().GetResult() | Out-Null
    $loader = (Get-Process -Id $PID).Modules | Where-Object ModuleName -eq 'WebView2Loader.dll'
    if ($loader.FileName -ne (Join-Path $desktop 'WebView2Loader.dll')) { throw 'Loaded a different WebView2 loader' }
    $view.NavigateToString('<html><title>DeckWise WebView2 check</title></html>')
    while ($view.CoreWebView2.DocumentTitle -ne 'DeckWise WebView2 check') {
        if ([datetime]::UtcNow -gt $deadline) { throw 'Packaged WebView2 could not display HTML' }
        [Windows.Forms.Application]::DoEvents()
        Start-Sleep -Milliseconds 25
    }
} finally {
    $form.Dispose()
    Remove-Item -LiteralPath $profile -Recurse -Force -ErrorAction SilentlyContinue
}
