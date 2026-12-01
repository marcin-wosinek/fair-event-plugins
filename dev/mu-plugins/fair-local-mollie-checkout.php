<?php
/**
 * Plugin Name: Fair Local Mollie Checkout
 * Description: Development-only helper that lets a local WordPress site open
 *              Mollie's sandbox checkout. It forces Fair Payments Connector
 *              into test mode and leaves out the webhook URL, which Mollie
 *              rejects when it cannot reach it. Not part of any plugin ZIP.
 *              See docs/local-mollie-checkout.md.
 *
 * Active only when BOTH hold:
 *   - wp-config.php defines FAIR_LOCAL_MOLLIE_CHECKOUT as true, and
 *   - wp_get_environment_type() is 'local' (WP_ENVIRONMENT_TYPE).
 *
 * Otherwise it does nothing, and payments keep the saved mode and the
 * configured webhook URL.
 *
 * @package FairEventsDev
 */

defined( 'ABSPATH' ) || exit;

if ( ! defined( 'FAIR_LOCAL_MOLLIE_CHECKOUT' ) || true !== FAIR_LOCAL_MOLLIE_CHECKOUT ) {
	return;
}

if ( 'local' !== wp_get_environment_type() ) {
	return;
}

/*
 * Test mode for every read of the setting, so the stored transaction's
 * testmode flag, the Mollie request's testmode=true and the settings screen
 * agree, even when this database previously saved Live mode. The saved
 * value is untouched and returns once the helper is off.
 */
add_filter(
	'pre_option_fair_payment_mode',
	static function () {
		return 'test';
	},
	PHP_INT_MAX
);

/*
 * Mollie cannot reach a local site, and it refuses to create a payment whose
 * webhook URL is unreachable. An explicit null makes the connector leave
 * webhookUrl out of the request. Status then updates through the existing
 * sync (the buyer's return page, or a manual sync in the admin), not through
 * provider callbacks.
 */
add_filter(
	'fair_payment_before_initiate_payment',
	static function ( $payment_args ) {
		if ( is_array( $payment_args ) ) {
			$payment_args['webhook_url'] = null;
		}
		return $payment_args;
	},
	PHP_INT_MAX
);

add_action(
	'admin_notices',
	static function () {
		if ( ! current_user_can( 'manage_options' ) ) {
			return;
		}
		printf(
			'<div class="notice notice-warning"><p>%s</p></div>',
			esc_html( 'Local Mollie checkout helper is active: payments use Mollie test mode and are created without a webhook URL. Remove dev/mu-plugins/fair-local-mollie-checkout.php or FAIR_LOCAL_MOLLIE_CHECKOUT to turn it off.' )
		);
	}
);
