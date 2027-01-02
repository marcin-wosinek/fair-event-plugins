<?php
/**
 * Plugin Name: Fair Form
 * Plugin URI: https://github.com/marcin-wosinek/fair-event-plugins
 * Description: Form blocks and answer data layer for Fair Event Plugins.
 * Version: 1.9.0
 * Author: Marcin Wosinek
 * Author URI: https://github.com/marcin-wosinek
 * License: Private
 * Text Domain: fair-form
 * Domain Path: /languages
 * Requires at least: 7.0
 * Requires PHP: 8.0
 *
 * @package FairForm
 */

namespace FairForm;

defined( 'ABSPATH' ) || die;

// Plugin constants.
define( 'FAIR_FORM_VERSION', '1.9.0' );
define( 'FAIR_FORM_FILE', __FILE__ );
define( 'FAIR_FORM_DIR', plugin_dir_path( __FILE__ ) );
define( 'FAIR_FORM_URL', plugin_dir_url( __FILE__ ) );

// Composer autoloader.
require_once __DIR__ . '/vendor/autoload.php';

// Every Fair plugin bundles the shared library. Each copy registers here,
// the newest is selected on plugins_loaded, and this plugin uses shared
// classes only after that (see PHP_PATTERNS.md § Shared Package).
require_once __DIR__ . '/vendor/fair-events/shared/bootstrap.php';
\Fair_Events_Shared_Loader::register(
	array(
		'plugin_file' => __FILE__,
		'package_dir' => __DIR__ . '/vendor/fair-events/shared',
		'messages'    => array( \FairForm\Core\SharedLibraryMessages::class, 'message' ),
	)
);

// Initialize plugin once the shared library is selected.
use FairForm\Core\Plugin;
\Fair_Events_Shared_Loader::when_ready(
	__FILE__,
	static function () {
		Plugin::instance();
	}
);

/**
 * Activation hook.
 */
function fair_form_activate() {
	require_once ABSPATH . 'wp-admin/includes/upgrade.php';
	dbDelta( \FairForm\Database\Schema::get_questionnaire_submissions_table_sql() );
	dbDelta( \FairForm\Database\Schema::get_questionnaire_answers_table_sql() );
	Plugin::activate();

	// Profiles may have been deleted while this plugin was inactive, so its
	// participant links are examined again (#2943). Named literally: shared
	// classes aren't available during activation.
	delete_option( 'fair_participant_link_repair_fair-form' );

	// Record the DB version set during activation so maybe_upgrade_db knows
	// that existing steps are already applied on fresh installs.
	update_option( 'fair_form_db_version', FAIR_FORM_VERSION );
}
register_activation_hook( __FILE__, __NAMESPACE__ . '\\fair_form_activate' );

/**
 * Deactivation hook.
 */
function fair_form_deactivate() {
	Plugin::deactivate();
}
register_deactivation_hook( __FILE__, __NAMESPACE__ . '\\fair_form_deactivate' );

/**
 * Apply incremental database migrations for existing installs.
 *
 * DbDelta cannot reliably flip NOT NULL to NULL on existing columns; those
 * changes are applied here with guarded ALTER TABLE statements instead.
 */
function fair_form_maybe_upgrade_db() {
	$db_version = get_option( 'fair_form_db_version', '0' );

	if ( version_compare( $db_version, '0.2.0', '<' ) ) {
		global $wpdb;

		$submissions_table = $wpdb->prefix . 'fair_audience_questionnaire_submissions';
		$answers_table     = $wpdb->prefix . 'fair_audience_questionnaire_answers';

		// Make participant_id nullable so submissions can exist without a Participant.
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery
		$wpdb->query(
			$wpdb->prepare( 'ALTER TABLE %i MODIFY participant_id BIGINT UNSIGNED NULL', $submissions_table )
		);

		// Add 'email' to the question_type ENUM so email-field answers persist correctly.
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery
		$wpdb->query(
			$wpdb->prepare( "ALTER TABLE %i MODIFY question_type ENUM('radio','checkbox','short_text','long_text','select','number','date','multiselect','file_upload','email') NOT NULL DEFAULT 'short_text'", $answers_table )
		);

		update_option( 'fair_form_db_version', '0.2.0' );
	}

	if ( version_compare( $db_version, '0.3.0', '<' ) ) {
		global $wpdb;

		$answers_table = $wpdb->prefix . 'fair_audience_questionnaire_answers';

		// Add 'url' to the question_type ENUM so URL-field answers persist
		// correctly, and 'phone' (a pre-existing gap left by the 0.2.0 step)
		// in the same ALTER TABLE statement.
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery
		$wpdb->query(
			$wpdb->prepare( "ALTER TABLE %i MODIFY question_type ENUM('radio','checkbox','short_text','long_text','select','number','date','multiselect','file_upload','email','phone','url') NOT NULL DEFAULT 'short_text'", $answers_table )
		);

		update_option( 'fair_form_db_version', '0.3.0' );
	}

	if ( version_compare( $db_version, '0.5.0', '<' ) ) {
		global $wpdb;

		$answers_table = $wpdb->prefix . 'fair_audience_questionnaire_answers';

		// Add 'datetime' to the question_type ENUM so Date & Time question
		// answers persist correctly ('date' is already present).
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery
		$wpdb->query(
			$wpdb->prepare( "ALTER TABLE %i MODIFY question_type ENUM('radio','checkbox','short_text','long_text','select','number','date','multiselect','file_upload','email','phone','url','datetime') NOT NULL DEFAULT 'short_text'", $answers_table )
		);

		update_option( 'fair_form_db_version', '0.5.0' );
	}

	// Numbered above the plugin version it ships in, because activation
	// records FAIR_FORM_VERSION as the DB version (1.4.x on existing
	// installs). dbDelta() only adds what is missing, so repeating it after a
	// fresh activation is harmless.
	if ( version_compare( $db_version, '1.5.0', '<' ) ) {
		require_once ABSPATH . 'wp-admin/includes/upgrade.php';

		// Link signup submissions to the ticket they were collected for.
		dbDelta( \FairForm\Database\Schema::get_questionnaire_submissions_table_sql() );

		update_option( 'fair_form_db_version', '1.5.0' );
		$db_version = '1.5.0';
	}

	// Numbered above any version activation may have recorded, like 1.5.0.
	if ( version_compare( $db_version, '1.10.0', '<' ) ) {
		require_once ABSPATH . 'wp-admin/includes/upgrade.php';

		// Record why a submission names no participant (#2943).
		dbDelta( \FairForm\Database\Schema::get_questionnaire_submissions_table_sql() );

		update_option( 'fair_form_db_version', '1.10.0' );
		$db_version = '1.10.0';
	}

	// Attach submissions collected before tickets were recorded, a batch per
	// request until done.
	if ( version_compare( $db_version, '1.5.0', '>=' ) ) {
		\FairForm\Services\SubmissionTicketBackfill::maybe_run();
	}

	// Rename stored fair-audience/fair-form* blocks to fair-form/fair-form*,
	// a batch per request until done.
	\FairForm\Services\BlockNameMigration::maybe_run();
}
add_action( 'plugins_loaded', __NAMESPACE__ . '\\fair_form_maybe_upgrade_db' );
