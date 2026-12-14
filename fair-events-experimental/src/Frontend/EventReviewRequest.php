<?php
/**
 * Request handling shared by the team review page addresses.
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\Frontend;

defined( 'WPINC' ) || die;

use FairEvents\Models\EventDates;
use FairEventsExperimental\Services\MarketingReviews;

/**
 * Answers a request to one of the team review page addresses
 * ({@see MarketingReviewPage}, {@see ProductionReviewPage}). Both serve
 * the marketing review page:
 *
 * - `link` — a personal link; the token stays in the URL fragment.
 * - an event date ID — a signed-in team member's review of that date.
 *   Visitors who are not logged in are sent to the login screen once the
 *   date is known to exist.
 *
 * A recognized request is never cached or indexed and sends no referrer,
 * including its 404. While either bundle is off, or for an unknown date,
 * it answers the theme's 404. Access to the review data itself is decided
 * by {@see \FairEventsExperimental\API\MarketingReviewsController}.
 */
class EventReviewRequest {

	/**
	 * Query variable value of a personal link.
	 *
	 * @var string
	 */
	const LINK = 'link';

	/**
	 * Render the review page or a 404 for a page's query variable. An
	 * empty value leaves the request to WordPress.
	 *
	 * @param string $query_var Query variable of the page address.
	 * @return void
	 */
	public static function handle( $query_var ) {
		$raw = (string) get_query_var( $query_var );
		if ( '' === $raw ) {
			return;
		}

		ReviewPageShell::prevent_caching();

		if ( ! MarketingReviews::available() ) {
			ReviewPageShell::not_found();
			return;
		}

		if ( self::LINK === $raw ) {
			MarketingReviewPage::render( 'link', 0 );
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

		MarketingReviewPage::render( 'account', (int) $event_date->id );
		exit;
	}
}
