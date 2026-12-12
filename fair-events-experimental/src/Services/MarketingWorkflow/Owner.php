<?php
/**
 * What marketing deliverables belong to.
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\Services\MarketingWorkflow;

defined( 'WPINC' ) || die;

/**
 * An owner of marketing deliverables (#2733): an event date today, a
 * marketing occasion next (#2745). The workflow stores `type()` and the
 * owner's ID with each deliverable and asks the owner who may manage it.
 */
interface Owner {

	/**
	 * Stored owner type, e.g. `event_date`.
	 *
	 * @return string
	 */
	public function type();

	/**
	 * The owner's ID.
	 *
	 * @return int
	 */
	public function id();

	/**
	 * Owner of the team whose members may be linked or review: the series
	 * for a generated occurrence. Equal to `id()` otherwise.
	 *
	 * @return int
	 */
	public function team_owner_id();
}
