# PHP Patterns for Fair Event Plugins

Reusable PHP patterns and best practices for WordPress plugin development in this monorepo.

## Supported PHP Versions

Each plugin declares the oldest PHP version its shipped code and locked
production dependencies run on. These minimums only change deliberately,
with a changeset that tells site owners to upgrade first. Upgrading test
tooling is never a reason to raise one.

| Workspace                                        | Minimum PHP |
| ------------------------------------------------ | ----------: |
| fair-events, fair-events-shared (`php/` package) |         7.4 |
| fair-payments-connector, fair-platform           |         8.2 |
| fair-audience                                    |         8.3 |
| Every other plugin                               |         8.0 |

The minimum is written down in four places, and they must agree:

1. `require.php` in the workspace `composer.json`, whose lower bound is the
   minimum (e.g. `>=7.4 <9.0` or `^8.2`).
2. `config.platform.php` in the same file, so Composer resolves the lockfile
   for the oldest supported runtime instead of the contributor's PHP. The
   shared package has no dependencies and omits it.
3. `Requires PHP:` in the main plugin file header.
4. `Requires PHP:` in `readme.txt`.

`scripts/php-compat.mjs` holds the table above as `POLICY`. `npm run
validate:php-compat` fails when any declaration disagrees with it, and CI
runs it on every pull request. A new workspace needs a `POLICY` entry.

Shared code must run on the lowest minimum of any plugin that bundles it.
The shared package therefore stays on PHP 7.4 syntax and APIs.

When a dependency update needs a newer PHP than a plugin supports, update
only that package to a release that still supports the minimum (`composer
update vendor/package` keeps the existing constraint). Never install with
`--ignore-platform-req(s)` to get past the conflict. If no compatible release
exists, raising that plugin's minimum is a separate, documented decision.
fair-audience moved from PHP 8.0 to 8.2 this way, because PhpSpreadsheet 5
needs 8.2, and then to 8.3, because ZipStream-PHP 3.2 needs 8.3.

CI checks every minimum on the real runtime (see
[TESTING.md § PHP versions](./TESTING.md#php-versions)). Contributors still
need PHP 8.4+ to run the PHPUnit suites, which is separate from what the
plugins support.

The development and CI WordPress environments (wp-env, the Docker Compose
dev stack and the default CI jobs) run PHP 8.5. That is also separate from
the minimums: moving it never raises a plugin's supported version.

## Database Query Patterns

### Using `wpdb::prepare()` with Table Names

**IMPORTANT**: Always use `wpdb::prepare()` with the `%i` identifier placeholder for table and column names to prevent SQL injection.

#### Basic Pattern

```php
<?php
global $wpdb;

$table_name = $wpdb->prefix . 'fair_groups';

$results = $wpdb->get_results(
    $wpdb->prepare(
        "SELECT * FROM %i WHERE status = %s ORDER BY name ASC",
        $table_name,
        'active'
    ),
    ARRAY_A
);
```

#### Available Placeholders

| Placeholder | Type       | Use For                   | Example                  |
| ----------- | ---------- | ------------------------- | ------------------------ |
| `%i`        | Identifier | Table names, column names | `%i`, `WHERE %i = %s`    |
| `%s`        | String     | Text values               | `'active'`, `'John Doe'` |
| `%d`        | Integer    | Whole numbers             | `42`, `123`              |
| `%f`        | Float      | Decimal numbers           | `3.14`, `99.99`          |
| `%%`        | Literal    | Escape percentage sign    | `LIKE '%%example%%'`     |

#### Multiple Identifiers and Values

```php
<?php
$table_name = $wpdb->prefix . 'fair_memberships';
$column = 'user_id';
$status = 'active';
$min_id = 100;

$results = $wpdb->get_results(
    $wpdb->prepare(
        "SELECT * FROM %i WHERE %i = %d AND status = %s",
        $table_name,
        $column,
        $min_id,
        $status
    )
);
```

#### Using ORDER BY with Column Names

```php
<?php
$table_name = $wpdb->prefix . 'fair_events';
$order_column = 'created_at';

$results = $wpdb->get_results(
    $wpdb->prepare(
        "SELECT * FROM %i WHERE status = %s ORDER BY %i DESC",
        $table_name,
        'published',
        $order_column
    )
);
```

#### **CRITICAL**: Always Call `prepare()` Directly Inside Query Methods

**IMPORTANT**: To avoid PHP CodeSniffer lint errors (`WordPress.DB.PreparedSQL.NotPrepared`), always call `$wpdb->prepare()` **directly inside** the query method call. Never store the prepared query in a variable first.

**Why?** The WordPress Coding Standards linter can only detect that a query is safe when it sees `$wpdb->prepare()` called directly. When you store the prepared query in a variable, the linter sees only the variable being passed and flags it as potentially unsafe.

```php
<?php
global $wpdb;
$table_name = $wpdb->prefix . 'fair_groups';

// ❌ WRONG - Prepare in variable first (triggers lint error)
$query = $wpdb->prepare(
    'SHOW TABLES LIKE %s',
    $table_name
);
$exists = $wpdb->get_var( $query ) === $table_name;

// ✅ CORRECT - Prepare directly inside query method
$exists = $wpdb->get_var(
    $wpdb->prepare(
        'SHOW TABLES LIKE %s',
        $table_name
    )
) === $table_name;
```

**More Examples:**

```php
<?php
// ❌ WRONG - Variable storage
$query = $wpdb->prepare(
    "SELECT * FROM %i WHERE status = %s",
    $table_name,
    'active'
);
$results = $wpdb->get_results( $query );

// ✅ CORRECT - Inline prepare
$results = $wpdb->get_results(
    $wpdb->prepare(
        "SELECT * FROM %i WHERE status = %s",
        $table_name,
        'active'
    )
);
```

```php
<?php
// ❌ WRONG - Variable storage
$count_query = $wpdb->prepare(
    "SELECT COUNT(*) FROM %i WHERE status = %s",
    $table_name,
    'pending'
);
$count = $wpdb->get_var( $count_query );

// ✅ CORRECT - Inline prepare
$count = $wpdb->get_var(
    $wpdb->prepare(
        "SELECT COUNT(*) FROM %i WHERE status = %s",
        $table_name,
        'pending'
    )
);
```

**Key Rule**: If you're calling `$wpdb->prepare()`, pass the result **directly** to the query method (`get_results()`, `get_var()`, `get_row()`, `query()`, etc.) in the same statement.

#### JOIN Queries with Multiple Tables

```php
<?php
$memberships_table = $wpdb->prefix . 'fair_memberships';
$groups_table = $wpdb->prefix . 'fair_groups';
$user_id = 123;

$results = $wpdb->get_results(
    $wpdb->prepare(
        "SELECT m.*, g.name as group_name
         FROM %i AS m
         INNER JOIN %i AS g ON m.group_id = g.id
         WHERE m.user_id = %d",
        $memberships_table,
        $groups_table,
        $user_id
    )
);
```

#### INSERT with wpdb::insert()

```php
<?php
$table_name = $wpdb->prefix . 'fair_groups';

$wpdb->insert(
    $table_name,
    array(
        'name' => 'New Group',
        'status' => 'active',
        'created_at' => current_time( 'mysql' ),
    ),
    array(
        '%s',  // name
        '%s',  // status
        '%s',  // created_at
    )
);
```

#### UPDATE with wpdb::update()

```php
<?php
$table_name = $wpdb->prefix . 'fair_memberships';

$wpdb->update(
    $table_name,
    array(
        'status' => 'inactive',
        'ended_at' => current_time( 'mysql' ),
    ),
    array(
        'id' => 42,
    ),
    array(
        '%s',  // status
        '%s',  // ended_at
    ),
    array(
        '%d',  // id
    )
);
```

#### Array of Values (IN Clause)

```php
<?php
$table_name = $wpdb->prefix . 'fair_groups';
$group_ids = array( 1, 2, 3, 5, 8 );

// Create placeholders for each ID
$placeholders = implode( ', ', array_fill( 0, count( $group_ids ), '%d' ) );

// Merge table name and values
$prepare_values = array_merge( array( $table_name ), $group_ids );

$results = $wpdb->get_results(
    $wpdb->prepare(
        "SELECT * FROM %i WHERE id IN ( $placeholders )",
        $prepare_values
    )
);
```

### What NOT to Use

#### ❌ NEVER store prepared queries in variables before executing

```php
<?php
// ❌ WRONG - Triggers phpcs lint error
$query = $wpdb->prepare(
    'SELECT * FROM %i WHERE id = %d',
    $table_name,
    $id
);
$result = $wpdb->get_row( $query );

// ✅ CORRECT - Inline prepare call
$result = $wpdb->get_row(
    $wpdb->prepare(
        'SELECT * FROM %i WHERE id = %d',
        $table_name,
        $id
    )
);
```

**Why?** PHP CodeSniffer cannot trace that the `$query` variable is safe. It only recognizes `$wpdb->prepare()` when called directly inside the query method.

#### ❌ NEVER use `esc_sql()` for table/column names

```php
<?php
// ❌ WRONG - Still vulnerable to SQL injection
$table_name = esc_sql( $wpdb->prefix . 'fair_groups' );
$wpdb->get_results( "SELECT * FROM {$table_name}" );
```

**Why?** `esc_sql()` only escapes values within quotes, NOT identifiers like table/column names.

#### ❌ NEVER interpolate variables directly

```php
<?php
// ❌ WRONG - Vulnerable to SQL injection
$table_name = $wpdb->prefix . 'fair_groups';
$status = $_GET['status'];
$wpdb->get_results( "SELECT * FROM {$table_name} WHERE status = '{$status}'" );
```

### Requirements (WordPress 6.2+)

The `%i` identifier placeholder was introduced in **WordPress 6.2**. This project requires WordPress 6.7+, so `%i` is always available.

### References

- [wpdb::prepare() Official Documentation](https://developer.wordpress.org/reference/classes/wpdb/prepare/)
- [esc_sql() Limitations](https://developer.wordpress.org/reference/functions/esc_sql/)
- [WordPress Plugin Security: Common Issues](https://developer.wordpress.org/plugins/wordpress-org/common-issues/)

## Options Read on Every Request

WordPress preloads every autoloaded option with one query. Any other
`get_option()` runs a query of its own, **including for an option that
doesn't exist**: a missing option is remembered only for the current
request. So code that runs on every request (`plugins_loaded`, `init`,
`wp_connectors_init`, a dispatcher's `init()`) must not read an option that
may be missing or isn't autoloaded. Each such read adds a query to every
page, for every visitor, on every site
([#2525](https://github.com/marcin-wosinek/fair-event-plugins/issues/2525)).

Pick one of these instead, per setting:

| The value is…                                            | Do this                                                                                                                                                                                                                                                                                                             |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Small state checked on every request                     | Store it autoloaded, and store an explicit empty or "not installed" value instead of deleting it, so the check reads the preloaded copy. Write the first default without overwriting a concurrent writer: under the feature's lock, or with `INSERT IGNORE` (see `PauseAlert::ensure_preloaded()`, `TeamMemberRepository::record_not_installed()`). |
| Needed only for a one-time format move                   | Run it as a step of the plugin's database upgrade, recording the version only once the rewrite reads back (see `SaleAlertSettings::upgrade_format()`). Readers keep accepting the old shape while the step is pending.                                                                                                |
| Needed only to keep cron events in place                 | Check it in the hourly maintenance run (`Notifications::MAINTENANCE_HOOK`), on activation, and when the setting is saved, not on every request.                                                                                                                                                                       |
| A credential, a job list, a log, or anything that grows  | Never autoload it. Read it only where it's used: the admin screen, the send, the cron job. Build anything shown on every request from overrides that need no query (environment variable, constant), as the Meta and WhatsApp connectors do.                                                                          |

Registering hooks is free; reading settings inside the hook's callback is
fine. To check a change, trace a public page on a fresh database with
`SAVEQUERIES` and look for `SELECT option_value FROM … WHERE option_name =`
lines ([PERFORMANCE.md](./PERFORMANCE.md)). Remove any new preloaded
default in the plugin's `uninstall.php`.

## Additional PHP Patterns

### Security: Prevent Direct File Access

Always include at the top of every PHP file:

```php
<?php
/**
 * File description
 *
 * @package PluginName
 */

namespace PluginName\Path;

defined( 'WPINC' ) || die;
```

### PSR-4 Autoloading

**Namespace to Directory Mapping**:

- Namespace: `FairAudience\API\EventParticipantsController`
- File path: `fair-audience/src/API/EventParticipantsController.php`

**Rules**:

- Use uppercase for acronyms in directories: `src/API/` (not `src/Api/`)
- Match namespace casing exactly to directory names
- Case-sensitive on Linux (production) even though macOS (development) is case-insensitive

### Nonce Verification

```php
<?php
// Verify nonce for form submissions
if ( ! isset( $_POST['my_nonce'] ) || ! wp_verify_nonce( sanitize_text_field( wp_unslash( $_POST['my_nonce'] ) ), 'my_action' ) ) {
    wp_die( esc_html__( 'Security check failed', 'plugin-slug' ) );
}
```

### Sanitizing User Input

```php
<?php
// Text fields
$name = sanitize_text_field( wp_unslash( $_POST['name'] ) );

// Textarea
$description = sanitize_textarea_field( wp_unslash( $_POST['description'] ) );

// Email
$email = sanitize_email( wp_unslash( $_POST['email'] ) );

// Integer
$user_id = absint( $_POST['user_id'] );

// Array of integers
$ids = array_map( 'absint', (array) $_POST['ids'] );
```

### Escaping Output

```php
<?php
// HTML content
echo esc_html( $text );

// HTML attributes
echo '<div class="' . esc_attr( $class ) . '">';

// URLs
echo '<a href="' . esc_url( $url ) . '">';

// JavaScript strings
echo '<script>var name = "' . esc_js( $name ) . '";</script>';

// Translated and escaped
esc_html_e( 'Settings page', 'plugin-slug' );
echo esc_html__( 'Settings page', 'plugin-slug' );
```

### Debugging and Logging

**IMPORTANT**: Always wrap `error_log()` calls in a `WP_DEBUG` check. Never leave debug logging active in production code.

#### Safe Error Logging Pattern

**Option 1: Inline with WP_DEBUG check and phpcs suppression**

```php
<?php
// Simple message
if ( defined( 'WP_DEBUG' ) && WP_DEBUG ) {
    // phpcs:ignore WordPress.PHP.DevelopmentFunctions.error_log_error_log
    error_log( 'Debug message: Something happened' );
}

// Logging arrays or objects
if ( defined( 'WP_DEBUG' ) && WP_DEBUG ) {
    // phpcs:ignore WordPress.PHP.DevelopmentFunctions.error_log_error_log
    error_log( print_r( $my_array, true ) );
}
```

**Option 2: Helper function with phpcs suppression**

```php
<?php
// Helper function for consistent logging
function my_plugin_debug_log( $message ) {
    if ( defined( 'WP_DEBUG' ) && WP_DEBUG ) {
        // phpcs:ignore WordPress.PHP.DevelopmentFunctions.error_log_error_log
        if ( is_array( $message ) || is_object( $message ) ) {
            error_log( print_r( $message, true ) );
        } else {
            error_log( $message );
        }
    }
}

// Usage
my_plugin_debug_log( 'User action performed' );
my_plugin_debug_log( $user_data );
```

#### What NOT to Use

```php
<?php
// ❌ WRONG - Unconditional logging in production
error_log( 'Debug message' );

// ❌ WRONG - Modifying error reporting in plugin code
error_reporting( E_ALL );
ini_set( 'display_errors', 1 );
```

**Why?**

- Unconditional `error_log()` calls run in production and can fill logs with debug messages
- Modifying `error_reporting()` or `ini_set()` in plugins interferes with site-wide debugging configuration
- Debug logs can contain sensitive information and should only be used in development

#### Recommended wp-config.php Setup

**Development/Staging:**

```php
define( 'WP_DEBUG', true );
define( 'WP_DEBUG_LOG', true );      // Logs to wp-content/debug.log
define( 'WP_DEBUG_DISPLAY', false ); // Don't show errors on screen
define( 'SCRIPT_DEBUG', true );      // Use unminified JS/CSS
```

**Production:**

```php
define( 'WP_DEBUG', false );
```

#### References

- [Debugging in WordPress – Advanced Administration Handbook](https://developer.wordpress.org/advanced-administration/debug/debug-wordpress/)
- [WordPress Plugin Security: Common Issues](https://developer.wordpress.org/plugins/wordpress-org/common-issues/)

## Shared Package (`fair-events-shared`)

`fair-events-shared/php` is a Composer path package (`fair-events/shared`,
namespace `FairEventsShared\`) consumed by several plugins via a `path`
repository in each consumer's `composer.json`. Each plugin bundles its own
copy under its own `vendor/`, resolved independently by Composer.

### Newest copy wins (#2181)

PHP loads each `FairEventsShared\` class once per request, so the copies
cannot coexist. `fair-events-shared/php/bootstrap.php` (the global class
`Fair_Events_Shared_Loader`, outside the namespace) makes the newest copy
the only source:

1. **Registration, while main files load.** Each consumer requires its own
   `vendor/autoload.php`, then its copy's `vendor/fair-events/shared/bootstrap.php`,
   and calls `\Fair_Events_Shared_Loader::register()` with `plugin_file`,
   `package_dir` and `messages` (its `Core\SharedLibraryMessages::message`).
   The first copy of the file to load defines the class; later copies only
   register. The version is read from the copy's `composer.json`.
2. **Selection, on `plugins_loaded` at priority `PHP_INT_MIN`.** The highest
   version (`version_compare()`) is selected; equal versions use the first
   registered identical copy. Shared PSR-4 and classmap entries are removed
   from every registered Composer loader (other namespaces stay), and a
   prepended autoloader serves `FairEventsShared\` from the selected copy
   only, so a class missing from it never falls through to an older copy.
3. **Use, from `plugins_loaded` priority 0.** Consumers start through
   `\Fair_Events_Shared_Loader::when_ready( __FILE__, $init )` (runs at
   priority 0, or immediately on an activation request) or check
   `\Fair_Events_Shared_Loader::is_ready( __FILE__ )` in their own
   `plugins_loaded` callback (Fair Payments Connector and its Experimental
   plugin keep priority 10; the Audience and Events Experimental plugins
   keep priority 5 behind their missing-parent guard). Nothing may touch a shared class before that:
   not the main file, constructors, activation callbacks or upgrade
   routines. Ownership constants and activation/deactivation registrations
   stay in the main file. Fair Events' notification boot still runs at
   `plugins_loaded` 20.

Fair Calendar Button is the only plugin that doesn't bundle the package,
and it doesn't use it. Fair Finance and Fair Events Experimental bundle it
since #2229 (their feature flags delegate to `FeatureFlags`); Finance still
runs on its own, and Events Experimental still stays off when Fair Events is
missing or paused.

**Feature registries.** Each plugin's `Core\Features` extends
`FairEventsShared\FeatureRegistry` and declares only its `registry()`, its
`configuration()` (option, constant prefix, master constant, filter), and
optionally `translated_copy()` with literal `__()` calls in its own textdomain.
The base supplies `is_enabled()`, `is_forced()` and `sanitize_option()`, plus
protected `snapshot()` and `bundled_languages_path()` for plugins that expose
`all()` or `script_translations_path()`. Keep `registry()` and
`configuration()` free of translation calls so `is_enabled()` stays safe before
`init`.

**Early-loaded classes.** PHP can't replace a loaded class. If a shared
class, interface or trait already loaded from a copy other than the
selected version when selection runs, the request is a **conflict**:
nothing is redirected, the provenance (symbol → file, via reflection) is
recorded, `is_ready()` stays false and every registered plugin skips its
initialization for that request. Already-running legacy code keeps its own
classes, best effort. Fair Audience also skips its batch repairs, which go
through other plugins' models; its schema migrations don't use shared
classes and still run.

**Notices.** Users with `update_plugins` see them on the Plugins screens
(site and network) and Fair plugin screens (`fair-…` pages, `fair_…` post
types), recomputed every request and not dismissible:

- an error naming the paused plugins and the plugin whose copy loaded first,
  when selection conflicted;
- one warning naming every active plugin bundling an older copy than the
  one in use (plugins already named in the error are not repeated).

The selected copy's plugin supplies the wording, in its own text domain;
the bootstrap itself carries no translatable strings.

**Supported combinations.**

| Combination                                                       | Guarantee                                                               |
| ----------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Updated plugins only (any versions, any load order)               | Newest copy serves every shared class                                   |
| One updated plugin                                                | Its own copy, as before                                                 |
| Updated plugins + audited legacy release, no early class          | Newest copy wins; the legacy loader can't override it; outdated warning |
| Updated plugins + audited legacy release that loads a class early | Conflict: updated plugins paused for that request, error notice         |
| Other historical releases, or only legacy plugins                 | No guarantee                                                            |

The audited legacy releases, as shipped on wordpress.org:

| Release                | Bundled shared version | Loads a shared class early               |
| ---------------------- | ---------------------- | ---------------------------------------- |
| `fair-timetable@0.7.0` | 0.2.1                  | On admin requests (`Admin\SettingsPage`) |
| `fair-timetable@0.7.1` | 0.2.6                  | On admin requests (`Admin\SettingsPage`) |
| `fair-timetable@0.8.0` | 0.2.10                 | On admin requests (`Admin\SettingsPage`) |

0.7.1's lock file names 0.2.5, but the shipped copy declares 0.2.6. Their
shipped vendor trees are test fixtures in
`e2e/mu-plugins/lib/legacy-shared/`, exercised by
`fair-events/src/API/__tests__/SharedLibraryLoader.api.spec.js` and
`e2e/shared-library-notices.spec.js`; the selection rules themselves are
covered by `fair-events/__tests__/Shared/SharedLibraryLoaderTest.php`.

Known limits: a legacy plugin activated mid-request registers its Composer
loader after selection and may serve its own classes for that one request;
a plugin activated late with a newer copy waits for the next request
(`is_ready()` is false for it); Composer APCu class caching is not
supported.

**The bootstrap is a protocol.** Whichever copy loads first runs for every
plugin, including newer ones. Keep it free of shared classes and
translations, PHP 7.4 compatible, and never change the meaning of an
existing method, argument or registration key; add new keys and methods
only, and bump `PROTOCOL` if old copies must be detected.

**Additive-only — backward compatibility is the contract.** Newest-wins
means older plugins run against newer shared code, and a conflicted or
unsupported request can still run newer callers against an older copy.
Never change an existing shared method's signature (params, return type, or
removal), its behaviour for existing callers, or a class's place in the
namespace; ship new capability as a new class or a new method instead, and
keep old ones working for older callers.

A new key in an existing `$args` array is a call-shape change too, and a
quieter one: an older copy ignores the key instead of failing. #2126's
booking message was dropped from confirmations this way until it moved to
the new `BookingConfirmationEmail` class.

**After editing anything shipped under `fair-events-shared/php/` (`src/`
or `bootstrap.php`), bump the `version` in
`fair-events-shared/php/composer.json` and run `npm run
composer:update:shared`** (runs `composer update fair-events/shared` in every
consumer workspace) before committing. `composer install` only re-mirrors a
`path`-type dependency when the lock file's version/reference for that
package changes — if the version isn't bumped, consumers' vendor copies
(including CI's restored vendor cache) silently keep the _old_ shared code
even though the source changed, with no install error to flag it. This broke
CI once already (class-not-found on a plugin whose cached vendor still had
the pre-edit copy). If you scaffold a new plugin that consumes the shared
package, make sure its `package.json` gets a `composer:update:shared` script
too (see [ADDING_NEW_PLUGIN.md](./ADDING_NEW_PLUGIN.md)) — two plugins were
found missing it. The bump is load-bearing: selection compares declared
versions, so a forgotten bump lets an older copy with the same number win.
`npm run validate:shared-version` (CI Repository validation job) fails when shipped shared
PHP changed without a higher version, or when a consumer's tracked
`composer.lock` names another version. A new consumer also needs the
registration and deferred start described above, and a
`Core\SharedLibraryMessages` class.

### Monetary totals: `LineItemTotals`

Every amount derived from a list of quantities and unit amounts goes through
`FairEventsShared\LineItemTotals` — never a hand-written `$price * $quantity`
or a bare `round()`:

- `normalize_amount( $amount )` — two decimals, rounded **half up**
  (`PHP_ROUND_HALF_UP`: a value exactly halfway moves away from zero, so
  `0.005` → `0.01` and `-0.005` → `-0.01`).
- `line_total( $quantity, $unit_amount )` — the unit amount is normalized
  first, then the extended total.
- `total( $line_items )` — the sum of the normalized line totals, normalized.
- `amounts_match( $a, $b )` — compares whole cents, never raw floats.

Quantities are integers (a line without one counts once); negative amounts
are kept, so a discount is an ordinary line. Two decimals apply to every
supported currency.

**Build the line items first, then decide.** A signup flow builds the exact
line-item array it will pass to `TransactionAPI::create_transaction()` and
takes the amount it stores, its free-versus-paid decision (`$total > 0`) and
the amount it returns to the buyer from `LineItemTotals::total()` of that
array. It passes the total as `expected_amount`, so a transaction for any
other amount is refused. Rounding only a final sum is not enough: the ledger
stores each line with two decimals, and a total rounded once can disagree
with its own rows.

## Code Quality Standards

Formatting is automatic — see [CLAUDE.md § Formatting & Build](./CLAUDE.md#formatting--build)
for the hook setup and the pre-commit `npm run format` rule.

### PHP Coding Standards

```bash
cd fair-plugin-name
vendor/bin/phpcs  # Check PHP code style
```

## Shared Settings Screen: `fair_event_plugins_settings_fields`

`FairEventsShared\Admin\SettingsPage` (in the `fair-events-shared/php`
Composer package) registers a single **Settings → Fair Event Plugins**
screen, shared by every active Fair plugin. Plugins never call into the
class directly — each pushes plain-array field descriptors through a filter,
so the extension point tolerates version skew: if two active plugins bundle
different versions of `fair-events-shared`, only one copy of the
`SettingsPage` class is ever loaded (normally the newest, see
[Newest copy wins](#newest-copy-wins-2181); an outdated legacy plugin can
still load its own first), and every other plugin's fields are just arrays that
copy can read regardless of which version registered them.

**Registering a field** — call this once per plugin, guarded by `is_admin()`,
from initialization that runs after shared-library selection (never while
the main file loads):

```php
if ( is_admin() ) {
    if ( class_exists( '\FairEventsShared\Admin\SettingsPage' ) ) {
        \FairEventsShared\Admin\SettingsPage::boot();
    }
    add_filter( 'fair_event_plugins_settings_fields', array( $this, 'register_shared_settings_fields' ) );
}

// ...

public function register_shared_settings_fields( $fields ) {
    $fields[] = array(
        'section'       => 'translations',
        'section_title' => __( 'Translations', 'my-plugin' ), // first registrant for a section wins the title
        'id'            => 'my-plugin/bundled-translations',   // unique across every plugin
        'option'        => Features::OPTION,                    // the plugin's own option name
        'key'           => 'bundled-translations',               // key within that option's array
        'label'         => __( 'My Plugin', 'my-plugin' ),
        'description'   => __( 'Load .mo/.json files shipped with the plugin…', 'my-plugin' ),
        'value'         => Features::is_enabled( 'bundled-translations' ),
        'locked'        => Features::is_forced( 'bundled-translations' ),
        'locked_note'   => __( 'Forced by a wp-config constant — change it there.', 'my-plugin' ),
    );
    return $fields;
}
```

**Field shape**: `id` (string, unique), `option` (the option name to write),
`key` (the array key inside that option), `label`, `description`, `value`
(bool), `locked` (bool — the shared save handler drops writes to locked
fields server-side, not just in the markup), `locked_note`, `section` and
`section_title` (fields sharing a `section` are grouped under one heading;
whichever field registers first for that section's title wins).

**Version-skew rules**:

- Only ever push plain arrays through the filter — never call a method on
  `FairEventsShared\Admin\SettingsPage` directly, and never assume a
  specific version's shape beyond the fields documented above.
- Guard `SettingsPage::boot()` behind `class_exists()` so a plugin whose own
  bundled copy predates this feature doesn't fatal.
- Storage stays per-plugin (`fair_{plugin}_features` etc.) — the shared
  screen never introduces a new option of its own.
- A plugin registering a field must attach its option's `sanitize_callback`
  (via `register_setting()`) on `admin_init`, not only `rest_api_init` —
  the shared screen saves through a plain admin POST, outside REST, so a
  `sanitize_option_{$option}` filter that's only wired to `rest_api_init`
  never runs for that write path. See `register_feature_settings()` in
  fair-audience's and fair-payments-connector's `Settings.php` for the
  pattern: the features-option registration is split out of the REST-only
  `register_settings()` method and hooked on both `rest_api_init` and
  `admin_init`.

**No translatable strings in the shared package itself** — but that splits
into three distinct sources on the rendered screen:

- Row strings (`label`, `description`, `locked_note`) come from the
  registering plugin's own textdomain. This sidesteps the
  just-in-time-textdomain trap ([I18N_SETUP.md](./I18N_SETUP.md)) — filter
  callbacks run at render time (after `init`), so a plugin's own `__()`
  calls inside `register_shared_settings_fields()` are safe.
- Chrome strings (`Settings saved.`, the "Sorry, you are not allowed to
  access this page." 403 message, `submit_button()`'s "Save Changes") are
  wrapped in domain-less `__()`/`esc_html__()` calls, which resolve against
  WordPress core's own **default** textdomain — every locale gets them for
  free, with no textdomain of its own for the shared package.
- The page/menu title, "Fair Event Plugins", is left untranslated on
  purpose: it's a brand name, not UI copy.

## See Also

- [CLAUDE.md](./CLAUDE.md) - Main project documentation
- [REST_API_BACKEND.md](./REST_API_BACKEND.md) - REST API security patterns
- [REST_API_USAGE.md](./REST_API_USAGE.md) - Frontend API usage patterns
- [REACT_ADMIN_PATTERN.md](./REACT_ADMIN_PATTERN.md) - React admin page patterns
- [TESTING.md](./TESTING.md) - Testing architecture and patterns
