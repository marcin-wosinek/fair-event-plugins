<?php
/**
 * Which records of which plugin name a participant.
 *
 * @package FairEventsShared
 *
 * phpcs:disable WordPress.DB.DirectDatabaseQuery -- existence and link checks legitimately bypass caching.
 */

namespace FairEventsShared\Participants;

defined( 'WPINC' ) || die;

/**
 * Declaration of every optional plugin's links to a Fair Audience
 * participant (#2943).
 *
 * Only the owning plugin writes its tables, through LinkCleanup and
 * LinkRepair. Fair Audience uses this declaration to look, never to write:
 * whether a plugin that isn't running still stores something about a
 * participant, even when its files were removed.
 */
class LinkedRecords {

	const EVENTS   = 'fair-events';
	const FORM     = 'fair-form';
	const PAYMENTS = 'fair-payments-connector';
	const FINANCE  = 'fair-finance';

	/**
	 * Nothing names the participant: no storage, or no matching record.
	 */
	const NONE = 'none';

	/**
	 * At least one record names the participant.
	 */
	const LINKED = 'linked';

	/**
	 * The storage is incomplete or can't be read, so nothing is known.
	 */
	const UNREADABLE = 'unreadable';

	/**
	 * Linked tables by owner: table name without the site prefix => link
	 * column => state column.
	 *
	 * @return array<string, array<string, array<string, string>>>
	 */
	public static function all() {
		return array(
			self::EVENTS   => array(
				'fair_events_signups'          => array( 'participant_id' => 'participant_link_state' ),
				'fair_events_tickets'          => array(
					'purchaser_participant_id' => 'purchaser_link_state',
					'holder_participant_id'    => 'holder_link_state',
				),
				'fair_events_ticket_transfers' => array(
					'from_participant_id' => 'from_link_state',
					'to_participant_id'   => 'to_link_state',
				),
			),
			self::FORM     => array(
				'fair_audience_questionnaire_submissions' => array( 'participant_id' => 'participant_link_state' ),
			),
			self::PAYMENTS => array(
				'fair_payment_transactions' => array( 'participant_id' => 'participant_link_state' ),
			),
			self::FINANCE  => array(
				'fair_payment_financial_entries' => array( 'participant_id' => 'participant_link_state' ),
			),
		);
	}

	/**
	 * Linked tables of one owner.
	 *
	 * @param string $owner Owner plugin slug.
	 * @return array<string, array<string, string>>
	 */
	public static function tables( $owner ) {
		$all = self::all();
		return isset( $all[ $owner ] ) ? $all[ $owner ] : array();
	}

	/**
	 * Whether an owner's stored records name a participant. Read-only, and
	 * independent of the owner's code being installed.
	 *
	 * @param string $owner          Owner plugin slug.
	 * @param int    $participant_id Participant ID.
	 * @return string One of NONE, LINKED or UNREADABLE.
	 */
	public static function look_up( $owner, $participant_id ) {
		global $wpdb;

		$tables = self::tables( $owner );
		if ( ! $tables ) {
			return self::UNREADABLE;
		}

		$suppressed = $wpdb->suppress_errors( true );
		try {
			$present = array();
			foreach ( array_keys( $tables ) as $name ) {
				$exists = self::table_exists( $wpdb->prefix . $name );
				if ( null === $exists ) {
					return self::UNREADABLE;
				}
				if ( $exists ) {
					$present[] = $name;
				}
			}

			if ( ! $present ) {
				return self::NONE;
			}

			$linked = false;
			foreach ( $present as $name ) {
				foreach ( array_keys( $tables[ $name ] ) as $column ) {
					$found = self::has_link( $wpdb->prefix . $name, $column, $participant_id );
					if ( null === $found ) {
						return self::UNREADABLE;
					}
					$linked = $linked || $found;
				}
			}

			if ( count( $present ) !== count( $tables ) ) {
				return self::UNREADABLE;
			}

			return $linked ? self::LINKED : self::NONE;
		} finally {
			$wpdb->suppress_errors( $suppressed );
		}
	}

	/**
	 * Whether a table exists.
	 *
	 * @param string $table Table name.
	 * @return bool|null Null when the database didn't answer.
	 */
	public static function table_exists( $table ) {
		global $wpdb;

		$wpdb->last_error = '';
		$found            = $wpdb->get_var( $wpdb->prepare( 'SHOW TABLES LIKE %s', $wpdb->esc_like( $table ) ) );

		return '' !== (string) $wpdb->last_error ? null : $found === $table;
	}

	/**
	 * Whether any row of a table names a participant in a column.
	 *
	 * @param string $table          Table name.
	 * @param string $column         Link column.
	 * @param int    $participant_id Participant ID.
	 * @return bool|null Null when the column can't be read.
	 */
	public static function has_link( $table, $column, $participant_id ) {
		global $wpdb;

		$wpdb->last_error = '';
		$count            = $wpdb->get_var(
			$wpdb->prepare( 'SELECT EXISTS( SELECT 1 FROM %i WHERE %i = %d )', $table, $column, $participant_id )
		);

		if ( null !== $count && '' === (string) $wpdb->last_error ) {
			return (bool) (int) $count;
		}

		// An empty table names nobody, whatever its layout: another plugin
		// may have created it for an owner that was never installed.
		$wpdb->last_error = '';
		$any              = $wpdb->get_var( $wpdb->prepare( 'SELECT EXISTS( SELECT 1 FROM %i )', $table ) );

		return '0' === (string) $any && '' === (string) $wpdb->last_error ? false : null;
	}
}
