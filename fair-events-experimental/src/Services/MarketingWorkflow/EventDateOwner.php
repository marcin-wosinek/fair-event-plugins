<?php
/**
 * Event dates as owners of marketing deliverables.
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\Services\MarketingWorkflow;

use FairEvents\Models\EventDates;
use FairEventsExperimental\Models\MarketingWorkflowRepository;

defined( 'WPINC' ) || die;

/**
 * The event-date adapter of the marketing workflow (#2733). Deliverables
 * belong to the exact event date: a generated occurrence has its own,
 * while its team is the series' team.
 */
class EventDateOwner implements Owner {

	/**
	 * Event date.
	 *
	 * @var EventDates
	 */
	private $event_date;

	/**
	 * Constructor.
	 *
	 * @param EventDates $event_date Event date.
	 */
	public function __construct( EventDates $event_date ) {
		$this->event_date = $event_date;
	}

	/**
	 * {@inheritDoc}
	 */
	public function type() {
		return MarketingWorkflowRepository::OWNER_EVENT_DATE;
	}

	/**
	 * {@inheritDoc}
	 */
	public function id() {
		return (int) $this->event_date->id;
	}

	/**
	 * {@inheritDoc}
	 */
	public function team_owner_id() {
		$event_date = $this->event_date;
		return 'generated' === ( $event_date->occurrence_type ?? '' ) && ! empty( $event_date->master_id )
			? (int) $event_date->master_id
			: (int) $event_date->id;
	}

	/**
	 * The event date.
	 *
	 * @return EventDates
	 */
	public function event_date() {
		return $this->event_date;
	}
}
