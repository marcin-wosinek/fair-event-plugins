<?php
/**
 * REST API controller for the Marketing overview's event dates.
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\API;

use DateTimeImmutable;
use FairEvents\Models\EventDates;
use FairEventsExperimental\Core\Plugin;
use FairEventsExperimental\Models\MarketingAssetRepository;
use FairEventsExperimental\Models\MarketingWorkflowRepository;
use FairEventsExperimental\Models\ProductionAssetRepository;
use WP_Error;
use WP_REST_Controller;
use WP_REST_Request;
use WP_REST_Response;
use WP_REST_Server;

defined( 'WPINC' ) || die;

/**
 * The event dates that need marketing attention, for the Marketing
 * overview page (#2731).
 *
 * `GET /fair-events/v1/marketing-overview/events` lists:
 *
 * - every event date with at least one saved marketing or production
 *   asset, whatever its date or status, with the number of those assets;
 * - every active event date without assets, drafts included, that starts
 *   from today through 30 calendar days ahead, inclusive, in the site's
 *   timezone, with a count of 0.
 *
 * Each row has the date `id`, its display `title` as stored (the browser
 * decodes it once), its site-local `start_date`, `asset_count` and
 * `manage_url`, the Manage Event tab with that date's work: Production for
 * a date with production assets only, while that tab is available, and
 * Marketing otherwise. Rows are sorted by start date, undated last, then
 * by ID.
 *
 * Requires `manage_options`, and leaves out dates of events the user may
 * not edit ({@see MarketingAssetsController::can_edit_event()}).
 * Registered only while Marketing Assets is on.
 */
class MarketingOverviewController extends WP_REST_Controller {

	/**
	 * Days after today that an asset-free date may start on to be listed.
	 */
	public const WINDOW_DAYS = 30;

	/**
	 * Namespace for the REST API.
	 *
	 * @var string
	 */
	protected $namespace = 'fair-events/v1';

	/**
	 * Route base.
	 *
	 * @var string
	 */
	protected $rest_base = 'marketing-overview';

	/**
	 * Register the routes.
	 *
	 * @return void
	 */
	public function register_routes() {
		register_rest_route(
			$this->namespace,
			'/' . $this->rest_base . '/events',
			array(
				array(
					'methods'             => WP_REST_Server::READABLE,
					'callback'            => array( $this, 'get_items' ),
					'permission_callback' => array( $this, 'get_items_permissions_check' ),
				),
			)
		);
	}

	/**
	 * Organizers only: signed in with `manage_options`.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return true|WP_Error
	 */
	public function get_items_permissions_check( $request ) {
		if ( ! is_user_logged_in() ) {
			return new WP_Error(
				'rest_forbidden',
				__( 'You must be logged in to see the marketing overview.', 'fair-events-experimental' ),
				array( 'status' => 401 )
			);
		}

		if ( ! current_user_can( 'manage_options' ) ) {
			return new WP_Error(
				'rest_forbidden',
				__( 'You do not have permission to see the marketing overview.', 'fair-events-experimental' ),
				array( 'status' => 403 )
			);
		}

		return true;
	}

	/**
	 * List the event dates.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response
	 */
	public function get_items( $request ) {
		$marketing  = MarketingAssetRepository::is_installed()
			? ( new MarketingAssetRepository() )->counts_by_event_date()
			: array();
		$production = ProductionAssetRepository::is_installed()
			? ( new ProductionAssetRepository() )->counts_by_event_date()
			: array();

		$phases = MarketingWorkflowRepository::is_installed()
			? ( new MarketingWorkflowRepository() )->phase_counts( MarketingWorkflowRepository::OWNER_EVENT_DATE )
			: array();

		$dates = self::load_dates( array_merge( array_keys( $marketing ), array_keys( $production ), array_keys( $phases ) ) );

		$today = new DateTimeImmutable( 'today', wp_timezone() );
		$first = $today->format( 'Y-m-d' );
		$last  = $today->modify( '+' . self::WINDOW_DAYS . ' days' )->format( 'Y-m-d' );
		foreach ( EventDates::get_for_date_range( $first . ' 00:00:00', $last . ' 23:59:59', true ) as $candidate ) {
			// The range also returns dates that started earlier and are
			// still running; only a start inside the window counts.
			if ( $candidate->start_date >= $first && $candidate->start_date <= $last && ! isset( $dates[ (int) $candidate->id ] ) ) {
				$dates[ (int) $candidate->id ] = $candidate;
			}
		}

		$production_tab = Plugin::team_members_available();
		$rows           = array();
		foreach ( $dates as $id => $event_date ) {
			if ( ! MarketingAssetsController::can_edit_event( $event_date ) ) {
				continue;
			}

			$marketing_count  = $marketing[ $id ] ?? 0;
			$production_count = $production[ $id ] ?? 0;
			$tab              = $production_tab && 0 === $marketing_count && $production_count > 0 ? 'production' : 'marketing-assets';

			$rows[] = array(
				'id'          => (int) $id,
				'title'       => (string) $event_date->get_display_title(),
				'start_date'  => $event_date->start_date ? (string) $event_date->start_date : null,
				'asset_count' => $marketing_count + $production_count,
				// Deliverables per phase (#2733): each counts at most once
				// in each, and one can be in both.
				'phases'      => array(
					'production'       => $phases[ $id ]['production'] ?? 0,
					'ready_to_publish' => $phases[ $id ]['ready'] ?? 0,
				),
				'manage_url'  => add_query_arg(
					array(
						'page'          => 'fair-events-manage-event',
						'event_date_id' => (int) $id,
						'tab'           => $tab,
					),
					admin_url( 'admin.php' )
				),
			);
		}

		usort(
			$rows,
			static function ( $a, $b ) {
				if ( $a['start_date'] !== $b['start_date'] ) {
					if ( null === $a['start_date'] ) {
						return 1;
					}
					if ( null === $b['start_date'] ) {
						return -1;
					}
					return strcmp( $a['start_date'], $b['start_date'] );
				}
				return $a['id'] <=> $b['id'];
			}
		);

		return new WP_REST_Response( $rows, 200 );
	}

	/**
	 * Load event dates by ID in one query; an older Fair Events without the
	 * batch lookup loads them one by one. Deleted dates are left out.
	 *
	 * @param int[] $ids Event date IDs.
	 * @return array<int,EventDates> Event dates keyed by ID.
	 */
	private static function load_dates( array $ids ) {
		if ( method_exists( EventDates::class, 'get_by_ids' ) ) {
			return EventDates::get_by_ids( $ids );
		}

		$dates = array();
		foreach ( array_unique( array_map( 'intval', $ids ) ) as $id ) {
			$event_date = EventDates::get_by_id( $id );
			if ( $event_date ) {
				$dates[ $id ] = $event_date;
			}
		}
		return $dates;
	}
}
