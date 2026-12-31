# Disposable GitHub-hosted runner only. Trust the test certificate just for this test.
$ErrorActionPreference = 'Stop'
if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted') { throw 'Requires a disposable GitHub-hosted runner' }
$testDir = Join-Path $env:RUNNER_TEMP "Capillary Sign $([guid]::NewGuid())"
$ink = $env:CAPILLARY_TEST_INK -eq 'true'
$name = if ($ink) { 'Ink' } else { 'Test Sign' }
$app = Join-Path $testDir $name
New-Item -ItemType Directory $testDir | Out-Null
$cert = New-SelfSignedCertificate -Type CodeSigningCert -Subject "CN=Capillary CI $([guid]::NewGuid())" `
    -KeyExportPolicy NonExportable -CertStoreLocation Cert:\CurrentUser\My -NotAfter (Get-Date).AddDays(1)
try {
    $public = Join-Path $testDir 'test.cer'
    Export-Certificate -Cert $cert -FilePath $public | Out-Null
    # CurrentUser\Root requires an interactive confirmation. Only the public
    # leaf goes into this ephemeral VM's trust store and is removed below.
    Import-Certificate -FilePath $public -CertStoreLocation Cert:\LocalMachine\Root | Out-Null
    $env:PATH = "${env:ProgramFiles(x86)}\NSIS;$env:PATH"
    $env:CAPILLARY_INSTALLER_TEST_CERT = $cert.Thumbprint
    & python tests\installers_test.py
    if ($LASTEXITCODE) { throw 'NSIS installer test failed' }
    Remove-Item Env:\CAPILLARY_INSTALLER_TEST_CERT
    if ($ink) {
        Copy-Item -Recurse -LiteralPath examples\ink -Destination $app
        & .\capillary.cmd test $app
        if ($LASTEXITCODE) { throw 'Ink tests failed' }
        & .\capillary.cmd smoke $app --report "$testDir\smoke.json"
        if ($LASTEXITCODE) { throw 'Ink smoke test failed' }
    } else {
        & .\capillary.cmd new $app --id dev.capillary.test.sign
        if ($LASTEXITCODE) { throw 'Could not scaffold signing probe' }
    }
    $timestamp = $env:CAPILLARY_TEST_TIMESTAMP -eq 'true'
    if ($timestamp) {
        if ($ink) {
            & .\capillary.cmd updates https://updates.example.org/ink/stable $app
            if ($LASTEXITCODE) { throw 'Could not set up updates' }
        }
        & .\capillary.cmd release $app --sign $cert.Thumbprint
        if ($LASTEXITCODE) { throw 'Could not sign the release' }
        $archive = Get-Item "$app\.capillary\distribution\*.zip"
        $receipt = Get-Content -Raw "$app\.capillary\distribution\*.json" | ConvertFrom-Json
        if ($receipt.thumbprint -ne $cert.Thumbprint -or $receipt.sha256.($archive.Name) -ne (Get-FileHash $archive.FullName).Hash) {
            throw 'Unexpected release receipt'
        }
    } else {
        & .\capillary.cmd package $app --sign $cert.Thumbprint --no-timestamp
        if ($LASTEXITCODE) { throw 'Could not sign the test package' }
        $archive = Get-Item "$app\.capillary\release\*.zip"
    }
    if ($ink) {
        $msix = Get-Item "$app\.capillary\distribution\*.msix"
        $feed = Get-Item "$app\.capillary\distribution\*.appinstaller"
        [xml]$xml = Get-Content -Raw $feed.FullName
        if ($xml.AppInstaller.MainPackage.Publisher -ne $cert.Subject -or
            $xml.AppInstaller.MainPackage.Uri -ne "https://updates.example.org/ink/stable/$($msix.Name)" -or
            $xml.AppInstaller.Uri -ne $receipt.feed) { throw 'Incorrect App Installer feed' }
        foreach ($asset in $msix,$feed) {
            if ($receipt.sha256.($asset.Name) -ne (Get-FileHash $asset.FullName).Hash) { throw 'Bad update hash' }
        }
        & makeappx.exe unpack /p $msix.FullName /d "$testDir\msix" /o
        if ($LASTEXITCODE) { throw 'Could not extract the signed MSIX' }
        [xml]$manifest = Get-Content -Raw "$testDir\msix\AppxManifest.xml"
        if ($manifest.Package.Identity.Name -ne $xml.AppInstaller.MainPackage.Name -or
            $manifest.Package.Identity.Version -ne $xml.AppInstaller.MainPackage.Version) { throw 'Wrong MSIX identity' }
        # Exercise the OS package upgrade using two local signed releases.
        $id = $manifest.Package.Identity.Name
        if (Get-AppxPackage -Name $id) { throw 'Unexpected existing installation' }
        Import-Certificate -FilePath $public -CertStoreLocation Cert:\LocalMachine\TrustedPeople | Out-Null
        try {
            Add-AppxPackage -Path $msix.FullName
            $original = Get-AppxPackage -Name $id
            if ($original.Version -ne $manifest.Package.Identity.Version) { throw 'First install failed' }
            $config = Get-Content -Raw "$app\capillary.json" | ConvertFrom-Json
            $version = [version]$config.version
            $config.version = "$($version.Major).$($version.Minor).$($version.Build + 1)"
            [IO.File]::WriteAllText("$app\capillary.json", ($config | ConvertTo-Json))
            & .\capillary.cmd release $app --sign $cert.Thumbprint --output-dir "$testDir\next"
            if ($LASTEXITCODE) { throw 'Could not sign the upgrade' }
            $next = Get-Item "$testDir\next\*.msix"
            [xml]$nextFeed = Get-Content -Raw "$testDir\next\*.appinstaller"
            if ($nextFeed.AppInstaller.Uri -ne $receipt.feed) { throw 'Feed changed URL' }
            Add-AppxPackage -Path $next.FullName
            $updated = Get-AppxPackage -Name $id
            if ($updated.Version -ne "$($config.version).0" -or $updated.PackageFamilyName -ne $original.PackageFamilyName) {
                throw 'Package upgrade failed'
            }
            Write-Output "Updated installed MSIX from $($original.Version) to $($updated.Version)"
        } finally {
            Get-AppxPackage -Name $id | Remove-AppxPackage
            Remove-Item -LiteralPath "Cert:\LocalMachine\TrustedPeople\$($cert.Thumbprint)" -ErrorAction SilentlyContinue
        }
    }
    Expand-Archive -LiteralPath $archive.FullName -DestinationPath "$testDir\unpacked"
    $bundle = "$testDir\unpacked\$name"
    & .\capillary.cmd verify-signature $bundle
    if ($LASTEXITCODE) { throw 'Extracted signatures failed verification' }
    if ($ink) {
        # The renderer requests library.load, then Blood updates the window title.
        # Seeing the palette name confirms the extracted release can use its DLL.
        $process = Start-Process "$bundle\Ink.exe" -WorkingDirectory $bundle -PassThru
        try {
            $deadline = (Get-Date).AddSeconds(30)
            do {
                Start-Sleep -Milliseconds 200
                $process.Refresh()
                if ($process.HasExited) { throw 'Signed Ink exited during startup' }
                $title = $process.MainWindowTitle
            } until ($title -like 'Ink *Golden hour' -or (Get-Date) -ge $deadline)
            if ($title -notlike 'Ink *Golden hour') { throw "Signed Ink failed to load: $title" }
            if (!$process.CloseMainWindow() -or !$process.WaitForExit(10000) -or $process.ExitCode -ne 0) {
                throw 'Signed Ink did not shut down cleanly'
            }
            Write-Output "Signed Ink launched and closed successfully: $title"
        } finally {
            if (!$process.HasExited) { $process.Kill(); $process.WaitForExit() }
            $process.Dispose()
        }
    }
    $files = foreach ($file in "$name.exe", 'Capillary.dll') {
        $path = Join-Path $bundle $file
        $signature = Get-AuthenticodeSignature -LiteralPath $path
        if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Thumbprint -ne $cert.Thumbprint) {
            throw "Unexpected signature on $file"
        }
        if ($timestamp -and !$signature.TimeStamperCertificate) { throw "Missing timestamp on $file" }
        $hash = (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash
        if ($timestamp -and $receipt.binaries.$file -ne $hash) { throw "Unexpected hash for $file" }
        $data = [IO.File]::ReadAllBytes($path)
        $data[1024] = $data[1024] -bxor 1
        [IO.File]::WriteAllBytes($path, $data)
        & .\capillary.cmd verify-signature $bundle | Out-Host
        if (!$LASTEXITCODE) { throw "Accepted modified $file" }
        $data[1024] = $data[1024] -bxor 1
        [IO.File]::WriteAllBytes($path, $data)
        [ordered]@{
            file = $file
            sha256 = $hash
            status = $signature.Status.ToString()
            signer = $signature.SignerCertificate.Subject
            thumbprint = $signature.SignerCertificate.Thumbprint
            timestampAuthority = $signature.TimeStamperCertificate.Subject
            tamperRejected = $true
        }
    }
    if ($ink) {
        $out = New-Item -ItemType Directory build\ink-signing
        $zipName = $archive.BaseName + '-test-signed.zip'
        Copy-Item -LiteralPath $archive.FullName -Destination "$out\$zipName"
        Copy-Item -LiteralPath "$testDir\smoke.json" -Destination $out
        [ordered]@{
            notice = 'Self-signed test certificate trusted only on the disposable runner. Not for distribution.'
            commit = $env:GITHUB_SHA
            run = $env:GITHUB_RUN_ID
            archive = $zipName
            sha256 = (Get-FileHash -LiteralPath $archive.FullName -Algorithm SHA256).Hash
            files = $files
            windowTitle = $title
            exitCode = 0
        } | ConvertTo-Json -Depth 4 | Set-Content -Encoding UTF8 "$out\verification.json"
    }
    Write-Output 'Windows signing and tamper checks passed.'
} finally {
    Remove-Item -LiteralPath "Cert:\LocalMachine\Root\$($cert.Thumbprint)" -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath "Cert:\CurrentUser\My\$($cert.Thumbprint)" -DeleteKey
    Remove-Item -LiteralPath $testDir -Recurse -Force
}
