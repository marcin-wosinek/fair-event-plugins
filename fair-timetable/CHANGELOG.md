# fair-timetable

## 0.9.0

### Minor Changes

- b9abcbc: These plugins now require WordPress 7.0 or later, the same minimum as the rest
  of the Fair Event Plugins. Upgrade WordPress before installing this release:
  older WordPress versions won't install it, and those sites stay on the release
  they already have without receiving further fixes.

### Patch Changes

- d264ec1: Show durations with correct singular and plural forms in the Time Slot and Timetable length selectors, for example "1 hora, 30 minutos" instead of "1 horas, 30 minutos" in Spanish, with plural rules for German, French and Polish too.

## 0.8.3

### Patch Changes

- 2fc7bfa: Show long session titles in short time slots in full or visibly shortened with an ellipsis, with the full title on hover, keyboard focus and tap, and keep slots positioned correctly between 601 and 700 pixels wide.

## 0.8.2

### Patch Changes

- ccf96e2: Feature settings screens now build their list of features through one shared implementation. Labels, descriptions, defaults, and locked features forced by `wp-config.php` or always on are unchanged.
- 6fb60c0: Declare compatibility with WordPress 7.2 in the "Tested up to" headers.

## 0.8.1

### Patch Changes

- 1308cee: Feature flags now resolve through the shared Fair Event Plugins library, with no change to existing settings, defaults, wp-config constants or filters. Fair Finance and Fair Events Experimental now bundle the shared library, so Fair Finance shows the shared settings screen even when it is the only active Fair plugin.
- c49a950: Fair plugins now always use the newest copy of the Fair Event Plugins shared library that any active Fair plugin bundles, whatever order the plugins load in. Before, one outdated Fair plugin could quietly break features of the others. An example is Meetup "From URL" imports in Fair Events that filled in no date or time.

    Administrators who can update plugins now see a warning on the Plugins screen and on Fair plugin screens. It names every active Fair plugin that bundles an outdated copy, and it clears once those plugins are updated or deactivated. Fair Timetable 0.8.0 and earlier load their copy early on admin screens, before the newest copy can be chosen. While such a release is active, the updated Fair plugins pause on admin screens instead of running with mismatched code, and an error notice names the plugin to update.

## 0.8.0

### Minor Changes

- 68ef130: Each plugin now ships documentation of its blocks in `block-docs/`, matched
  to the release: `index.json` lists every block the plugin supplies, with its
  owning plugin, block.json, status, and when it is registered, and each block
  has a usage guide and serialized examples that open in the editor without
  validation errors. Site tooling and AI assistants can read these files from
  the installed plugin and compare them with the blocks a site reports through
  WordPress's authenticated `/wp/v2/block-types` endpoint.

## 0.7.1

### Patch Changes

- 6288cd3: Fix the WordPress.org packaging/release workflow to fail instead of silently continuing when the production `composer install` fails, and add a pre-publish check that the built ZIP actually contains `vendor/autoload.php`. Previously a failed dependency install could still produce and ship a ZIP missing `vendor/`, causing a fatal error on activation.

## 0.7.0

### Minor Changes

- 3e696d0: Move the "Bundled translations" toggle out of each plugin's own settings screen into a single shared **Settings → Fair Event Plugins** screen that lists one row per active plugin. Previously saved values keep working unchanged. fair-audience and fair-payments-connector lose their Features tab (bundled-translations was its only entry); fair-timetable loses its whole Settings page; fair-platform loses its Features submenu. fair-events keeps its Features tab for the Ticketing bundle. The experimental companion plugins (fair-events-experimental, fair-audience-experimental, fair-payments-connector-experimental) now always load their bundled translation files instead of waiting on a WordPress.org language pack that will never exist for them.

## 0.6.7

### Patch Changes

- 6973be8: Add Spanish (es_ES) WordPress.org screenshots and linkify GitHub URLs in the readme.

## 0.6.6

### Patch Changes

- 3232aba: Rewrite the readme description to clearly convey what the plugin does, and replace the inlined changelog with a link to CHANGELOG.md on GitHub. The release tooling no longer syncs the changelog into `readme.txt`.

## 0.6.5

### Patch Changes

- f46e6ec: Fix duration labels to be extractable for translation.

## 0.6.4

### Patch Changes

- ead4d69: Upgrade composer/installers from v1 to v2

## 0.6.3

### Patch Changes

- 02cf7b6: Default to WordPress.org language packs; gate `load_plugin_textdomain()` and the
  `wp_set_script_translations()` path behind a new per-plugin `bundled-translations`
  feature flag (resolved through the same constant / master / filter / option /
  default chain as the existing Fair Events features). The flag is exposed in
  each plugin's Settings → Features tab (or Features submenu) and defaults to off.

## 0.6.2

### Patch Changes

- 9cb93a0: Wire fair-timetable into release tooling: stamp build version in PHP header during CI build, and include `languages/` in the SVN trunk copy so bundled translations ship to WordPress.org.

## 0.6.1

### Patch Changes

- 7e7ea9c: Update version tested up to version to 6.9.

## 0.6.0

### Minor Changes

- 769be6b: Add automated hour as adding new time-slots

## 0.5.0

### Minor Changes

- 45729b3: Improve edition UX
- 29d5b69: Rename the block attributes (Hour->Time)

## 0.4.0

### Minor Changes

- 094cb00: Improve the block styling

## 0.3.0

### Minor Changes

- 905f4e4: Refactor timetable blocks

### Patch Changes

- 84fe629: Set correctly supported version

## 0.2.0

Minor fixes

## 0.1.0

Initial version of the plugin.
