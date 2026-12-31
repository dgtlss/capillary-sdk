# Contributing to Capillary

Start with the [platform requirements](docs/cli.md#requirements). Fork the repository, clone your fork, create a branch from main and run `./capillary doctor`. On Windows use `.\capillary.cmd` in an x64 Native Tools Command Prompt.

## Check your change

1. Reproduce the behaviour in a small project or an existing example. Add a regression test for a bug fix.
2. Run the checks for the code you changed. For SDK work run `python3 tests/sdk_test.py`. For the renderer run `node --test tests/*.test.mjs`. For a desktop change run `./capillary smoke templates/basic` in a desktop session.
3. Run `python3 tools/verify.py` for full platform coverage. It opens test windows. Linux can use `dbus-run-session -- xvfb-run -a python3 tools/verify.py`.
4. Update the relevant guide and run `./capillary docs build` when changing a public API or command.

## Open a pull request

Explain the user-visible change, the operating systems you tested and any compatibility implications. Include reproduction steps and before-and-after measurements for performance changes. Keep signing material, private logs, generated builds and credentials out of commits. Use [private reporting](SECURITY.md) for security issues.

By contributing, you agree to license your contribution under the project's [MIT licence](LICENSE).
