<?php
/**
 * Shared checks of the Event Signup settings REST controllers
 *
 * @package FairEvents
 */

namespace FairEvents\API;

defined( 'WPINC' ) || die;

use FairEvents\Services\SharedSignupBlocks;
use WP_REST_Request;
use WP_Error;

/**
 * Administrator access and Polylang language lookup for the controllers
 * behind Settings → Event Signup: shared signup blocks (#2577, #2635) and
 * default closed-sales patterns (#2672).
 */
trait SignupSettingsAccess {

	/**
	 * The request's `language`, when Polylang configures it.
	 *
	 * @param WP_REST_Request $request    Request object.
	 * @param string          $error_code Error code for an unknown language.
	 * @return string|WP_Error
	 */
	private function configured_language( $request, $error_code ) {
		$language = (string) $request->get_param( 'language' );
		if ( SharedSignupBlocks::is_configured_language( $language ) ) {
			return $language;
		}
		return new WP_Error(
			$error_code,
			__( 'This language is not configured in Polylang.', 'fair-events' ),
			array( 'status' => 404 )
		);
	}

	/**
	 * Require the manage_options capability.
	 *
	 * @param string $message Translated refusal message.
	 * @return true|WP_Error
	 */
	private function require_manage_options( $message ) {
		if ( current_user_can( 'manage_options' ) ) {
			return true;
		}
		return new WP_Error(
			'rest_forbidden',
			$message,
			array( 'status' => rest_authorization_required_code() )
		);
	}
}
