<?php
/**
 * Private event production review page.
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\Frontend;

defined( 'WPINC' ) || die;

/**
 * Keeps the team's production review links of #2633 working:
 *
 * - `?fair_production_review=link#<token>` — a personal link sent before
 *   #2733. Its request now lists the revisions its videos and stills
 *   became, so the page is the marketing review page in link mode.
 * - `?fair_production_review={event_date_id}` — a signed-in team member's
 *   review of that date, as on the marketing review page. Visitors who are
 *   not logged in are sent to the login screen first.
 *
 * Requests are answered by {@see EventReviewRequest}, like those of
 * {@see MarketingReviewPage}. New links point to that page.
 */
class ProductionReviewPage {

	/**
	 * Query variable: `link`, or an event date ID.
	 *
	 * @var string
	 */
	const QUERY_VAR = 'fair_production_review';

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
	 * Render the production review page or a 404.
	 *
	 * @return void
	 */
	public static function handle_request() {
		EventReviewRequest::handle( self::QUERY_VAR );
	}
}
