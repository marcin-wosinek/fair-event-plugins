<?php
/**
 * Plugin Name: Fair E2E pinned core
 * Description: Test-only. Turns off WordPress automatic updates, so the wp-env sites keep running the core release `.wp-env.json` pins.
 *
 * WordPress.org offers a newer release candidate as an automatic update to a
 * site on an older one, and the test sites tried to apply it from
 * web-spawned WP-Cron runs during the suite (#2616). CI should test the
 * pinned release, not whatever WordPress.org offers that day, and an update
 * attempt keeps a `wp-cron.php` run, and with it WordPress's `doing_cron`
 * lock, busy for longer than any spec expects.
 *
 * The E2E suite's global setup and teardown (e2e/support/core-pin.js) check
 * the loaded version against the pin.
 *
 * Mounted only into the wp-env instances via .wp-env.json — never shipped.
 *
 * @package FairEventsE2E
 */

defined( 'ABSPATH' ) || exit;

add_filter( 'automatic_updater_disabled', '__return_true' );
