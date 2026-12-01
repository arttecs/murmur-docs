# Murmur documentation

Murmur delivers Laravel events over Server-Sent Events. Read the published [Murmur documentation](https://murmur.arttecs.com/docs) or browse the [table of contents](./documentation.md) on GitHub.

## Pages and branches

Each topic is a Markdown file at the repository root. The lowercase filename becomes the URL slug. For example, `quick-start.md` serves `/docs/quick-start/`, and `introduction.md` serves `/docs/`. The order and group headings in [documentation.md](./documentation.md) define the site's navigation.

The changelog entry points to the published page because the site generates it from the [package changelog](https://github.com/arttecs/murmur/blob/main/CHANGELOG.md). Keep that entry as an absolute link so it works on GitHub.

Each version line has its own branch. The default branch, `0.x`, documents current stable 0.x releases. The `next` branch collects documentation for unreleased changes and is not published. Send changes to the branch for the version they describe. See the [contribution guide](./contributions.md).

## Authoring

- Start each topic with one plain `# H1` on line one. Follow it with a blank line and one plain-text sentence of 110–155 characters. The site uses that sentence as the article lead and search description.
- Start main sections with `##` and subsections with `###`. Link to other topics with relative paths such as `./redis.md`, and use generated GitHub heading fragments such as `./wire-protocol.md#replay`. Table rows do not have GitHub heading fragments. Link to the surrounding section when referring to a configuration row.
- Use GitHub Markdown tables and blockquote alerts with `[!NOTE]`, `[!TIP]`, `[!WARNING]`, or `[!CAUTION]`.
- Give each code fence a language. Add `filename=".env"` to show a filename and `{2,4-6}` to highlight one-based lines or ranges. Add a distinct `tab="…"` label to each consecutive alternative. Add the same `group="…"` to the alternatives if the choice should carry across pages. GitHub displays the fences individually.

## Preview and checks

Preview a change with GitHub's Markdown rendering, which shows the headings, tables, alerts, and code fences the site uses. The published site is rebuilt from this repository after a change is merged.

Run `node .github/scripts/check-links.mjs` from this repository to check the navigation, each topic's title and lead sentence, and the relative links. The site build fails on a topic that breaks the title and lead rule, so the check enforces it on every pull request.

The documentation is available under the [MIT License](./license.md).
