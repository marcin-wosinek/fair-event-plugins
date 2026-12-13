<?php
/**
 * Private event production review page.
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\Frontend;

defined( 'WPINC' ) || die;

use FairEvents\Models\EventDates;
use FairEventsExperimental\Services\MarketingReviews;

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
 * See {@see MarketingReviewPage}. New links point to that page.
 */
class ProductionReviewPage {

	/**
	 * Query variable: an event date ID.
	 *
	 * @var string
	 */
	const QUERY_VAR = 'fair_production_review';

	/**
	 * Query variable value of a personal link.
	 *
	 * @var string
	 */
	const LINK = 'link';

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
		$raw = (string) get_query_var( self::QUERY_VAR );
		if ( '' === $raw ) {
			return;
		}

		ReviewPageShell::prevent_caching();

		if ( ! MarketingReviews::available() ) {
			ReviewPageShell::not_found();
			return;
		}

		if ( self::LINK === $raw ) {
			self::render( 'link', 0 );
			exit;
		}

		$event_date = ctype_digit( $raw ) ? EventDates::get_by_id( absint( $raw ) ) : null;
		if ( ! $event_date ) {
			ReviewPageShell::not_found();
			return;
		}

		if ( ! is_user_logged_in() ) {
			auth_redirect();
			exit;
		}

		self::render( 'account', (int) $event_date->id );
		exit;
	}

	/**
	 * Output the page shell.
	 *
	 * @param string $access        `link` or `account`.
	 * @param int    $event_date_id Event date of a signed-in review.
	 * @return void
	 */
	private static function render( $access, $event_date_id ) {
		MarketingReviewPage::render( $access, $event_date_id );
	}
}
