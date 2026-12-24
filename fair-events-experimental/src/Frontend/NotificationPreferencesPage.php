<?php
/**
 * Private notification preferences page of a team member.
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\Frontend;

use FairEventsExperimental\Core\Plugin;

defined( 'WPINC' ) || die;

/**
 * Serves `?fair_notification_preferences=link#{token}` (#2608), where a team
 * member without a WordPress account chooses how and when they receive
 * notifications.
 *
 * The page itself holds nothing personal and is the same for everybody: the
 * token stays in the address's fragment, which browsers send neither to the
 * server nor to other sites, and
 * {@see \FairEventsExperimental\API\NotificationPreferencesController} checks
 * it on every read and save. The page is `noindex`, never cached and sends
 * no referrer. While the team member directory is off it answers 404.
 */
class NotificationPreferencesPage {
	const QUERY_VAR = 'fair_notification_preferences';
	const HANDLE    = 'fair-events-experimental-notification-preferences';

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
	 * A member's private link.
	 *
	 * @param string $token Token.
	 * @return string
	 */
	public static function link( $token ) {
		return ReviewPageShell::invitation_url( self::QUERY_VAR, $token );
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
	 * Render the page or a 404.
	 *
	 * @return void
	 */
	public static function handle_request() {
		$value = (string) get_query_var( self::QUERY_VAR );
		if ( '' === $value ) {
			return;
		}
		ReviewPageShell::prevent_caching();
		if ( 'link' !== $value || ! Plugin::team_members_available() ) {
			ReviewPageShell::not_found();
			return;
		}
		ReviewPageShell::render(
			array(
				'block'          => 'fair-notification-preferences',
				'handle'         => self::HANDLE,
				'build'          => 'notification-preferences',
				'heading'        => __( 'My notifications', 'fair-events-experimental' ),
				'no_js'          => __( 'Turn on JavaScript to choose your notifications.', 'fair-events-experimental' ),
				'app_attributes' => array(),
			)
		);
		exit;
	}
}
