# Capillary for VS Code

Open a trusted desktop project folder containing `capillary.json`. Install the Capillary SDK and Blood on your machine. Put the launcher on PATH or set `capillary.executable` to its absolute path in User Settings. On Windows select `capillary.cmd` and start VS Code from the configured Visual Studio developer shell.

Run **Capillary: Generate TypeScript Declarations** from the Command Palette. Start typing `capillary.invoke("`, `capillary.on("` or `capillary.once("` in JavaScript or TypeScript to see suggestions from the generated declarations. Regenerate after changing Blood contracts. No CLI command runs on opening the workspace or saving files.

Use **Capillary: Run in Development** to launch the app. The Tasks terminal displays output and lets you terminate the session. Other commands check the project, inspect grants, run tests and build the app. With several project roots, choose the desired folder when prompted.

Use **Capillary: Check Toolchain** to diagnose missing dependencies, **Capillary: Open Project in Studio** to profile a trusted project, and **Capillary: Open Developer Guide** for the [online reference](https://usecapillary.com/docs#guide-developer-tools).

## Build from source

Use Node.js 22 or later. Run `npm run package` in this directory to download the pinned VSCE tool and build a VSIX. Use **Extensions: Install from VSIX** in VS Code to install the file. Packaging requires no publishing credentials.
