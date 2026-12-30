<?php
/**
 * Registers a plugin as the owner of records that name participants.
 *
 * @package FairEventsShared
 */

namespace FairEventsShared\Participants;

defined( 'WPINC' ) || die;

/**
 * Connects an active owner to Fair Audience's participant cleanup (#2943):
 * its handler, and the repair of links left behind earlier.
 */
class CleanupOwner {

	/**
	 * Seconds one owner may spend repairing per run.
	 */
	const REPAIR_SECONDS = 4;

	/**
	 * Register an owner. Call it while the plugin initializes.
	 *
	 * @param string        $owner   Owner slug, a LinkedRecords constant.
	 * @param callable|null $handler Handler, see LinkCleanup; by default the owner's links are cleared.
	 * @param callable|null $applies Whether this plugin owns the records right now; by default always.
	 * @return void
	 */
	public static function register( $owner, $handler = null, $applies = null ) {
		$handler = $handler ? $handler : static function ( $participant_id, $action, $limit ) use ( $owner ) {
			return LinkCleanup::clear( $owner, $participant_id, $action, $limit );
		};

		add_filter(
			LinkCleanup::HANDLERS_FILTER,
			static function ( $handlers ) use ( $owner, $handler, $applies ) {
				$handlers = is_array( $handlers ) ? $handlers : array();
				if ( ! $applies || $applies() ) {
					$handlers[ $owner ] = $handler;
				}
				return $handlers;
			}
		);

		add_action(
			LinkRepair::RUN_ACTION,
			static function ( $context ) use ( $owner, $applies ) {
				if ( ! is_array( $context ) || ( $applies && ! $applies() ) || ! LinkCleanup::acquire_lock( 0 ) ) {
					return;
				}
				try {
					// A few batches per run, within a fraction of the time limit.
					$stop_at = microtime( true ) + self::REPAIR_SECONDS;
					do {
						$result = LinkRepair::run( $owner, $context );
					} while ( 'more' === $result && microtime( true ) < $stop_at );
				} finally {
					LinkCleanup::release_lock();
				}
			}
		);
	}
}
