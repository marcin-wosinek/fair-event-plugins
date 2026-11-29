<?php
/**
 * Group block event links (#2507).
 *
 * Lets editors link a Group block in an event article to one schedule item
 * or team member of the article's event. The link is a namespaced Group
 * attribute stored in the block comment; the Group's saved HTML and public
 * rendering stay unchanged.
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\Editor;

use FairEventsExperimental\Core\Features;
use FairEventsExperimental\Core\Plugin;
use FairEventsExperimental\Services\MarketingAssets;

defined( 'WPINC' ) || die;

/**
 * Registers the Group attribute and the editor integration.
 */
class GroupEventLink {

	/**
	 * Group attribute holding the link: `{ eventId, type, id }`.
	 */
	const ATTRIBUTE = 'fairEventsExperimentalEventLink';

	/**
	 * Script and style handle.
	 */
	const HANDLE = 'fair-events-experimental-group-event-link';

	/**
	 * Register the hooks. The attribute and the editor script load with the
	 * Marketing assets bundle off too, so an article edited meanwhile keeps
	 * its links; the picker and indicators only appear while it is on.
	 *
	 * @return void
	 */
	public static function init() {
		add_filter( 'register_block_type_args', array( self::class, 'add_attribute' ), 10, 2 );
		add_action( 'enqueue_block_editor_assets', array( self::class, 'enqueue_editor_assets' ) );
		add_action( 'enqueue_block_assets', array( self::class, 'enqueue_canvas_style' ) );
	}

	/**
	 * Add the link attribute to core/group.
	 *
	 * @param array  $args       Block registration arguments.
	 * @param string $block_type Block type name.
	 * @return array
	 */
	public static function add_attribute( $args, $block_type ) {
		if ( 'core/group' !== $block_type ) {
			return $args;
		}

		if ( ! isset( $args['attributes'] ) || ! is_array( $args['attributes'] ) ) {
			$args['attributes'] = array();
		}

		$args['attributes'][ self::ATTRIBUTE ] = array( 'type' => 'object' );

		return $args;
	}

	/**
	 * Enqueue the editor script with the event's link targets.
	 *
	 * @return void
	 */
	public static function enqueue_editor_assets() {
		$asset_path = FAIR_EVENTS_EXPERIMENTAL_PLUGIN_DIR . 'build/editor/group-event-link/index.asset.php';
		if ( ! file_exists( $asset_path ) ) {
			return;
		}
		$asset = include $asset_path;

		wp_enqueue_script(
			self::HANDLE,
			FAIR_EVENTS_EXPERIMENTAL_PLUGIN_URL . 'build/editor/group-event-link/index.js',
			$asset['dependencies'],
			$asset['version'],
			true
		);

		wp_add_inline_script(
			self::HANDLE,
			'window.fairEventsExperimentalGroupLink = ' . wp_json_encode( self::editor_config() ) . ';',
			'before'
		);

		wp_set_script_translations( self::HANDLE, 'fair-events-experimental', Features::script_translations_path() );
	}

	/**
	 * Enqueue the canvas indicator style inside the editor (the iframed
	 * canvas only receives `enqueue_block_assets` styles). Never on the
	 * public site.
	 *
	 * @return void
	 */
	public static function enqueue_canvas_style() {
		if ( ! is_admin() || ! self::context() ) {
			return;
		}

		$asset_path = FAIR_EVENTS_EXPERIMENTAL_PLUGIN_DIR . 'build/editor/group-event-link/index.asset.php';
		if ( ! file_exists( $asset_path ) ) {
			return;
		}
		$asset = include $asset_path;

		wp_enqueue_style(
			self::HANDLE,
			FAIR_EVENTS_EXPERIMENTAL_PLUGIN_URL . 'build/editor/group-event-link/index.css',
			array(),
			$asset['version']
		);
	}

	/**
	 * What the editor receives: only whether linking is on, the event ID,
	 * and the IDs and display names of the event's schedule items and
	 * assigned team members.
	 *
	 * @return array
	 */
	public static function editor_config() {
		$context = self::context();
		if ( ! $context ) {
			return array( 'enabled' => false );
		}

		$event_date = $context['event_date'];

		$schedule = array();
		if ( class_exists( \FairEvents\Services\EventSchedule::class ) ) {
			foreach ( (array) ( \FairEvents\Services\EventSchedule::get_payload( $event_date )['items'] ?? array() ) as $item ) {
				$schedule[] = array(
					'id'    => (int) $item['id'],
					'label' => (string) $item['title'],
				);
			}
		}

		$team_available = MarketingAssets::team_available();
		$team           = array();
		if ( $team_available ) {
			foreach ( MarketingAssets::team( $event_date ) as $member ) {
				$team[] = array(
					'id'    => (int) $member['id'],
					'label' => trim( (string) $member['name'] . ' ' . (string) $member['surname'] ),
				);
			}
		}

		return array(
			'enabled'       => true,
			'eventId'       => (int) $event_date->id,
			'teamAvailable' => $team_available,
			'schedule'      => $schedule,
			'team'          => $team,
		);
	}

	/**
	 * The event the edited post belongs to, when linking is offered: the
	 * Marketing assets bundle is on, the user can edit the post, and the
	 * post belongs to exactly one event (a recurring event resolves to its
	 * series). Unrelated posts and posts with conflicting links get nothing.
	 *
	 * @return array{event_date: \FairEvents\Models\EventDates}|null
	 */
	private static function context() {
		if ( ! Plugin::marketing_assets_available() ) {
			return null;
		}

		$post = get_post();
		if ( ! $post || ! current_user_can( 'edit_post', $post->ID ) ) {
			return null;
		}

		$owner_ids = \FairEvents\Models\EventDates::get_link_owner_ids_for_post( (int) $post->ID );
		if ( 1 !== count( $owner_ids ) ) {
			return null;
		}

		$event_date = \FairEvents\Models\EventDates::get_by_id( (int) $owner_ids[0] );
		if ( ! $event_date ) {
			return null;
		}

		return array( 'event_date' => $event_date );
	}
}
