# Sign a desktop release

Capillary 0.3 can sign a Mac app or Windows binaries during `build` and `package`. Use `package` to create a ZIP for distribution. It signs and verifies the staged app, extracts the ZIP in a temporary directory and verifies the extracted copy before publishing either output. A signing, timestamping, notarization or verification failure leaves the previous app and archive in place.

Signing is explicit on every invocation. For `build` and `package` without `--sign`, macOS uses an ad hoc signature and Windows produces unsigned binaries. Development and smoke builds never use a release identity. Linux packaging is unchanged.

**Only sign trusted code.** Packaging runs the app's native startup code locally to validate its declarations. Keep private keys, passwords, certificate bundles and notarization credentials outside the project, especially the front-end directory. Capillary accepts certificate identifiers and profile names. It never asks for a private key or password in the manifest.

For [automatic updates](updates.md), run `capillary updates URL` once in the project before the first signed release. The same `release` command then produces the platform update feed and records it in the receipt.

## macOS

### Choose a signing identity

For direct distribution outside the Mac App Store, install your **Developer ID Application** certificate and its private key in Keychain. List available identities on the build Mac.

```sh
security find-identity -v -p codesigning
```

Use a full identity name or the 40-digit certificate fingerprint from the same line. A fingerprint disambiguates renewed certificates. Replace the example name with your own.

```sh
identity='Developer ID Application: Example Company (TEAMID1234)'
./capillary package examples/ink --sign "$identity"
./capillary verify-signature examples/ink/.capillary/release/Ink.app
```

Capillary enables hardened runtime and requests a secure timestamp. The signature covers the app executable and sealed bundle resources, including the web UI. To use a separate, unlocked signing keychain, append `--keychain /path/to/build.keychain-db`. To produce only the app, use `build` in place of `package`.

`verify-signature` checks bundle integrity and requires a certificate-backed signature. It rejects ad hoc builds. It does not establish that the publisher is the one you intended or that Gatekeeper will allow the app. Inspect the signer and timestamp with `codesign -dv --verbose=4 examples/ink/.capillary/release/Ink.app`.

### Notarize for distribution

Install the Xcode tools that provide `xcrun notarytool` and `xcrun stapler`. Store an Apple notarization profile once using the interactive prompt. Use your Apple Developer team credentials or App Store Connect API key. The profile name is local to the build machine.

```sh
xcrun notarytool store-credentials capillary-notary
```

The following command **uploads a signed ZIP to Apple**. Omit `--notarize` to keep the app local. Ordinary signing contacts the timestamp service using a digest.

```sh
./capillary package examples/ink --sign "$identity" --notarize capillary-notary
xcrun stapler validate examples/ink/.capillary/release/Ink.app
spctl --assess --type execute --verbose=4 examples/ink/.capillary/release/Ink.app
```

Capillary checks the Developer ID Application certificate requirement before submission, waits for Apple's acceptance, staples the ticket to the app and rebuilds the ZIP. It verifies the signature and ticket again after extraction. Distribute the resulting `Ink-0.1.0-macos-arm64.zip`. The version comes from the app manifest.

The profile uses the default notarytool keychain lookup. `--keychain` selects the signing keychain only. If Apple rejects a submission, use `xcrun notarytool log SUBMISSION_ID --keychain-profile capillary-notary` to see the issues. A local cancellation cannot recall an upload already sent to Apple.

### Release a ZIP and DMG together

Use `capillary release` for direct distribution from a Mac. This command **uploads two signed artifacts to Apple**. It only publishes downloads to a hosting service when you supply [`--publish`](publishing.md). First install the Developer ID Application identity and store a notarytool profile as described above. Install the optional disk image tools once in a dedicated user directory or in an active virtual environment.

```sh
python3 -m pip install --target ~/.local/share/capillary/dmgbuild dmgbuild==1.6.5
./capillary release examples/ink --sign "$identity" --notarize capillary-notary
```

To reuse these settings, save the following JSON in `~/.config/capillary/release.json`. Replace the example identity and profile with your own. A certificate fingerprint works too. Keep the signing key and Apple credentials in Keychain.

```json
{
  "sign": "Developer ID Application: Example Company (TEAMID1234)",
  "notarize": "capillary-notary"
}
```

Only `release` reads this file. CLI flags override individual defaults. An absent identity or profile stops the release. For a subsequent version, update `version` in the project’s `capillary.json` and run one command.

```sh
./capillary release examples/ink
```

Capillary writes three versioned files under `examples/ink/.capillary/distribution/`. Use `--output-dir PATH` to select another directory. Save the receipt alongside the downloads.

| Output | Contents |
| --- | --- |
| `Ink-0.1.0-macos-arm64.zip` | App with a stapled ticket, verified after extraction |
| `Ink-0.1.0-macos-arm64.dmg` | The same app and an Applications shortcut in a signed, stapled disk image |
| `Ink-0.1.0-macos-arm64.json` | Apple submission IDs under `submissions.app` and `submissions.dmg`, plus final SHA-256 hashes keyed by filename under `sha256` |

For apps with additional native executables, build those first. Pass each executable with `--helper` and each extra resource with `--resource`. Capillary copies them by filename to `Contents/MacOS` and `Contents/Resources` respectively. It rejects links and collisions. Only include trusted files intended for distribution.

```sh
capillary release . --helper build/db-worker --resource build/NOTICE.txt --background assets/Install.png
```

Capillary signs helpers before the outer app with hardened runtime and secure timestamps. It submits a ZIP, waits for acceptance, staples the app and rebuilds the ZIP. It then signs, submits and staples the DMG. Capillary verifies the image, mounts it read-only and copies the app into a fresh folder. It checks the tickets, signatures and Gatekeeper assessments and reads the macOS distribution report. A rejected submission or failed check leaves existing downloads untouched. Success replaces the same version’s files. Use a different output directory to keep a previous build of that version.

### Make a macOS disk image

Use `capillary dmg` after bundling and signing all native helpers. The command copies the finished app unchanged, adds an Applications shortcut and sets the Finder window layout. Only the packaging Mac needs the optional Python dependency.

From the SDK checkout, build a local example in an isolated environment.

```sh
python3 -m venv .capillary/dmg-env
source .capillary/dmg-env/bin/activate
python3 -m pip install dmgbuild==1.6.5
./capillary build examples/ink
./capillary dmg examples/ink/.capillary/release/Ink.app
```

Open `Ink.dmg` beside the app and drag Ink to Applications. This local example uses an ad hoc app signature and an unsigned disk image. To sign the disk image, start with a certificate-signed app and use the same Developer ID identity for both commands.

```sh
./capillary build examples/ink --sign "$identity"
./capillary dmg examples/ink/.capillary/release/Ink.app --sign "$identity" -o Ink.dmg
codesign --verify --strict Ink.dmg
hdiutil verify Ink.dmg
```

The image signature receives a secure timestamp by default. Capillary verifies the image, mounts it read-only, checks the Applications link and validates the embedded app before replacing the output file. For an app already notarized and stapled by `package --sign "$identity" --notarize capillary-notary`, add `--notarize` to submit the image and verify both layers. This path requires a valid app ticket before upload and leaves the input app unchanged.

```sh
./capillary dmg examples/ink/.capillary/release/Ink.app -o Ink.dmg --sign "$identity" --notarize capillary-notary
shasum -a 256 Ink.dmg
```

For custom artwork pass `--background Install.png`. Capillary sizes the Finder window in points from the pixel dimensions of that 1× file. Put an optional double-resolution `Install@2x.png` beside it for Retina displays. Leave space for labels below both icons. The built-in arrow keeps the compact layout.

| Base artwork | Retina artwork | Icon centres in points | Icon size |
| --- | --- | --- | --- |
| 640 × 280 | 1280 × 560 | (152, 119) and (488, 119) | 112 |
| 800 × 448 | 1600 × 896 | (190, 190) and (610, 190) | 128 |

## Windows x64

Install the [Windows build tools](windows.md#prepare-a-development-machine), including **Windows SDK Signing Tools for Desktop Apps**. Run the following commands in PowerShell with the x64 Visual Studio environment loaded. Install your Authenticode code-signing certificate and ensure its private key is accessible to SignTool through the Windows certificate store or your hardware provider.

```powershell
Get-Command signtool.exe
Get-ChildItem Cert:\CurrentUser\My -CodeSigningCert |
    Select-Object Subject, Thumbprint, NotAfter, HasPrivateKey
```

Select the intended certificate by its 40 hexadecimal digits. The thumbprint identifies the certificate. File signatures and RFC 3161 timestamps both use SHA-256.

```powershell
$thumbprint = 'REPLACE_WITH_YOUR_CERTIFICATE_THUMBPRINT'
.\capillary.cmd package examples\ink --sign $thumbprint
.\capillary.cmd verify-signature examples\ink\.capillary\release\Ink
```

Use `--machine-store` for `Cert:\LocalMachine\My`. By default Capillary requests timestamps from `http://timestamp.digicert.com`. To use your provider's RFC 3161 service, add `--timestamp-url https://example.com/rfc3161` with its real URL. Choose a service that accepts SHA-256 and keep credentials out of the URL.

SignTool signs both `Ink.exe` and `Capillary.dll`. It verifies all signatures with the Authenticode policy and checks for timestamps when requested. Extract the entire ZIP before running the app. To inspect both publishers, run the following from the SDK checkout.

```powershell
Get-ChildItem .\examples\ink\.capillary\release\Ink\* -Include *.exe,*.dll |
    Get-AuthenticodeSignature |
    Select-Object Path, Status, SignerCertificate, TimeStamperCertificate
```

### Automate Windows releases

On your signing PC, save the following JSON in `%USERPROFILE%\.config\capillary\release.json`. Replace the example thumbprint with the certificate you selected above. The certificate and private key stay in the Windows certificate store or with your hardware provider. Keep this file outside the repository.

```json
{
  "sign": "REPLACE_WITH_YOUR_CERTIFICATE_THUMBPRINT",
  "machine_store": false,
  "timestamp_url": "http://timestamp.digicert.com"
}
```

Only `sign` is required. The optional settings above show the defaults. Set `machine_store` to `true` for `Cert:\LocalMachine\My`. Only the explicit `release` command reads this file. For one run you can pass `--sign THUMBPRINT`, `--machine-store` or `--user-store`, and `--timestamp-url URL` to override individual defaults.

From the SDK checkout, run the following in a Windows x64 developer shell.

```powershell
.\capillary.cmd release examples\ink
```

For Ink 0.1.0, look in `examples\ink\.capillary\distribution\` for `Ink-0.1.0-windows-x64.zip` and `Ink-0.1.0-windows-x64.json`. The receipt contains the publisher certificate thumbprint, the final ZIP hash under `sha256`, and each signed file’s SHA-256 hash under `binaries`. Use `--output-dir PATH` to choose another destination.

For applications with helpers, build the binaries first and pass each native file explicitly. For example, from the SDK checkout with a project in `..\MyApp` and its extra files in `build`, run the following command.

```powershell
.\capillary.cmd release ..\MyApp --helper build\worker.exe --helper build\codec.dll --resource build\NOTICE.txt
```

Capillary copies helpers beside the app executable and data files under `resources\`. It signs the app, `Capillary.dll` and every helper with SHA-256 and requests RFC 3161 timestamps. It then extracts the ZIP, compares every binary with the signed original and checks trust, publisher thumbprint and timestamp. A failed signing, timestamp or verification step leaves existing release files intact. A successful run replaces outputs for the same version. Use `package --sign THUMBPRINT --no-timestamp` only for local testing.

**Coverage matters.** Authenticode covers the executable, DLL and signed helpers. The ZIP and loose files under `resources\` remain outside those signatures. Distribute your ZIP over an authenticated channel and publish its checksum through a trusted source, or wrap the folder in a separately signed installer. A valid Authenticode signature does not guarantee SmartScreen reputation.

## Local checks and automation

- Use `--no-timestamp` with `--sign` for isolated tests. It cannot be combined with notarization or a timestamp URL. Use a timestamp for a release.
- Use `capillary verify-signature PATH` on an extracted Mac app or Windows app folder. It invokes the OS verifier without launching the application. Windows requires SignTool and a trusted certificate chain. This command checks signatures independently of notarization or timestamp policy.
- Signed `build` and `package` commands use the same `.capillary/release/` output as local builds. Save distribution artifacts before running another build. Running `package` without signing options can replace a signed ZIP with a local build.
- The [Windows workflow](../.github/workflows/windows.yml) creates a disposable certificate on a GitHub-hosted VM and checks that editing either binary breaks verification. Select **Request real RFC 3161 timestamps** on a manual run to exercise `release` and verify the receipt with real timestamps. The workflow removes the certificate and produces unsigned example downloads by default. It never uses a production signing key.
- Run `./tests/macos-signing.sh` on macOS for a temporary Keychain test. It signs a fresh app, checks the extracted signature and hardened runtime, then confirms that modified resources and ad hoc signing fail verification. It cleans up its Keychain on exit.
- Run `python3 tests/signing_test.py` on any platform for the CLI, rejection and rollback tests. These simulate Apple's responses without uploading an app.

## Test the signed Ink ZIP on Windows

In **Actions → Windows → Run workflow**, select **Test only the signed Ink ZIP**. This runs Ink’s Blood tests and a separate WebView2 smoke build, then signs the release executable and DLL with a disposable certificate and requests real RFC 3161 timestamps. The runner extracts the ZIP, verifies both signatures and launches the extracted app. The window title changes to **Ink — Golden hour** after the web UI loads the palette through Blood. The test closes Ink and checks that modifying either extracted binary breaks verification. It also verifies the App Installer descriptor and upgrades an installed test MSIX to a higher version on the runner.

Download **ink-windows-test-signed** from the run for the original test ZIP, `verification.json` and `smoke.json`. The verification report lists the archive and binary SHA-256 hashes, signing certificate thumbprint, timestamp authority and launch result. From a checkout with the GitHub CLI, the same test can be started with the following command.

```sh
gh workflow run windows.yml --ref main -f ink_signing_only=true
```

This test runs separately from the full SDK and benchmark checks. The disposable certificate is trusted only on the temporary runner. A real timestamp does not establish publisher trust on other machines. Keep this ZIP for testing. For distribution, [sign with your own Windows certificate](#windows-x64).
