$ErrorActionPreference = 'Stop'

function Test-WebView2Runtime {
    $client = 'Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}'
    foreach ($key in "HKLM:\SOFTWARE\WOW6432Node\$client", "HKCU:\Software\$client") {
        $value = (Get-ItemProperty -LiteralPath $key -Name pv -ErrorAction SilentlyContinue).pv
        $version = $null
        if ([version]::TryParse([string]$value, [ref]$version) -and $version -gt [version]'0.0.0.0') {
            return $true
        }
    }
    return $false
}

function Receive-WebView2Installer([uri]$Url, [string]$Path) {
    if ($Url.Scheme -ne 'https') { throw '组件下载地址必须使用 HTTPS。' }
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    $client = [Net.WebClient]::new()
    try {
        $download = $client.DownloadFileTaskAsync($Url, $Path)
        $clock = [Diagnostics.Stopwatch]::StartNew()
        $timedOut = $false
        while (-not $download.IsCompleted) {
            [Windows.Forms.Application]::DoEvents()
            if (-not $timedOut -and $clock.Elapsed.TotalMinutes -ge 15) {
                $timedOut = $true
                $client.CancelAsync()
            }
            Start-Sleep -Milliseconds 100
        }
        if ($timedOut) { throw '组件下载超时，请检查网络连接。' }
        $download.GetAwaiter().GetResult() | Out-Null
    } finally {
        $client.Dispose()
    }
}

function Start-WebView2Installer([string]$Path) {
    $installer = Start-Process -FilePath $Path -ArgumentList '/silent', '/install' -PassThru
    try {
        while (-not $installer.WaitForExit(100)) { [Windows.Forms.Application]::DoEvents() }
        return $installer.ExitCode
    } finally {
        $installer.Dispose()
    }
}

function Install-WebView2Runtime($Config, $Status) {
    $temp = Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid().ToString())
    $null = [IO.Directory]::CreateDirectory($temp)
    try {
        $file = Join-Path $temp 'MicrosoftEdgeWebView2RuntimeInstallerX64.exe'
        $Status.Text = '正在下载课件编辑组件…'
        Receive-WebView2Installer $Config.url $file
        if ((Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ne $Config.sha256) {
            throw '下载文件校验失败。'
        }
        $Status.Text = '正在安装课件编辑组件…'
        $Status.Refresh()
        $code = Start-WebView2Installer $file
        if (-not (Test-WebView2Runtime)) { throw "安装后仍未检测到 WebView2 Runtime（安装程序退出码 $code）。" }
    } finally {
        Remove-Item -LiteralPath $temp -Recurse -Force -ErrorAction SilentlyContinue
    }
}

function Initialize-WebView2 {
    if (Test-WebView2Runtime) { return }
    Add-Type -AssemblyName System.Windows.Forms
    $form = [Windows.Forms.Form]::new()
    try {
        $form.Text = 'DeckWise Next'
        $form.StartPosition = 'CenterScreen'
        $form.FormBorderStyle = 'FixedDialog'
        $form.ControlBox = $false
        $form.Width = 360
        $form.Height = 105
        $status = [Windows.Forms.Label]::new()
        $status.Dock = 'Fill'
        $status.TextAlign = 'MiddleCenter'
        $form.Controls.Add($status)
        $form.Show()
        do {
            try {
                $config = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'webview2-runtime.json') -Raw | ConvertFrom-Json
                Install-WebView2Runtime $config $status
                return
            } catch {
                $message = "课件编辑组件安装失败。`n$($_.Exception.Message)`n`n重试安装，或取消并继续打开 DeckWise。"
                $answer = [Windows.Forms.MessageBox]::Show($form, $message, 'DeckWise Next', 'RetryCancel', 'Warning')
            }
        } while ($answer -eq 'Retry')
    } finally {
        $form.Dispose()
    }
}

if ($MyInvocation.InvocationName -ne '.') { Initialize-WebView2 }
