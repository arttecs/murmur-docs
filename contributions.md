# Contributing to the Murmur documentation

Open a pull request against the branch that describes the release you are documenting. For current stable releases, use `0.x`. For changes that are merged in the package but not yet released, use `next`. The site does not publish `next`. It is merged into `0.x` when the release is tagged.

- Write in English and keep each pull request to one topic.
- On `0.x`, describe released behaviour. Check the examples and defaults against the corresponding [package release](https://github.com/arttecs/murmur/releases).
- On `next`, check them against the package's `main` branch and the Unreleased section of its [changelog](https://github.com/arttecs/murmur/blob/main/CHANGELOG.md).
- Follow the [authoring conventions](./readme.md#authoring) and update [documentation.md](./documentation.md) if you add or rename a topic.
- In the pull request, name the affected release, explain the change, and include the published page URL when available.

If you are reporting an error in the docs, open an issue with the page URL, the section, and what you expected to see. Report package vulnerabilities through the [package security policy](https://github.com/arttecs/murmur/security/policy).
