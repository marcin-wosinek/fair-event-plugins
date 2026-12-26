# Formatting

One root-owned runner, `scripts/format.mjs`, formats and checks every file the
repository formats. All entry points call it, so the same file gets the same
bytes whichever one you use.

| Entry point                                              | Scope                                       |
| -------------------------------------------------------- | ------------------------------------------- |
| `npm run format` (root)                                  | All tracked, eligible files                 |
| `npm run format:js` / `format:css` / `format:php` (root) | The same inventory, one formatter group     |
| `npm run format` (inside a workspace)                    | Tracked, eligible files in that workspace   |
| `npm run format:check` (root)                            | Read-only; fails on drift or tooling errors |
| Claude and Codex edit hooks (`scripts/agent-hook.mjs`)   | The edited paths, including untracked files |

## Formatters and configuration

- **JS, JSX, TS, TSX, MJS, CJS, JSON, YAML, CSS, SCSS:** the installed
  `wp-prettier` with the root `.prettierrc` and `.prettierignore`.
- **PHP:** PHPCBF with the root `phpcs.xml`, including its PSR-4 filename
  exception.

Bulk runs enumerate `git ls-files`; the hook passes edited paths so new files
are formatted before they are staged. Every path goes through the same
exclusion filter.

## Exclusions

Never formatted (also listed in `.prettierignore` where Prettier applies):

- Generated or installed output: any `build/`, `dist/`, `node_modules/`
  and `vendor/` segment.
- Copies of other code: `svn/` (WordPress.org checkouts), `wordpress/`
  (WordPress core fixtures) and `legacy-shared/` (shipped historical copies
  that tests load, e.g. `e2e/mu-plugins/lib/legacy-shared`).
- Minified assets (`*.min.js`, `*.min.css`) and `package-lock.json`.
- File types without a configured formatter: Markdown, HTML, XML, `.po`,
  `.pot`, `.mo`, images, spreadsheets and lockfiles other than the above.

The edit guard (`agent-hook.mjs guard`) separately refuses edits under
generated paths (`build/`, `vendor/`, `node_modules/`, `svn/`, `dist/`).

## `format:check`

`npm run format:check` never writes. It fails when Prettier would change a
file, when PHPCS reports a violation PHPCBF can fix, or when a formatter
cannot run. Other PHPCS findings (naming, escaping, docblocks) are counted and
printed as manual lint cleanup; they do not fail the check. Run
`vendor/bin/phpcs` for those.

## Changing the policy

Update `EXCLUDED_SEGMENTS` / `EXCLUDED_FILE_PATTERNS` in `scripts/format.mjs`
and `.prettierignore` together, and extend `scripts/__tests__/format.test.mjs`.

[Forced failure](./does-not-exist-2889.md)
