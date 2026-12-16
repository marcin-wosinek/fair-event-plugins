<?php
/**
 * Marketing task access rules.
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\Services;

defined( 'WPINC' ) || die;

use FairEventsExperimental\Core\Features;
use FairEventsExperimental\Core\Plugin;
use FairEventsExperimental\Models\MarketingTaskRepository;
use FairEventsExperimental\Models\TeamMemberRepository;

/**
 * Who may see a marketing task (#2605).
 *
 * A task is assigned to a team member profile. The signed-in account is
 * mapped to its profile through the profile's unique `user_id` on every
 * request, so assignments follow the profile's current account link:
 * unlinking revokes access at once, and linking another account gives it
 * the profile's existing tasks. Only profiles linked to an existing
 * account can be assigned.
 */
class MarketingTasks {

	/**
	 * Task storage.
	 *
	 * @var MarketingTaskRepository
	 */
	private $tasks;

	/**
	 * Team member storage.
	 *
	 * @var TeamMemberRepository
	 */
	private $team;

	/**
	 * Constructor.
	 *
	 * @param MarketingTaskRepository|null $tasks Task storage.
	 * @param TeamMemberRepository|null    $team  Team member storage.
	 */
	public function __construct( $tasks = null, $team = null ) {
		$this->tasks = $tasks ? $tasks : new MarketingTaskRepository();
		$this->team  = $team ? $team : new TeamMemberRepository();
	}

	/**
	 * Whether marketing tasks are available: the `marketing-tasks` bundle
	 * and the team member directory it assigns from are both on.
	 *
	 * @return bool
	 */
	public static function available() {
		return Features::is_enabled( 'marketing-tasks' ) && Plugin::team_members_available();
	}

	/**
	 * Whether a profile can be assigned: it is linked to an existing
	 * WordPress account.
	 *
	 * @param array|null $member Profile with `user_id`, or null.
	 * @return bool
	 */
	public static function is_assignable( $member ) {
		return is_array( $member )
			&& ! empty( $member['user_id'] )
			&& false !== get_userdata( (int) $member['user_id'] );
	}

	/**
	 * Today in the site's time zone.
	 *
	 * @return string `Y-m-d`.
	 */
	public static function today() {
		return wp_date( 'Y-m-d' );
	}

	/**
	 * Profile of the signed-in account, or null.
	 *
	 * @return array|null
	 */
	public function viewer_profile() {
		$user_id = get_current_user_id();
		return $user_id > 0 ? $this->team->find_by_user( $user_id ) : null;
	}

	/**
	 * Tasks of the signed-in account's profile, by due date.
	 *
	 * @return array[]
	 */
	public function viewer_tasks() {
		$profile = $this->viewer_profile();
		return $profile && MarketingTaskRepository::is_installed() ? $this->tasks->for_member( (int) $profile['id'] ) : array();
	}

	/**
	 * One task, when it is assigned to the signed-in account's profile.
	 *
	 * @param int $task_id Task ID.
	 * @return array|null Null for a missing task and for someone else's.
	 */
	public function viewer_task( $task_id ) {
		$profile = $this->viewer_profile();
		if ( ! $profile || ! MarketingTaskRepository::is_installed() ) {
			return null;
		}
		$task = $this->tasks->find( (int) $task_id );
		return $task && (int) $task['member_id'] === (int) $profile['id'] ? $task : null;
	}
}
