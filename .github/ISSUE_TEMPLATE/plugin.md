---
name: Submit a plugin
about: Request review of a new package or version for the public Capillary directory
title: "[Plugin] "
---

Use the title `[Plugin] @scope/name@1.0.0` with your own name and version. Submit from the GitHub account that owns the source repository and matches your scope.

## Package

Include the scoped package name, version, licence, compatible platforms and SDK range.

## Source

Paste the full commit URL in the form `https://github.com/login/repo/commit/<40-hex-digits>`. Include the package SHA-256 printed by `capillary plugin check`, maintainer details and evidence that you control the requested scope.

## Review

Describe the API, dependencies, required permissions and why each is needed. Include test commands, results and any native build requirements. For updates, list changes in permissions and dependencies.

Submitting a plugin makes this information public. Keep secrets and private paths out of the report. Publication requires maintainer review.
