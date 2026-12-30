<?php
/**
 * Plugin Name: Fair Events E2E Consent Log
 * Description: Test-only faults for the mailing consent log (#2942): make its
 *              writes fail for one participant or one source, and optionally
 *              the queue of a withdrawal too. Loaded ONLY inside the
 *              Playwright wp-env instance (mounted via the `mappings` entry
 *              in .wp-env.json). Never shipped to production and never
 *              mounted by the dev `docker compose` stack.
 *
 * @package FairEventsE2E
 */

defined( 'ABSPATH' ) || exit;

add_filter(
	'query',
	static function ( $query ) {
		global $wpdb;

		$is_log   = 0 === strpos( $query, "INSERT INTO `{$wpdb->prefix}fair_audience_email_consent_log`" );
		$is_queue = 0 === strpos( $query, "UPDATE `{$wpdb->prefix}fair_audience_participants` SET `email_profile` = " )
			&& false !== strpos( $query, '`unlogged_withdrawals` = ' );
		$fault    = $is_log || $is_queue ? get_option( 'fair_e2e_fail_consent_log' ) : false;
		if ( ! is_array( $fault ) ) {
			return $query;
		}

		$fails = $is_log
			? ( $fault['participant_id'] && false !== strpos( $query, "VALUES ({$fault['participant_id']}, " ) )
				|| ( $fault['source'] && false !== strpos( $query, "'{$fault['source']}'" ) )
			: $fault['queue'] && 1 === preg_match( "/`id` = {$fault['participant_id']}$/", $query );
		if ( ! $fails ) {
			return $query;
		}

		$wpdb->suppress_errors( true );
		return 'SELECT fair_e2e_consent_log_failed_on_purpose FROM';
	}
);

add_action(
	'rest_api_init',
	static function () {
		// Choose which log writes fail; without a participant and a source, none.
		register_rest_route(
			'fair-e2e/v1',
			'/consent-log/fail',
			array(
				'methods'             => WP_REST_Server::CREATABLE,
				'permission_callback' => static function () {
					return current_user_can( 'manage_options' );
				},
				'callback'            => static function ( WP_REST_Request $request ) {
					$fault = array(
						'participant_id' => absint( $request->get_param( 'participant_id' ) ),
						'source'         => sanitize_key( (string) $request->get_param( 'source' ) ),
						'queue'          => (bool) $request->get_param( 'queue' ),
					);
					if ( $fault['participant_id'] || $fault['source'] ) {
						update_option( 'fair_e2e_fail_consent_log', $fault, false );
					} else {
						delete_option( 'fair_e2e_fail_consent_log' );
					}

					return rest_ensure_response( $fault );
				},
			)
		);
	}
);
