# Run in a child scope even when passed to Invoke-Expression.
& {
    $ErrorActionPreference = 'Stop'
    if ($env:PROCESSOR_ARCHITECTURE -ne 'AMD64' -and $env:PROCESSOR_ARCHITEW6432 -ne 'AMD64') {
        throw 'Capillary requires x64 Windows.'
    }
    $temp = Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid().ToString())
    New-Item -ItemType Directory -Path $temp | Out-Null
    try {
        $setup = Join-Path $temp 'capillary-sdk.exe'
        Invoke-WebRequest -UseBasicParsing -Uri '@URL@' -OutFile $setup
        if ((Get-FileHash -LiteralPath $setup -Algorithm SHA256).Hash -ne '@SHA256@') {
            throw 'Capillary setup SHA-256 mismatch.'
        }
        $python = Get-Command py.exe, python.exe -CommandType Application -ErrorAction SilentlyContinue |
            Where-Object { $_.Source -notlike '*\Microsoft\WindowsApps\*' } | Select-Object -First 1
        $ready = $false
        if ($python) {
            $options = @('-c', 'import sys; sys.exit(sys.version_info < (3,9) or sys.maxsize < 2**32)')
            if ($python.Name -eq 'py.exe') { $options = @('-3') + $options }
            & $python.Source @options
            $ready = $LASTEXITCODE -eq 0
        }
        if (-not $ready) {
            winget install --id Python.Python.3.13 -e --source winget --scope user --architecture x64
            if ($LASTEXITCODE -ne 0) { throw 'Install 64-bit Python 3.9+ and retry in a new terminal.' }
        }
        $result = Start-Process -FilePath $setup -ArgumentList '/S' -PassThru -Wait
        if ($result.ExitCode -ne 0) {
            throw 'Setup failed. Check Python 3.9+ and remove any previous Capillary SDK installation.'
        }
        $env:Path = [Environment]::GetEnvironmentVariable('Path', 'User') + ';' + $env:Path
        & "$env:LOCALAPPDATA\Programs\CapillarySDK\sdk\capillary.cmd" --version
        if ($LASTEXITCODE -ne 0) { throw 'Check Python and PATH in a new terminal.' }
    } finally {
        Remove-Item -LiteralPath $temp -Recurse -Force
    }
}
