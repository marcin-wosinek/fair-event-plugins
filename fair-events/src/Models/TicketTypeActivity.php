<?php
/**
 * Ticket Type Activity model for Fair Events
 *
 * The activities an "A la carta" ticket type offers, and the price of each
 * in every sale period (#2600).
 *
 * @package FairEvents
 */

namespace FairEvents\Models;

defined( 'WPINC' ) || die;

/**
 * Ticket Type Activity model class
 *
 * An offered activity with no price row in a period is unavailable there;
 * only a stored zero price is free (the same rule as TicketOptionPrice).
 *
 * phpcs:disable WordPress.DB.DirectDatabaseQuery
 */
class TicketTypeActivity {

	/**
	 * Offered-activities table name.
	 *
	 * @return string
	 */
	private static function activities_table() {
		global $wpdb;
		return $wpdb->prefix . 'fair_events_ticket_type_activities';
	}

	/**
	 * Activity prices table name.
	 *
	 * @return string
	 */
	private static function prices_table() {
		global $wpdb;
		return $wpdb->prefix . 'fair_events_ticket_type_activity_prices';
	}

	/**
	 * Get the activities every ticket type of an event date offers.
	 *
	 * @param int $event_date_id Event date ID.
	 * @return array<int, int[]> Option IDs keyed by ticket type ID.
	 */
	public static function get_offered_by_event_date_id( $event_date_id ) {
		global $wpdb;

		$rows = $wpdb->get_results(
			$wpdb->prepare(
				'SELECT a.ticket_type_id, a.ticket_option_id FROM %i a INNER JOIN %i t ON a.ticket_type_id = t.id WHERE t.event_date_id = %d ORDER BY a.ticket_type_id ASC, a.ticket_option_id ASC',
				self::activities_table(),
				$wpdb->prefix . 'fair_events_ticket_types',
				$event_date_id
			)
		);

		$offered = array();
		foreach ( (array) $rows as $row ) {
			$offered[ (int) $row->ticket_type_id ][] = (int) $row->ticket_option_id;
		}

		return $offered;
	}

	/**
	 * Get the stored activity prices of an event date's ticket types.
	 *
	 * @param int $event_date_id Event date ID.
	 * @return array<int, array{ticket_type_id: int, ticket_option_id: int, sale_period_id: int, price: float}>
	 */
	public static function get_prices_by_event_date_id( $event_date_id ) {
		global $wpdb;

		$rows = $wpdb->get_results(
			$wpdb->prepare(
				'SELECT p.* FROM %i p INNER JOIN %i t ON p.ticket_type_id = t.id WHERE t.event_date_id = %d ORDER BY p.ticket_type_id ASC, p.ticket_option_id ASC, p.sale_period_id ASC',
				self::prices_table(),
				$wpdb->prefix . 'fair_events_ticket_types',
				$event_date_id
			)
		);

		$prices = array();
		foreach ( (array) $rows as $row ) {
			$prices[] = array(
				'ticket_type_id'   => (int) $row->ticket_type_id,
				'ticket_option_id' => (int) $row->ticket_option_id,
				'sale_period_id'   => (int) $row->sale_period_id,
				'price'            => (float) $row->price,
			);
		}

		return $prices;
	}

	/**
	 * Replace the configuration of some ticket types: their offered
	 * activities and activity prices are deleted and the given ones stored.
	 *
	 * @param int[]                                                                                            $ticket_type_ids Ticket types whose configuration is replaced.
	 * @param array<int, int[]>                                                                                $offered         Option IDs keyed by ticket type ID.
	 * @param array<int, array{ticket_type_id: int, ticket_option_id: int, sale_period_id: int, price: float}> $prices          Prices to store.
	 * @return bool False when a row could not be written.
	 */
	public static function replace_for_ticket_types( array $ticket_type_ids, array $offered, array $prices ) {
		global $wpdb;

		foreach ( $ticket_type_ids as $ticket_type_id ) {
			self::delete_by_ticket_type_id( (int) $ticket_type_id );
		}

		foreach ( $offered as $ticket_type_id => $option_ids ) {
			foreach ( array_unique( $option_ids ) as $option_id ) {
				$written = $wpdb->query(
					$wpdb->prepare(
						'INSERT IGNORE INTO %i (ticket_type_id, ticket_option_id) VALUES (%d, %d)',
						self::activities_table(),
						$ticket_type_id,
						$option_id
					)
				);
				if ( false === $written ) {
					return false;
				}
			}
		}

		foreach ( $prices as $row ) {
			$written = $wpdb->query(
				$wpdb->prepare(
					'INSERT INTO %i (ticket_type_id, ticket_option_id, sale_period_id, price) VALUES (%d, %d, %d, %f)
					ON DUPLICATE KEY UPDATE price = VALUES(price)',
					self::prices_table(),
					$row['ticket_type_id'],
					$row['ticket_option_id'],
					$row['sale_period_id'],
					$row['price']
				)
			);
			if ( false === $written ) {
				return false;
			}
		}

		return true;
	}

	/**
	 * Delete a ticket type's offered activities and activity prices.
	 *
	 * @param int $ticket_type_id Ticket type ID.
	 * @return void
	 */
	public static function delete_by_ticket_type_id( $ticket_type_id ) {
		global $wpdb;

		foreach ( array( self::activities_table(), self::prices_table() ) as $table ) {
			$wpdb->delete( $table, array( 'ticket_type_id' => $ticket_type_id ), array( '%d' ) );
		}
	}

	/**
	 * Delete everything that refers to an activity (called when it is removed).
	 *
	 * @param int $ticket_option_id Ticket option ID.
	 * @return void
	 */
	public static function delete_by_option_id( $ticket_option_id ) {
		global $wpdb;

		foreach ( array( self::activities_table(), self::prices_table() ) as $table ) {
			$wpdb->delete( $table, array( 'ticket_option_id' => $ticket_option_id ), array( '%d' ) );
		}
	}

	/**
	 * Delete the activity prices of a sale period (called when it is removed).
	 *
	 * @param int $sale_period_id Sale period ID.
	 * @return void
	 */
	public static function delete_by_sale_period_id( $sale_period_id ) {
		global $wpdb;

		$wpdb->delete( self::prices_table(), array( 'sale_period_id' => $sale_period_id ), array( '%d' ) );
	}

	/**
	 * Delete the configuration of every ticket type of an event date.
	 *
	 * @param int $event_date_id Event date ID.
	 * @return bool True on success, false on failure.
	 */
	public static function delete_by_event_date_id( $event_date_id ) {
		global $wpdb;

		foreach ( array( self::activities_table(), self::prices_table() ) as $table ) {
			$deleted = $wpdb->query(
				$wpdb->prepare(
					'DELETE a FROM %i a INNER JOIN %i t ON a.ticket_type_id = t.id WHERE t.event_date_id = %d',
					$table,
					$wpdb->prefix . 'fair_events_ticket_types',
					$event_date_id
				)
			);
			if ( false === $deleted ) {
				return false;
			}
		}

		return true;
	}
}
