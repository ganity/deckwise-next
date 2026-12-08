$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'ensure-webview2.ps1')
$script:registrations = @{}
$id = 'Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}'
$machine = "HKLM:\SOFTWARE\WOW6432Node\$id"
$user = "HKCU:\Software\$id"
function Get-ItemProperty($LiteralPath, $Name, $ErrorAction) {
    if ($Name -ne 'pv') { throw 'Expected the WebView2 version' }
    return @{pv=$script:registrations[$LiteralPath]}
}
foreach ($invalid in '', '0.0.0.0', 'broken') {
    $script:registrations[$machine] = $invalid
    if (Test-WebView2Runtime) { throw 'Invalid version accepted' }
}
foreach ($scope in $machine, $user) {
    $script:registrations[$scope] = '120.0.0.0'
    if (-not (Test-WebView2Runtime)) { throw "Missed registered Runtime in $scope" }
    Initialize-WebView2 # An installed machine must not open a dialog or download anything.
    $script:registrations.Clear()
}
$bytes = [Text.Encoding]::ASCII.GetBytes('installer fixture')
$sha256 = 'b97d800ba8d0420dc6a0342045a15a97d785bd61d4cf9902d0c334ba32ec188b'
$config = @{url='https://example.invalid/runtime.exe'; sha256=$sha256}
$label = [pscustomobject]@{Text=''}
$label | Add-Member ScriptMethod Refresh {}
$script:started = 0
$script:exitCode = 0
$script:failDownload = $false
function Receive-WebView2Installer($Url, $Path) {
    $script:downloadPath = $Path
    [IO.File]::WriteAllBytes($Path, $bytes)
    if ($script:failDownload) { throw 'network unavailable' }
}
function Start-WebView2Installer($Path) {
    $script:started++
    if ($script:exitCode -eq 0) { $script:registrations[$user] = '120.0.0.0' }
    return $script:exitCode
}
function Expect-Failure([string]$Pattern) {
    try { Install-WebView2Runtime $config $label } catch {
        if ($_.Exception.Message -notmatch $Pattern) { throw }
        if (Test-Path -LiteralPath $script:downloadPath) { throw 'Partial download was not cleaned up' }
        return
    }
    throw 'Expected installation to fail'
}
$script:failDownload = $true
Expect-Failure 'network unavailable'
$script:failDownload = $false
$config.sha256 = 'invalid'
Expect-Failure '校验'
if ($script:started -ne 0) { throw 'Unverified installer executed' }
$config.sha256 = $sha256
$script:exitCode = 42
Expect-Failure '42'
$script:exitCode = 0
Install-WebView2Runtime $config $label
if ($script:started -ne 2 -or -not (Test-WebView2Runtime) -or (Test-Path $script:downloadPath)) {
    throw 'Retry did not complete cleanly'
}
Write-Output 'WebView2 prerequisite checks passed'
