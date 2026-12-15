<?php
/**
 * Private marketing occasion page for signed-in team members.
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\Frontend;

defined( 'WPINC' ) || die;

use FairEventsExperimental\Models\MarketingOccasionRepository;
use FairEventsExperimental\Services\MarketingOccasions;
use FairEventsExperimental\Services\MarketingReviews;

/**
 * Serves `?fair_marketing_occasion={id}` (#2719): the read-only page where a
 * signed-in team member assigned to an occasion reads its text, copies it
 * and downloads its images. Visitors who are not logged in are sent to the
 * login screen first.
 *
 * The page is a shell with no occasion content: access is decided by
 * {@see \FairEventsExperimental\API\MarketingOccasionsController} on each
 * request. While Marketing Assets is off, or the occasion does not exist,
 * it answers the theme's 404. It is `noindex`, never cached and sends no
 * referrer.
 *
 * `?fair_marketing_occasion_review={id}` (#2745) is the signed-in review of
 * an occasion's requested revisions, on the team feedback page. It needs
 * both Marketing Assets and Team Members, and an occasion on the workflow;
 * {@see \FairEventsExperimental\API\MarketingReviewsController} decides who
 * may review on each request.
 */
class MarketingOccasionPage {

	/**
	 * Query variable: an occasion ID.
	 *
	 * @var string
	 */
	const QUERY_VAR = 'fair_marketing_occasion';

	/**
	 * Query variable: an occasion ID to review.
	 *
	 * @var string
	 */
	const REVIEW_QUERY_VAR = 'fair_marketing_occasion_review';

	/**
	 * Script and style handle.
	 *
	 * @var string
	 */
	const HANDLE = 'fair-events-experimental-marketing-occasion';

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
	 * Link to an occasion's read-only page.
	 *
	 * @param int $occasion_id Occasion ID.
	 * @return string
	 */
	public static function url( $occasion_id ) {
		return add_query_arg( self::QUERY_VAR, absint( $occasion_id ), home_url( '/' ) );
	}

	/**
	 * Register the query variable.
	 *
	 * @param array $vars Query variables.
	 * @return array
	 */
	public static function add_query_vars( $vars ) {
		$vars[] = self::QUERY_VAR;
		$vars[] = self::REVIEW_QUERY_VAR;
		return $vars;
	}

	/**
	 * Link to the signed-in review of an occasion's requested revisions.
	 *
	 * @param int $occasion_id Occasion ID.
	 * @return string
	 */
	public static function review_url( $occasion_id ) {
		return add_query_arg( self::REVIEW_QUERY_VAR, absint( $occasion_id ), home_url( '/' ) );
	}

	/**
	 * Render the occasion review page or a 404.
	 *
	 * @param string $raw Requested occasion ID.
	 * @return void
	 */
	private static function handle_review( $raw ) {
		ReviewPageShell::prevent_caching();

		$occasion = MarketingReviews::available() && ctype_digit( $raw ) && MarketingOccasionRepository::is_installed()
			? ( new MarketingOccasionRepository() )->find( absint( $raw ) )
			: null;
		if ( ! $occasion || ! $occasion['workflow'] ) {
			ReviewPageShell::not_found();
			return;
		}

		if ( ! is_user_logged_in() ) {
			auth_redirect();
			exit;
		}

		MarketingReviewPage::render_occasion( (int) $occasion['id'] );
		exit;
	}

	/**
	 * Render the occasion page or a 404.
	 *
	 * @return void
	 */
	public static function handle_request() {
		$review = (string) get_query_var( self::REVIEW_QUERY_VAR );
		if ( '' !== $review ) {
			self::handle_review( $review );
			return;
		}

		$raw = (string) get_query_var( self::QUERY_VAR );
		if ( '' === $raw ) {
			return;
		}

		ReviewPageShell::prevent_caching();

		$occasion = MarketingOccasions::available() && ctype_digit( $raw ) && MarketingOccasionRepository::is_installed()
			? ( new MarketingOccasionRepository() )->find( absint( $raw ) )
			: null;
		if ( ! $occasion ) {
			ReviewPageShell::not_found();
			return;
		}

		if ( ! is_user_logged_in() ) {
			auth_redirect();
			exit;
		}

		ReviewPageShell::render(
			array(
				'block'          => 'fair-marketing-occasion',
				'handle'         => self::HANDLE,
				'build'          => 'marketing-occasion',
				'heading'        => __( 'Marketing assets', 'fair-events-experimental' ),
				'no_js'          => __( 'Turn on JavaScript to see the marketing assets.', 'fair-events-experimental' ),
				'app_attributes' => array(
					'data-occasion-id' => (int) $occasion['id'],
				),
			)
		);
		exit;
	}
}
