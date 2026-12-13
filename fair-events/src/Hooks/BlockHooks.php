<?php
/**
 * Block registration hooks for Fair Events
 *
 * @package FairEvents
 */

namespace FairEvents\Hooks;

defined( 'WPINC' ) || die;

/**
 * Handles WordPress block registration and hooks
 */
class BlockHooks {

	/**
	 * Constructor - registers WordPress hooks
	 */
	public function __construct() {
		add_action( 'init', array( $this, 'register_blocks' ) );
		add_action( 'init', array( $this, 'set_script_translations' ) );
		add_action( 'enqueue_block_editor_assets', array( $this, 'localize_event_signup_editor_context' ) );
		add_filter( 'pre_render_block', array( \FairEvents\Services\SalesOpenContent::class, 'filter_pre_render_block' ), 10, 2 );
	}

	/**
	 * Register all block types
	 *
	 * @return void
	 */
	public function register_blocks() {
		// Core blocks — always available in the inserter.
		register_block_type( __DIR__ . '/../../build/blocks/events-list' );
		register_block_type( __DIR__ . '/../../build/blocks/event-dates' );
		register_block_type( __DIR__ . '/../../build/blocks/events-calendar' );
		register_block_type( __DIR__ . '/../../build/blocks/events-week' );
		register_block_type( __DIR__ . '/../../build/blocks/event-info' );
		register_block_type( __DIR__ . '/../../build/blocks/other-sessions' );
		register_block_type( __DIR__ . '/../../build/blocks/event-prices' );
		register_block_type( __DIR__ . '/../../build/blocks/venue-info' );

		// `sources` bundle — event-proposal block writes to EventProposalController.
		if ( \FairEvents\Core\Features::is_enabled( 'sources' ) ) {
			register_block_type( __DIR__ . '/../../build/blocks/event-proposal' );
		}

		// Unified signup block (fair-events owned). Renders the anonymous
		// get-tickets form; when fair-audience is active it enriches the same
		// render via the fair_events_signup_render_context filter and render
		// slots instead of owning a competing template.
		register_block_type( __DIR__ . '/../../build/blocks/event-signup' );

		// Container shown while the event's ticket sales are open. Hidden
		// instances are short-circuited in pre_render_block.
		register_block_type( __DIR__ . '/../../build/blocks/sales-open-content' );

		// Legacy get-tickets block — kept registered (hidden from the inserter)
		// so existing posts keep working; its render delegates to the unified
		// block above.
		register_block_type( __DIR__ . '/../../build/blocks/get-tickets' );
	}

	/**
	 * Set script translations for block editor scripts
	 *
	 * @return void
	 */
	public function set_script_translations() {
		// WordPress auto-generates script handles based on block name and file.
		// Format: {namespace}-{block-name}-editor-script.
		$plugin_dir = plugin_dir_path( __DIR__ . '/../../fair-events.php' );

		// Events list block editor script.
		wp_set_script_translations(
			'fair-events-events-list-editor-script',
			'fair-events',
			\FairEvents\Core\Features::script_translations_path()
		);

		// Event dates block editor script.
		wp_set_script_translations(
			'fair-events-event-dates-editor-script',
			'fair-events',
			\FairEvents\Core\Features::script_translations_path()
		);

		// Events calendar block editor script.
		wp_set_script_translations(
			'fair-events-events-calendar-editor-script',
			'fair-events',
			\FairEvents\Core\Features::script_translations_path()
		);

		// Events week view block editor script.
		wp_set_script_translations(
			'fair-events-events-week-editor-script',
			'fair-events',
			\FairEvents\Core\Features::script_translations_path()
		);

		// Event proposal block editor script.
		wp_set_script_translations(
			'fair-events-event-proposal-editor-script',
			'fair-events',
			\FairEvents\Core\Features::script_translations_path()
		);

		// Event proposal block view script (frontend).
		wp_set_script_translations(
			'fair-events-event-proposal-view-script',
			'fair-events',
			\FairEvents\Core\Features::script_translations_path()
		);

		// Event info block editor script.
		wp_set_script_translations(
			'fair-events-event-info-editor-script',
			'fair-events',
			\FairEvents\Core\Features::script_translations_path()
		);

		// Other sessions block editor script.
		wp_set_script_translations(
			'fair-events-other-sessions-editor-script',
			'fair-events',
			\FairEvents\Core\Features::script_translations_path()
		);

		// Event prices block editor script.
		wp_set_script_translations(
			'fair-events-event-prices-editor-script',
			'fair-events',
			\FairEvents\Core\Features::script_translations_path()
		);

		// Venue info block editor script.
		wp_set_script_translations(
			'fair-events-venue-info-editor-script',
			'fair-events',
			\FairEvents\Core\Features::script_translations_path()
		);

		// Event signup block editor script (unified block).
		wp_set_script_translations(
			'fair-events-event-signup-editor-script',
			'fair-events',
			\FairEvents\Core\Features::script_translations_path()
		);

		// Event signup block view script (frontend).
		wp_set_script_translations(
			'fair-events-event-signup-view-script',
			'fair-events',
			\FairEvents\Core\Features::script_translations_path()
		);

		// Sales open content block editor script.
		wp_set_script_translations(
			'fair-events-sales-open-content-editor-script',
			'fair-events',
			\FairEvents\Core\Features::script_translations_path()
		);

		// Get tickets block editor script (legacy alias).
		wp_set_script_translations(
			'fair-events-get-tickets-editor-script',
			'fair-events',
			\FairEvents\Core\Features::script_translations_path()
		);
	}

	/**
	 * Localize the current post's event date and manage-event link onto the
	 * event-signup block editor script, so its sidebar can offer a direct
	 * "Edit tickets" link. Mirrors the meta-box localization pattern.
	 *
	 * @return void
	 */
	public function localize_event_signup_editor_context() {
		global $post;

		$post_event_date_id = 0;
		if ( $post && class_exists( \FairEvents\Models\EventDates::class ) ) {
			$event_date = \FairEvents\Models\EventDates::get_by_event_id( $post->ID );
			if ( $event_date ) {
				$post_event_date_id = (int) $event_date->id;
			}
		}

		wp_localize_script(
			'fair-events-event-signup-editor-script',
			'fairEventsSignupBlock',
			array(
				'postEventDateId'  => $post_event_date_id,
				'manageEventUrl'   => admin_url( 'admin.php?page=fair-events-manage-event' ),
				'ticketingEnabled' => \FairEvents\Core\Features::is_enabled( 'ticketing' ),
				'canManageEvents'  => current_user_can( 'edit_posts' ),
			)
		);
	}
}
