$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
[Console]::InputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Drawing
Add-Type -Path (Join-Path $PSScriptRoot 'computer-native.cs') -ReferencedAssemblies 'System.Drawing.dll'
[RelayDesktop]::EnableDpi()
try {
while ($null -ne ($line = [Console]::ReadLine())) {
    try {
        $request = ConvertFrom-Json -InputObject $line
        if ($request.op -eq 'ready') {
            $result = @{ ready = $true }
        } elseif ($request.op -eq 'hide_cursor') {
            $result = [RelayDesktop]::HideCursor()
        } elseif ($request.op -eq 'release') {
            $result = [RelayDesktop]::RestoreCursor()
        } elseif ($request.op -eq 'open_app') {
            $name = [string]$request.app
            $apps = (New-Object -ComObject Shell.Application).NameSpace('shell:AppsFolder').Items()
            $matches = @($apps | Where-Object Name -eq $name)
            if ($matches.Count -eq 0) {
                $matches = @($apps | Where-Object { $_.Name.EndsWith(" $name", [StringComparison]::OrdinalIgnoreCase) })
            }
            if ($matches.Count -ne 1) { throw 'Use the exact name of an installed app from the Windows Start menu.' }
            $matches[0].InvokeVerb()
            [RelayDesktop]::ForgetTarget()
            $result = @{ ok = $true; app = $matches[0].Name }
        } else {
            $dragPath = if ($null -ne $request.path) { [int[]]$request.path } else { $null }
            $result = [RelayDesktop]::Run(
                [string]$request.op, [int]$request.relayPid, [long]$request.overlayHandle,
                [int]$request.x, [int]$request.y, [int[]]$request.frame,
                [string]$request.button, [bool]$request.double, [int]$request.amount,
                [string]$request.text, [string]$request.key, [int]$request.glide,
                $dragPath, [int]$request.dragMs)
        }
    } catch {
        $result = @{ error = $_.Exception.GetBaseException().Message }
    }
    [Console]::WriteLine((ConvertTo-Json -InputObject $result -Compress -Depth 4))
}
} finally {
    # Whatever ends this driver (the stop key, a closed window, a crash of Relay): the system pointer comes back.
    try { [void][RelayDesktop]::RestoreCursor() } catch { }
}
