<?php
/**
 * Shared shell of the private team review pages.
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\Frontend;

defined( 'WPINC' ) || die;

use FairEventsExperimental\Core\Features;
use FairEventsShared\Helpers\DisplayText;

/**
 * The page shell the marketing design review (#2631) and the production
 * review (#2633) share: no-cache and no-referrer headers, the theme's 404,
 * a bare HTML document with a mount point for the page's script, and the
 * script and style enqueue. The shell has no viewer-specific content;
 * access is decided by each page's REST controller on every request.
 */
class ReviewPageShell {

	/**
	 * Answer the theme's 404.
	 *
	 * @return void
	 */
	public static function not_found() {
		global $wp_query;
		$wp_query->set_404();
		status_header( 404 );
	}

	/**
	 * Personal link of a review page. The token is in the fragment, so it
	 * never reaches the server, logs or referrers.
	 *
	 * @param string $query_var Query variable of the page.
	 * @param string $token     Token.
	 * @return string
	 */
	public static function invitation_url( $query_var, $token ) {
		return add_query_arg( $query_var, 'link', home_url( '/' ) ) . '#' . rawurlencode( (string) $token );
	}

	/**
	 * Keep the page out of search engines and caches, and send no referrer.
	 *
	 * @return void
	 */
	public static function prevent_caching() {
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
	 * `$page`: `block` (CSS block, e.g. `fair-marketing-review`), `handle`
	 * (script and style handle), `build` (path under `build/frontend/`
	 * without extension), `heading` (page title), `no_js` (notice text) and
	 * `app_attributes` (data attributes of the mount point, by name).
	 *
	 * @param array $page Page definition.
	 * @return void
	 */
	public static function render( array $page ) {
		self::enqueue( $page['handle'], $page['build'] );
		remove_action( 'wp_head', '_wp_render_title_tag', 1 );
		$title = sprintf(
			/* translators: 1: page title, 2: site name */
			__( '%1$s – %2$s', 'fair-events-experimental' ),
			$page['heading'],
			DisplayText::decode( get_bloginfo( 'name' ) )
		);
		$block = $page['block'];

		$attributes = '';
		foreach ( $page['app_attributes'] as $name => $value ) {
			$attributes .= sprintf( ' %s="%s"', esc_attr( $name ), esc_attr( (string) $value ) );
		}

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
<body <?php body_class( $block . '-view' ); ?>>
		<?php wp_body_open(); ?>
	<main class="<?php echo esc_attr( $block ); ?>">
		<header class="<?php echo esc_attr( $block ); ?>__header">
			<p class="<?php echo esc_attr( $block ); ?>__eyebrow"><?php echo esc_html( get_bloginfo( 'name' ) ); ?></p>
			<h1 class="<?php echo esc_attr( $block ); ?>__title"><?php echo esc_html( $page['heading'] ); ?></h1>
		</header>
		<div class="<?php echo esc_attr( $block ); ?>__app"<?php echo $attributes; // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- Names and values escaped above. ?>>
			<noscript><p class="<?php echo esc_attr( $block ); ?>__notice"><?php echo esc_html( $page['no_js'] ); ?></p></noscript>
		</div>
	</main>
		<?php wp_footer(); ?>
</body>
</html>
		<?php
	}

	/**
	 * Enqueue a page's script and styles.
	 *
	 * @param string $handle Script and style handle.
	 * @param string $build  Path under `build/frontend/`, without extension.
	 * @return void
	 */
	private static function enqueue( $handle, $build ) {
		$asset_file = FAIR_EVENTS_EXPERIMENTAL_PLUGIN_DIR . 'build/frontend/' . $build . '.asset.php';
		if ( ! file_exists( $asset_file ) ) {
			return;
		}
		$asset = include $asset_file;

		wp_enqueue_style(
			$handle,
			FAIR_EVENTS_EXPERIMENTAL_PLUGIN_URL . 'build/frontend/' . $build . '.css',
			array(),
			$asset['version']
		);
		wp_enqueue_script(
			$handle,
			FAIR_EVENTS_EXPERIMENTAL_PLUGIN_URL . 'build/frontend/' . $build . '.js',
			$asset['dependencies'],
			$asset['version'],
			array(
				'in_footer' => true,
				'strategy'  => 'defer',
			)
		);
		wp_set_script_translations( $handle, 'fair-events-experimental', Features::script_translations_path() );
	}
}
