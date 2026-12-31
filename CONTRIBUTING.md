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

## Community programmes

Join [Discussions](https://github.com/dgtlss/capillary-sdk/discussions) to find a collaborator or ask for feedback before opening a pull request.

- **First app.** Follow the installation guide on a clean machine. Share the platform, the command that was unclear and the documentation change that helped you. A small reproducible example makes an excellent first contribution.
- **Registry contributors.** Start with the [plugin review guide](docs/plugin-registry.md) and [submit a plugin](https://usecapillary.com/plugins#submit). For templates, use the [registry guide](docs/registry.md). Include a short demo, a licence, the smallest necessary permission set, checksums, tests and a list of platforms you verified. Changes are reviewed in the SDK repository before inclusion.
- **Built with Capillary.** Share your app in [Show and tell](https://github.com/dgtlss/capillary-sdk/discussions/categories/show-and-tell). Include a public project link, the SDK version, a screenshot with sample data and a short description of what runs in Blood. Tell us if we may feature the screenshot and description on the website. Closed-source apps are welcome.

To contribute performance results, follow the [comparison guide](docs/performance-comparison.md). Share the raw samples, hardware, power source and any changes to the workload. Keep measurements from different machines separate.
