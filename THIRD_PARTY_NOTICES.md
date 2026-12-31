# Third-party notices

The MIT licence in [LICENSE](LICENSE) covers the Capillary project. The source SDK ships without a compiler, browser runtime or installed package dependencies. Dependencies keep their own terms. When distributing an application, include the notices for the code and assets you ship.

- [Blood 0.0.26](https://github.com/anomalyco/blood/tree/v0.0.26) is a separate toolchain under the [MIT licence](https://github.com/anomalyco/blood/blob/v0.0.26/LICENSE), copyright 2026 Anomaly. Retain its licence and [applicable notices](https://github.com/anomalyco/blood/blob/v0.0.26/THIRD-PARTY-NOTICES.md), including the [Unicode licence](https://github.com/anomalyco/blood/blob/v0.0.26/UNICODE-LICENSE.txt), when distributing covered runtime code or tables.
- Windows builds download the Microsoft WebView2 SDK and nlohmann/json. Keep the [web host notices](native/windows/NOTICES.txt) or [native host notices](native/plain/NOTICES.txt) with the application. The Microsoft WebView2 Runtime and Visual C++ runtime have separate distribution terms.
- macOS applications that enable Sparkle updates include the licence from the pinned Sparkle distribution in the app resources.
- Linux web applications link to system GTK, WebKitGTK and JSON-GLib libraries. Review their terms if bundling them or distributing an image with additional libraries.
- Database and networking helpers have separate Go dependencies listed in [data/go.mod](data/go.mod) and [netkit/go.mod](netkit/go.mod). Include the applicable module licences for any helper you redistribute. Frontend templates, installer tools and benchmark projects download their own dependencies. Check the locked versions and notices for assets included in your build.
