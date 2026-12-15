<?php
/**
 * Private marketing review page.
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\Frontend;

defined( 'WPINC' ) || die;

/**
 * Serves the team's review page (#2631; revisions of every kind of
 * deliverable since #2733):
 *
 * - `?fair_marketing_review=link#<token>` — a personal link. The token is
 *   in the fragment, so it never reaches the server, logs or referrers;
 *   the page's script sends it to the API in a request header.
 * - `?fair_marketing_review={event_date_id}` — a signed-in team member's
 *   review of the latest revision of each alternative of that date's
 *   deliverables. Visitors who are not logged in are sent to the login
 *   screen first.
 *
 * The page is a shell with no viewer-specific content: access is decided
 * by {@see \FairEventsExperimental\API\MarketingReviewsController} on each
 * request. While either bundle is off, both answer the theme's 404. Pages
 * are `noindex`, never cached, and send no referrer.
 */
class MarketingReviewPage {

	/**
	 * Query variable: `link`, or an event date ID.
	 *
	 * @var string
	 */
	const QUERY_VAR = 'fair_marketing_review';

	/**
	 * Query variable value of a personal link.
	 *
	 * @var string
	 */
	const LINK = EventReviewRequest::LINK;

	/**
	 * Script and style handle.
	 *
	 * @var string
	 */
	const HANDLE = 'fair-events-experimental-marketing-review';

	/**
	 * Initialize hooks, with every bundle state.
	 *
	 * @return void
	 */
	public static function init() {
		add_filter( 'query_vars', array( __CLASS__, 'add_query_vars' ) );
		add_action( 'template_redirect', array( __CLASS__, 'handle_request' ), 1 );
	}

	/**
	 * Personal link carrying a token.
	 *
	 * @param string $token Token.
	 * @return string
	 */
	public static function invitation_url( $token ) {
		return ReviewPageShell::invitation_url( self::QUERY_VAR, $token );
	}

	/**
	 * Signed-in team review of one date.
	 *
	 * @param int $event_date_id Event date ID.
	 * @return string
	 */
	public static function url( $event_date_id ) {
		return add_query_arg( self::QUERY_VAR, absint( $event_date_id ), home_url( '/' ) );
	}

	/**
	 * Register the query variable.
	 *
	 * @param array $vars Query variables.
	 * @return array
	 */
	public static function add_query_vars( $vars ) {
		$vars[] = self::QUERY_VAR;
		return $vars;
	}

	/**
	 * Render the review page or a 404.
	 *
	 * @return void
	 */
	public static function handle_request() {
		EventReviewRequest::handle( self::QUERY_VAR );
	}

	/**
	 * Output the page shell of an occasion's signed-in review (#2745).
	 *
	 * @param int $occasion_id Occasion ID.
	 * @return void
	 */
	public static function render_occasion( $occasion_id ) {
		ReviewPageShell::render(
			array(
				'block'          => 'fair-marketing-review',
				'handle'         => self::HANDLE,
				'build'          => 'marketing-review',
				'heading'        => __( 'Marketing feedback', 'fair-events-experimental' ),
				'no_js'          => __( 'Turn on JavaScript to see the work to review.', 'fair-events-experimental' ),
				'app_attributes' => array(
					'data-access'      => 'occasion',
					'data-occasion-id' => (int) $occasion_id,
				),
			)
		);
	}

	/**
	 * Output the page shell.
	 *
	 * @param string $access        `link` or `account`.
	 * @param int    $event_date_id Event date of a signed-in review.
	 * @return void
	 */
	public static function render( $access, $event_date_id ) {
		ReviewPageShell::render(
			array(
				'block'          => 'fair-marketing-review',
				'handle'         => self::HANDLE,
				'build'          => 'marketing-review',
				'heading'        => __( 'Marketing feedback', 'fair-events-experimental' ),
				'no_js'          => __( 'Turn on JavaScript to see the work to review.', 'fair-events-experimental' ),
				'app_attributes' => array(
					'data-access'        => $access,
					'data-event-date-id' => (int) $event_date_id,
				),
			)
		);
	}
}
