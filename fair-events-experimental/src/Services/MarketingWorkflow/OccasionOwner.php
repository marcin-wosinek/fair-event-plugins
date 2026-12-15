<?php
/**
 * Marketing occasions as owners of marketing deliverables.
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\Services\MarketingWorkflow;

use FairEventsExperimental\Models\MarketingWorkflowRepository;

defined( 'WPINC' ) || die;

/**
 * The occasion adapter of the marketing workflow (#2745). An occasion is
 * not linked to an event post or an event team: its team is the profiles
 * assigned to it, so it is its own team owner.
 */
class OccasionOwner implements Owner {

	/**
	 * Occasion row.
	 *
	 * @var array
	 */
	private $occasion;

	/**
	 * Constructor.
	 *
	 * @param array $occasion Occasion row from MarketingOccasionRepository.
	 */
	public function __construct( array $occasion ) {
		$this->occasion = $occasion;
	}

	/**
	 * {@inheritDoc}
	 */
	public function type() {
		return MarketingWorkflowRepository::OWNER_OCCASION;
	}

	/**
	 * {@inheritDoc}
	 */
	public function id() {
		return (int) $this->occasion['id'];
	}

	/**
	 * {@inheritDoc}
	 */
	public function team_owner_id() {
		return (int) $this->occasion['id'];
	}

	/**
	 * The occasion row.
	 *
	 * @return array
	 */
	public function occasion() {
		return $this->occasion;
	}
}
