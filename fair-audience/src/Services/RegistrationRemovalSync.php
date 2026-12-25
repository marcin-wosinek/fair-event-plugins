<?php
/**
 * Participation after a registration was deleted in Fair Events
 *
 * @package FairAudience
 */

namespace FairAudience\Services;

use FairAudience\Database\EventParticipantRepository;

defined( 'WPINC' ) || die;

/**
 * Follows registrations an administrator deleted (REGISTRATION_DELETION.md).
 *
 * Fair Events stores each deletion and keeps it until it is completed here:
 * at once through its hook, else on activation or from the cleanup cron, so
 * one made while this plugin was inactive is followed later. Settling a
 * deletion twice changes nothing.
 */
class RegistrationRemovalSync {

	/**
	 * Deletions read at a time.
	 */
	const BATCH = 100;

	/**
	 * Whether Fair Events stores deleted registrations.
	 *
	 * @return bool
	 */
	public static function available() {
		return class_exists( \FairEvents\Services\RegistrationRemoval::class )
			&& TicketActivities::available()
			&& version_compare( \FairEvents\Database\Schema::get_db_version(), '3.67.0', '>=' );
	}

	/**
	 * Follow one deletion as it happens. Hooked on
	 * fair_events_registration_removed.
	 *
	 * @param int $signup_id Deleted registration.
	 * @return void
	 */
	public static function handle_removed( $signup_id ) {
		if ( (int) $signup_id > 0 ) {
			self::run( (int) $signup_id );
		}
	}

	/**
	 * Follow every stored deletion, or one registration's. What can't be
	 * settled yet stays stored for the next run.
	 *
	 * @param int $signup_id Only this registration's; 0 for every one.
	 * @return void
	 */
	public static function run( $signup_id = 0 ) {
		if ( ! self::available() ) {
			return;
		}

		$repository = new EventParticipantRepository();
		$after_id   = 0;
		do {
			$removals = \FairEvents\Services\RegistrationRemoval::get_pending( $after_id, self::BATCH, (int) $signup_id );
			$read     = count( $removals );
			foreach ( $removals as $removal ) {
				$after_id = (int) $removal->id;
				if ( $repository->release_after_registration_removal( (int) $removal->event_date_id, (int) $removal->participant_id ) ) {
					\FairEvents\Services\RegistrationRemoval::complete( $after_id );
				}
			}
		} while ( self::BATCH === $read );
	}
}
