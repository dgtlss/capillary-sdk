# Release for macOS and Windows from one machine

Run `capillary release --platform all` from the app directory to collect both signed releases. A Mac builds and notarizes locally, then requests Windows signing through GitHub Actions. A Windows PC builds locally and requests a Mac job. A Linux coordinator requests both jobs in sequence. The coordinator waits for each job and checks both sets of downloads before replacing local outputs.

| Option | Where it builds |
| --- | --- |
| `--platform host` (default) | Current Mac or Windows PC, with no Git or GitHub requirement |
| `--platform macos` | Local Apple Silicon Mac when available, otherwise a Mac runner |
| `--platform windows` | Local Windows x64 PC when available, otherwise a Windows runner |
| `--platform all` | Both, with the local job first when available |

A native signing machine is required for each target. Use dedicated, trusted runners for the platforms you want to build remotely. The runner runs project code and has access to its signing identity.

## Preview a release

From a Git checkout with a commit and a GitHub `origin`, preview the plan before setting up Actions. These examples do not contact GitHub, sign, write release files or publish.

```sh
capillary release --platform all --dry-run
capillary release --platform windows --channel beta --dry-run
capillary release examples/ink --platform all --repo owner/repository --dry-run
```

The plan shows the commit, channel, output directory and machine for each platform. Use `--repo OWNER/REPO` when Git origin uses a custom SSH alias or points elsewhere. The repository must have the same commit at the tip of its default branch when you ship. Dry runs cannot check branch state, approval rules, runner availability or credentials.

## Set up once

1. Use a trusted GitHub.com repository. Protect the default branch and require review for code, workflow and dependency changes. Install a current GitHub CLI on the coordinator and authenticate with access to read repository contents, dispatch Actions workflows and download their artifacts. The coordinator needs Git and Capillary as well.
2. In GitHub Settings, create the `capillary-signing` environment. Allow only the default branch and require an independent reviewer. Restrict the signing runner group to the trusted repository and the generated release workflow on that branch. A runner label alone does not control access. Keep signing runners away from pull requests, forks and untrusted workflows. If your plan cannot enforce that isolation, use a separate private release repository with trusted writers and isolated signing machines.
3. Install the same Capillary SDK version outside the checkout on each signing machine. Set `CAPILLARY_SDK` in each runner process's environment to the absolute SDK directory containing `capillary` and `capillary.cmd`. Install Git, Python, Blood and the [platform toolchain](../README.md). Run `capillary doctor` as the runner account. On Windows start the runner from a Visual Studio x64 developer environment so it inherits the MSVC and Windows SDK tools. On a Mac use the signing user's session with access to the unlocked Keychain and Finder.
4. Configure [release signing](signing.md) on each machine under the account running Capillary. Set up the Developer ID Application identity and notarization profile on the Mac, and a trusted code-signing certificate with timestamping on Windows. Store the local defaults in `~/.config/capillary/release.json` on each machine. If [automatic updates](updates.md) are enabled, keep the original Sparkle private key in the signing Mac's Keychain. Run a trusted `capillary release --platform host` on each machine to verify signing before automation. This contacts Apple's notary service on macOS and the timestamp service on Windows.
5. Register current self-hosted Actions runners with the additional label `capillary-signing`. Keep the standard OS label (`macOS` or `Windows`, matched case-insensitively). Use one runner per remote target you need. Ensure each runner can execute its signing commands without interactive prompts.
6. From your app directory, generate the workflow once, review it and commit it with the app. Push the reviewed commit to the default branch.

```sh
capillary release-workflow
```

For a nested project, run `capillary release-workflow examples/ink` from the repository root. The generated [workflow template](../tools/release-workflow.yml) binds one app directory to `.github/workflows/capillary-release.yml`. The command refuses to overwrite an existing workflow. If the app moves, update `CAPILLARY_PROJECT` in the workflow to the new repository-relative path.

## Ship a version

Commit the app's version change, release notes, resources and built web frontend. Keep `.capillary/` ignored. Remote releases require a clean project and use a fresh Git archive of the selected commit on every machine. Ignored files, submodule contents, uncommitted files and paths marked `export-ignore` are unavailable. Use ordinary tracked files without links. Make sure release inputs are present in the archive, including generated assets.

```sh
capillary release --platform all
capillary release --platform all --channel beta --notes CHANGELOG.md
```

Approve each job in the protected environment after checking its commit and inputs. The command prints the run URL. Stable files go to `.capillary/distribution/`, other channels to a subdirectory such as `.capillary/distribution/beta/`. Use `--output-dir PATH` to override the exact destination. Add `--publish` with your configured publishing destination to publish from the coordinator only after all requested platforms pass verification.

- Signing flags apply only to a local build. A remote-only request rejects local signing flags. Workers use their own release defaults. Capillary sends no certificate, private key, notarization profile, local output path or publishing credential in workflow inputs. There is no fallback to a test certificate.
- Use committed files inside the project for `--notes`, `--resource` and the Mac `--background`. Their project-relative paths appear in Actions inputs. Keep confidential files outside the app. Use separate host releases for native `--helper` binaries. A `--delta-from` ZIP requires a local Mac job and stays on that Mac.
- GitHub stores the signed files as run artifacts for up to three days, subject to repository policy. Consider who may download them before releasing a private build.

## Verification and recovery

Capillary requests a GitHub run ID at dispatch and checks the workflow path, event, title, branch, attempt and exact commit. The worker checks the installed SDK version, project, checkout and native platform. A successful run must supply its own uniquely named artifact with a matching GitHub SHA-256 digest. Each coordinated receipt records the Git commit in `sourceCommit`. Remote receipts also record the GitHub run ID in `workflowRun`. The coordinator checks both values and the app, channel, version and platform, verifies the expected filenames and every file hash, and checks the app identity inside the ZIP. It also checks the Apple submission IDs or Windows thumbprint are present and validates any update feed against the downloads. Native signature verification runs on the trusted signing machine. Receipt hashes alone cannot establish trust in a compromised runner.

A failed build or verification leaves previous downloads in place. During installation, Capillary backs up replaced files, writes feeds last and restores the previous set on a handled rename failure. The default wait is 5,400 seconds per remote job, including approvals. Use `--build-timeout 7200` to allow a longer queue. The workflow limits execution to 90 minutes. If interrupted or timed out, inspect the printed run URL and cancel any remaining job in Actions before retrying. Start a fresh release from the coordinator. Re-running an old job cannot satisfy a new request.

## Offline checks

From the SDK root, run `python3 tests/multibuild_test.py`. The tests simulate GitHub, Git snapshots and native signing. They cover host-only and remote plans, commit drift, different run IDs, timeouts, failed jobs, artifact tampering, unsafe paths, stale receipts, worker arguments and rollback across targets. They need no certificates, GitHub account or live runner.
