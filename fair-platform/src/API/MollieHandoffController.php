<?php
/**
 * Mollie handoff redemption REST API
 *
 * @package FairPlatform
 */

namespace FairPlatform\API;

use FairPlatform\OAuth\MollieOAuth;
use FairPlatform\OAuth\OneTimeStore;
use WP_Error;
use WP_REST_Request;
use WP_REST_Response;

defined( 'ABSPATH' ) || die;

/**
 * `POST /fair-platform/v1/mollie/redeem`: a connecting site's server
 * exchanges the single-use handoff code from its return URL, with the
 * verifier only that server knows, for the Mollie tokens (#2741).
 * Registered exactly like the Instagram handoff route.
 */
class MollieHandoffController extends InstagramHandoffController {

	/**
	 * Base for REST routes. The route, its arguments and its public access
	 * are the Instagram handoff's (see InstagramHandoffController).
	 *
	 * @var string
	 */
	protected $rest_base = 'mollie/redeem';

	/**
	 * Redeem a handoff code. The code is used up by any attempt, valid or
	 * not, so it cannot be guessed against.
	 *
	 * @param WP_REST_Request $request Request.
	 * @return WP_REST_Response|WP_Error
	 */
	public function redeem( $request ) {
		$payload     = ( new OneTimeStore( MollieOAuth::HANDOFF_STORE ) )->take( (string) $request['handoff'] );
		$credentials = MollieOAuth::redemption( $payload, (string) $request['code_verifier'], (string) $request['site_url'] );

		if ( null === $credentials ) {
			return new WP_Error(
				'mollie_handoff_invalid',
				'The Mollie handoff code is unknown, expired, already used, or does not belong to this site. Connect again.',
				array( 'status' => 400 )
			);
		}

		$response = new WP_REST_Response( $credentials );
		$response->header( 'Cache-Control', 'no-store' );

		return $response;
	}
}
