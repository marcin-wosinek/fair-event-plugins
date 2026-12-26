<?php
/**
 * Plugin Name: Fair Finance E2E Budget Archive
 * Description: Test-only fault injection for budget archiving, loaded ONLY
 *              inside the Playwright wp-env instance. A request carrying the
 *              X-Fair-E2E-Archive-Fault header fails at the write that follows
 *              the balance transfer, so a spec can prove everything rolls back.
 *
 * @package FairEventsE2E
 */

defined( 'ABSPATH' ) || exit;

if ( isset( $_SERVER['HTTP_X_FAIR_E2E_ARCHIVE_FAULT'] ) ) {
	add_filter(
		'query',
		static function ( $query ) {
			// The archived state is written last, after the transfer rows.
			return str_starts_with( $query, 'UPDATE' ) && str_contains( $query, 'fair_payment_budgets' ) && str_contains( $query, 'is_active' )
				? 'UPDATE fair_e2e_deliberately_missing_table SET id = 1'
				: $query;
		}
	);
}
