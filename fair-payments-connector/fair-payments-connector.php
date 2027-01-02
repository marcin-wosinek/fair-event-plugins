<?php
/**
 * Plugin Name: Fair Payments Connector
 * Plugin URI: https://github.com/marcin-wosinek/fair-event-plugins
 * Description: Mollie payments and bookkeeping for WordPress: payment block, itemized transactions, budgets, and bank reconciliation.
 * Version: 2.12.0
 * Requires at least: 7.0
 * Requires PHP: 8.2
 * Author: Marcin Wosinek
 * Author URI: https://github.com/marcin-wosinek
 * License: GPL-2.0-or-later
 * Text Domain: fair-payments-connector
 *
 * @package FairPaymentsConnector
 */

defined( 'WPINC' ) || die;

// Define plugin constants.
define( 'FAIR_PAYMENTS_CONNECTOR_VERSION', '2.12.0' );
define( 'FAIR_PAYMENTS_CONNECTOR_PLUGIN_DIR', plugin_dir_path( __FILE__ ) );
define( 'FAIR_PAYMENTS_CONNECTOR_PLUGIN_URL', plugin_dir_url( __FILE__ ) );

// Payment notifications live here now. An updated Fair Payments Connector
// Experimental yields them when it sees this; see Core\NotificationOwnership.
define( 'FAIR_PAYMENTS_CONNECTOR_OWNS_NOTIFICATIONS', true );

// API tokens and the data sharing API live here now. An updated Fair Payments
// Connector Experimental yields them when it sees this; see Core\ApiTokenOwnership.
define( 'FAIR_PAYMENTS_CONNECTOR_OWNS_API_TOKENS', true );

// Require Composer autoloader if it exists.
if ( file_exists( FAIR_PAYMENTS_CONNECTOR_PLUGIN_DIR . 'vendor/autoload.php' ) ) {
	require_once FAIR_PAYMENTS_CONNECTOR_PLUGIN_DIR . 'vendor/autoload.php';
}

// Every Fair plugin bundles the shared library. Each copy registers here,
// the newest is selected on plugins_loaded, and this plugin uses shared
// classes only after that (see PHP_PATTERNS.md § Shared Package).
require_once FAIR_PAYMENTS_CONNECTOR_PLUGIN_DIR . 'vendor/fair-events/shared/bootstrap.php';
\Fair_Events_Shared_Loader::register(
	array(
		'plugin_file' => __FILE__,
		'package_dir' => FAIR_PAYMENTS_CONNECTOR_PLUGIN_DIR . 'vendor/fair-events/shared',
		'messages'    => array( \FairPaymentsConnector\Core\SharedLibraryMessages::class, 'message' ),
	)
);

// Initialize the plugin.
add_action( 'plugins_loaded', 'fair_payments_connector_init' );

// Run pending DB migrations on ordinary plugin updates (not just activation).
add_action( 'plugins_loaded', 'fair_payments_connector_maybe_upgrade' );

// Activation and deactivation hooks.
register_activation_hook( __FILE__, 'fair_payment_activate' );
register_deactivation_hook( __FILE__, 'fair_payment_deactivate' );

/**
 * Initialize Fair Payments Connector plugin
 *
 * @return void
 */
function fair_payments_connector_init() {
	// Shared classes are safe only once the newest copy is selected.
	if ( ! \Fair_Events_Shared_Loader::is_ready( __FILE__ ) ) {
		return;
	}
	if ( class_exists( 'FairPaymentsConnector\Core\Plugin' ) ) {
		FairPaymentsConnector\Core\Plugin::instance()->init();
	}
}

/**
 * Plugin activation callback
 *
 * @return void
 */
function fair_payment_activate() {
	// The shared payment tables come from the shared library, usable only
	// once it is selected. A late activation with a newer copy waits:
	// fair_payments_connector_maybe_upgrade() runs on the next request.
	if ( \Fair_Events_Shared_Loader::is_ready( __FILE__ ) && class_exists( 'FairPaymentsConnector\Database\Schema' ) ) {
		FairPaymentsConnector\Database\Schema::create_tables();
	}

	// Profiles may have been deleted while this plugin was inactive, so its
	// participant links are examined again (#2943).
	delete_option( 'fair_participant_link_repair_fair-payments-connector' );

	// Flush rewrite rules to ensure REST API routes are available.
	flush_rewrite_rules();
}

/**
 * Plugin deactivation callback
 *
 * @return void
 */
function fair_payment_deactivate() {
	if ( class_exists( 'FairPaymentsConnector\Core\Cron' ) ) {
		FairPaymentsConnector\Core\Cron::deactivate();
	}

	// Flush rewrite rules to clean up REST API routes.
	flush_rewrite_rules();
}

/**
 * Run pending database migrations on ordinary plugin updates
 *
 * The activation hook only fires on (re)activation, so a site updated via
 * WP auto-update (files replaced, no deactivate/reactivate) would never
 * otherwise pick up a new Schema migration. Schema::create_tables() is safe
 * to re-run: dbDelta() is idempotent, the shared payment steps gate on the
 * shared marker and the Connector's own steps on fair_payment_db_version.
 * While the Connector is active it alone upgrades the shared payment tables;
 * Fair Events does so only when the Connector is absent (#2750).
 *
 * @return void
 */
function fair_payments_connector_maybe_upgrade() {
	if ( ! \Fair_Events_Shared_Loader::is_ready( __FILE__ ) || ! class_exists( 'FairPaymentsConnector\Database\Schema' ) ) {
		return;
	}

	if ( ! FairPaymentsConnector\Database\Schema::is_current() ) {
		FairPaymentsConnector\Database\Schema::create_tables();
	}
}

/**
 * Create a transaction with line items
 *
 * Example usage:
 * $transaction_id = fair_payment_create_transaction(
 *     [
 *         ['name' => 'Event Ticket', 'quantity' => 2, 'amount' => 15.00],
 *         ['name' => 'Processing Fee', 'quantity' => 1, 'amount' => 2.50],
 *     ],
 *     [
 *         'currency' => 'EUR',
 *         'description' => 'Event Registration',
 *         'post_id' => 123,
 *         'user_id' => get_current_user_id(),
 *     ]
 * );
 *
 * The amount charged is the total of the line items: each unit amount is
 * rounded to two decimals (half up), then each line (quantity × unit amount),
 * then the sum. A quantity is a positive whole number (default 1); an amount
 * may be negative (a discount line) or zero, as long as the total is positive.
 *
 * @param array $line_items Array of line items [['name' => '', 'quantity' => 1, 'amount' => 0.00], ...].
 * @param array $args {
 *     Optional transaction parameters.
 *
 *     @type string $currency Currency code (default: 'EUR').
 *     @type string $description Transaction description.
 *     @type int    $post_id Associated post ID.
 *     @type int    $user_id User ID (default: current user).
 *     @type array  $metadata Additional metadata.
 *     @type float  $expected_amount Total the caller decided on; the transaction is refused when its line items add up to anything else.
 * }
 * @return int|WP_Error Transaction ID on success, WP_Error on failure.
 */
function fair_payment_create_transaction( $line_items, $args = array() ) {
	return \FairPaymentsConnector\API\TransactionAPI::create_transaction( $line_items, $args );
}

/**
 * Initiate payment for a transaction
 *
 * Example usage:
 * $result = fair_payment_initiate_payment(
 *     123,
 *     ['redirect_url' => get_permalink($post_id)]
 * );
 *
 * if ( ! is_wp_error( $result ) ) {
 *     wp_redirect( $result['checkout_url'] );
 *     exit;
 * }
 *
 * @param int   $transaction_id Transaction ID.
 * @param array $args {
 *     Payment parameters.
 *
 *     @type string $redirect_url URL to redirect after payment (required).
 *     @type string $webhook_url Webhook URL (optional, defaults to plugin webhook).
 * }
 * @return array|WP_Error {
 *     Payment data on success, WP_Error on failure.
 *
 *     @type string $checkout_url Mollie checkout URL.
 *     @type string $mollie_payment_id Mollie payment ID.
 *     @type string $status Payment status.
 * }
 */
function fair_payment_initiate_payment( $transaction_id, $args = array() ) {
	return \FairPaymentsConnector\API\TransactionAPI::initiate_payment( $transaction_id, $args );
}

/**
 * Get transaction with line items
 *
 * @param int $transaction_id Transaction ID.
 * @return object|null Transaction object with line_items property, or null if not found.
 */
function fair_payment_get_transaction( $transaction_id ) {
	return \FairPaymentsConnector\API\TransactionAPI::get_transaction( $transaction_id );
}

/**
 * Sync transaction status with Mollie
 *
 * Proactively checks Mollie API for the real status of a pending_payment transaction.
 * If the status has changed, updates the DB and fires action hooks (fair_payment_paid,
 * fair_payment_failed, etc.).
 *
 * Safe to call on any transaction — returns immediately for non-pending transactions.
 *
 * @param int $transaction_id Transaction ID.
 * @return object|null Updated transaction object, or null if not found.
 */
function fair_payment_sync_transaction_status( $transaction_id ) {
	return \FairPaymentsConnector\API\TransactionAPI::sync_transaction_status( $transaction_id );
}
