<?php
/**
 * Plugin Name: Fair Finance E2E Settled Sales
 * Description: Test-only fault injection for settled cash sales, loaded ONLY
 *              inside the Playwright wp-env instance. A request carrying the
 *              X-Fair-E2E-Settled-Sale-Fault header fails every write of the
 *              settled sales table, which follows the transfer's own writes,
 *              so a spec can prove everything rolls back.
 *
 * @package FairEventsE2E
 */

defined( 'ABSPATH' ) || exit;

if ( isset( $_SERVER['HTTP_X_FAIR_E2E_SETTLED_SALE_FAULT'] ) ) {
	add_filter(
		'query',
		static function ( $query ) {
			return preg_match( '/^\s*(INSERT|UPDATE|DELETE)\b/i', $query ) && str_contains( $query, 'fair_finance_settled_sales' )
				? 'UPDATE fair_e2e_deliberately_missing_table SET id = 1'
				: $query;
		}
	);
}
