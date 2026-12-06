<?php
/**
 * Server-issued context of a rendered Event Signup form (#2635).
 *
 * @package FairEvents
 */

namespace FairEvents\Services;

defined( 'WPINC' ) || die;

use WP_Error;

/**
 * Ties a signup submission to the post its form was rendered on, so the
 * server checks the answers against the shared blocks that post's form
 * showed (its Polylang language picks them), without trusting the browser
 * to say which ones.
 *
 * The context is a signed token naming the host post and the form's event
 * scope: the series master of the event date, or the date itself when it is
 * not part of a series. It does not expire, so a form served from a page
 * cache keeps working; the language is looked up again on submission.
 */
class SignupFormContext {

	/**
	 * Token format version.
	 *
	 * @var string
	 */
	const VERSION = 'v1';

	/**
	 * Shape of a token.
	 *
	 * @var string
	 */
	const PATTERN = '/^v1\.([1-9]\d{0,19})\.([1-9]\d{0,19})\.([a-f0-9]{64})$/';

	/**
	 * Issue the context of a form rendered on a post for an event date.
	 *
	 * @param int $post_id       Host post ID.
	 * @param int $event_date_id Event date the form signs up for.
	 * @return string Token, or '' when either is unknown.
	 */
	public static function issue( $post_id, $event_date_id ) {
		$post_id = (int) $post_id;
		$scope   = self::scope( $event_date_id );
		if ( $post_id <= 0 || ! $scope ) {
			return '';
		}
		return sprintf( '%s.%d.%d.%s', self::VERSION, $post_id, $scope, self::sign( $post_id, $scope ) );
	}

	/**
	 * Check a submitted context against the event date it signs up for.
	 *
	 * @param string $token         Submitted token.
	 * @param int    $event_date_id Event date of the submission.
	 * @return int|WP_Error Host post ID, or why the context was refused.
	 */
	public static function verify( $token, $event_date_id ) {
		if ( ! is_string( $token ) || ! preg_match( self::PATTERN, $token, $matches ) ) {
			return self::invalid();
		}

		$post_id = (int) $matches[1];
		$scope   = (int) $matches[2];
		if ( ! hash_equals( self::sign( $post_id, $scope ), $matches[3] ) || self::scope( $event_date_id ) !== $scope ) {
			return self::invalid();
		}

		return $post_id;
	}

	/**
	 * Event scope of a date: its series master, or itself.
	 *
	 * @param int $event_date_id Event date ID.
	 * @return int 0 when the date does not exist.
	 */
	public static function scope( $event_date_id ) {
		$event_date_id = (int) $event_date_id;
		if ( $event_date_id <= 0 || ! class_exists( \FairEvents\Models\EventDates::class ) ) {
			return 0;
		}
		$event_date = \FairEvents\Models\EventDates::get_by_id( $event_date_id );
		if ( ! $event_date ) {
			return 0;
		}
		if ( 'generated' === $event_date->occurrence_type && $event_date->master_id ) {
			return (int) $event_date->master_id;
		}
		return (int) $event_date->id;
	}

	/**
	 * Signature of a post and scope.
	 *
	 * @param int $post_id Host post ID.
	 * @param int $scope   Event scope.
	 * @return string
	 */
	private static function sign( $post_id, $scope ) {
		return hash_hmac( 'sha256', 'fair-events-signup-form|' . (int) $post_id . '|' . (int) $scope, wp_salt( 'auth' ) );
	}

	/**
	 * Error for a context that does not match the submission.
	 *
	 * @return WP_Error
	 */
	private static function invalid() {
		return new WP_Error(
			'invalid_form_context',
			__( 'This signup form is out of date. Reload the page and try again.', 'fair-events' ),
			array( 'status' => 400 )
		);
	}
}
