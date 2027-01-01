<?php
/**
 * Saving a ticket operation as a whole
 *
 * @package FairEvents
 */

namespace FairEvents\Services;

use WP_Error;

defined( 'WPINC' ) || die;

/**
 * What the ticket operations saved in one transaction with another plugin's
 * records have in common: TicketMove (#2952), TicketRevocation (#2953),
 * TicketDeletion (#2954), TicketCreation (#2955), TicketAssignment (#2956) and
 * TicketActivityChange (#2957).
 *
 * phpcs:disable WordPress.DB.DirectDatabaseQuery
 */
class AtomicSave {

	/**
	 * Whether one transaction covers all these tables: each exists, uses
	 * InnoDB, and is reached over the same database connection. An older site
	 * may keep tables in an engine without rollback, and a database drop-in
	 * may split tables between servers.
	 *
	 * @param string[] $tables Prefixed table names.
	 * @return bool
	 */
	public static function covers( array $tables ) {
		global $wpdb;

		$tables        = array_values( array_unique( $tables ) );
		$transactional = $wpdb->get_col(
			$wpdb->prepare(
				'SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND ENGINE = %s AND TABLE_NAME IN (' . implode( ', ', array_fill( 0, count( $tables ), '%s' ) ) . ')',
				array_merge( array( 'InnoDB' ), $tables )
			)
		);
		if ( count( (array) $transactional ) !== count( $tables ) ) {
			return false;
		}

		$connection = (int) $wpdb->get_var( 'SELECT CONNECTION_ID()' );
		foreach ( $tables as $table ) {
			$used = (int) $wpdb->get_var(
				$wpdb->prepare( 'SELECT CONNECTION_ID() + 0 * COUNT(*) FROM ( SELECT 1 FROM %i LIMIT 1 ) AS probe', $table )
			);
			if ( ! $connection || $used !== $connection ) {
				return false;
			}
		}

		return true;
	}

	/**
	 * Run a transaction without letting $wpdb reconnect. When the connection
	 * drops, the server undoes the transaction, but $wpdb would open a new
	 * one and save each remaining write on its own. Without retries, the
	 * request ends instead.
	 *
	 * @param callable $transaction Starts and ends the transaction.
	 * @return mixed Its result.
	 */
	public static function without_reconnecting( callable $transaction ) {
		global $wpdb;

		if ( ! isset( $wpdb->reconnect_retries ) ) {
			return $transaction();
		}

		$retries                 = $wpdb->reconnect_retries;
		$wpdb->reconnect_retries = 0;
		try {
			return $transaction();
		} finally {
			$wpdb->reconnect_retries = $retries;
		}
	}

	/**
	 * The refusal of an organizer's change past a limit, with every limit it
	 * goes past.
	 *
	 * @param array[] $exceeding Projections past their limit (TicketCapacity::projection()).
	 * @return WP_Error
	 */
	public static function capacity_error( array $exceeding ) {
		return new WP_Error(
			'capacity_exceeded',
			sprintf(
				/* translators: 1: event date, ticket type or activity name, 2: places taken after the change, 3: capacity */
				_n(
					'%1$s would have %2$d of %3$d place taken.',
					'%1$s would have %2$d of %3$d places taken.',
					(int) $exceeding[0]['capacity'],
					'fair-events'
				),
				$exceeding[0]['label'],
				$exceeding[0]['after'],
				$exceeding[0]['capacity']
			),
			array(
				'status'      => 409,
				'projection'  => $exceeding[0],
				'projections' => $exceeding,
			)
		);
	}
}
