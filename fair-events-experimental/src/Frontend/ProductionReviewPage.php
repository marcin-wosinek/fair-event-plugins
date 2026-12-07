<?php
/**
 * Private event production review page.
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\Frontend;

defined( 'WPINC' ) || die;

use FairEvents\Models\EventDates;
use FairEventsExperimental\Core\Features;
use FairEventsExperimental\Services\ProductionAssets;
use FairEventsShared\Helpers\DisplayText;

/**
 * Serves the signed-in team's production review page (#2633):
 * `?fair_production_review={event_date_id}` shows the final video and stills
 * of that date. Visitors who are not logged in are sent to the login
 * screen first.
 *
 * The page is a shell with no viewer-specific content: access is decided
 * by {@see \FairEventsExperimental\API\ProductionAssetsController} on each
 * request. While either bundle is off it answers the theme's 404. The
 * page is `noindex` and never cached.
 */
class ProductionReviewPage {

	/**
	 * Query variable: an event date ID.
	 *
	 * @var string
	 */
	const QUERY_VAR = 'fair_production_review';

	/**
	 * Script and style handle.
	 *
	 * @var string
	 */
	const HANDLE = 'fair-events-experimental-production-review';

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
	 * Signed-in team production review of one date.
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
	 * Render the production review page or a 404.
	 *
	 * @return void
	 */
	public static function handle_request() {
		$raw = (string) get_query_var( self::QUERY_VAR );
		if ( '' === $raw ) {
			return;
		}

		self::prevent_caching();

		if ( ! ProductionAssets::available() ) {
			global $wp_query;
			$wp_query->set_404();
			status_header( 404 );
			return;
		}

		$event_date = ctype_digit( $raw ) ? EventDates::get_by_id( absint( $raw ) ) : null;
		if ( ! $event_date ) {
			global $wp_query;
			$wp_query->set_404();
			status_header( 404 );
			return;
		}

		if ( ! is_user_logged_in() ) {
			auth_redirect();
			exit;
		}

		self::render( (int) $event_date->id );
		exit;
	}

	/**
	 * Keep the page out of search engines and caches, and send no referrer.
	 *
	 * @return void
	 */
	private static function prevent_caching() {
		add_filter( 'wp_robots', 'wp_robots_no_robots' );
		if ( ! defined( 'DONOTCACHEPAGE' ) ) {
			define( 'DONOTCACHEPAGE', true );
		}
		nocache_headers();
		header( 'Cache-Control: no-store, no-cache, must-revalidate, max-age=0, private' );
		header( 'X-Robots-Tag: noindex' );
		header( 'Referrer-Policy: no-referrer' );
	}

	/**
	 * Output the page shell.
	 *
	 * @param int $event_date_id Event date of the review.
	 * @return void
	 */
	private static function render( $event_date_id ) {
		self::enqueue_assets();
		remove_action( 'wp_head', '_wp_render_title_tag', 1 );
		$title = sprintf(
			/* translators: 1: page title, 2: site name */
			__( '%1$s – %2$s', 'fair-events-experimental' ),
			__( 'Production review', 'fair-events-experimental' ),
			DisplayText::decode( get_bloginfo( 'name' ) )
		);

		status_header( 200 );
		header( 'Content-Type: text/html; charset=' . get_bloginfo( 'charset' ) );
		?>
<!DOCTYPE html>
<html <?php language_attributes(); ?>>
<head>
	<meta charset="<?php bloginfo( 'charset' ); ?>">
	<meta name="viewport" content="width=device-width, initial-scale=1">
	<meta name="referrer" content="no-referrer">
	<title><?php echo DisplayText::html( $title ); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- DisplayText::html() escapes decoded text. ?></title>
		<?php wp_head(); ?>
</head>
<body <?php body_class( 'fair-production-review-view' ); ?>>
		<?php wp_body_open(); ?>
	<main class="fair-production-review">
		<header class="fair-production-review__header">
			<p class="fair-production-review__eyebrow"><?php echo esc_html( get_bloginfo( 'name' ) ); ?></p>
			<h1 class="fair-production-review__title"><?php esc_html_e( 'Production review', 'fair-events-experimental' ); ?></h1>
		</header>
		<div class="fair-production-review__app" data-event-date-id="<?php echo esc_attr( (string) (int) $event_date_id ); ?>">
			<noscript><p class="fair-production-review__notice"><?php esc_html_e( 'Turn on JavaScript to see the production assets.', 'fair-events-experimental' ); ?></p></noscript>
		</div>
	</main>
		<?php wp_footer(); ?>
</body>
</html>
		<?php
	}

	/**
	 * Enqueue the page's script and styles.
	 *
	 * @return void
	 */
	private static function enqueue_assets() {
		$asset_file = FAIR_EVENTS_EXPERIMENTAL_PLUGIN_DIR . 'build/frontend/production-review.asset.php';
		if ( ! file_exists( $asset_file ) ) {
			return;
		}
		$asset = include $asset_file;

		wp_enqueue_style(
			self::HANDLE,
			FAIR_EVENTS_EXPERIMENTAL_PLUGIN_URL . 'build/frontend/production-review.css',
			array(),
			$asset['version']
		);
		wp_enqueue_script(
			self::HANDLE,
			FAIR_EVENTS_EXPERIMENTAL_PLUGIN_URL . 'build/frontend/production-review.js',
			$asset['dependencies'],
			$asset['version'],
			array(
				'in_footer' => true,
				'strategy'  => 'defer',
			)
		);
		wp_set_script_translations( self::HANDLE, 'fair-events-experimental', Features::script_translations_path() );
	}
}
