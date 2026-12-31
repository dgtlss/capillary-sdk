param([string]$Sdk, [switch]$Remove)
$ErrorActionPreference = 'Stop'

# Preserve unexpanded variables, order, value type and long user PATHs.
$key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment', $true)
try {
    $path = $key.GetValue('Path', $null, 'DoNotExpandEnvironmentNames')
    $kind = if ($null -eq $path) { 'ExpandString' } else { $key.GetValueKind('Path') }
    if ($Remove) {
        if (($path -split ';') -contains $Sdk) {
            $remaining = ($path -split ';' | Where-Object { $_ -ne $Sdk }) -join ';'
            $key.SetValue('Path', $remaining, $kind)
        }
    } else {
        if ($Sdk.Contains(';')) { throw 'Unsupported semicolon in SDK path.' }
        # WinGet may just have installed Python in the same session.
        $env:Path = [Environment]::GetEnvironmentVariable('Path', 'User') + ';' + $env:Path
        $env:PYTHONDONTWRITEBYTECODE = '1'
        & (Join-Path $Sdk 'capillary.cmd') --version
        if ($LASTEXITCODE -ne 0) { throw 'Install Python 3.9+ before Capillary.' }
        if (($path -split ';') -contains $Sdk) { throw 'SDK path already registered.' }
        $updated = if ($path) { "$path;$Sdk" } else { $Sdk }
        $key.SetValue('Path', $updated, $kind)
    }
} finally {
    $key.Close()
}
