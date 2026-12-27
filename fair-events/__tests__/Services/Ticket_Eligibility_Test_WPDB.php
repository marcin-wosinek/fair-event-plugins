<?php
/**
 * $wpdb double for ticket eligibility tests.
 *
 * @package FairEvents
 */

namespace FairEvents\Tests\Services;

/**
 * Extends the bootstrap's Fair_Test_WPDB with the per-event-date list reads
 * the eligibility rules make, answered from seeded rows.
 */
class Ticket_Eligibility_Test_WPDB extends \Fair_Test_WPDB {

	/**
	 * Seeded lists, keyed by unprefixed table name.
	 *
	 * @var array<string, object[]>
	 */
	private $lists = array();

	/**
	 * Seed a row of an event date, for reads by ID and by event date.
	 *
	 * @param string $table Unprefixed table name.
	 * @param array  $row   Row; needs id and event_date_id.
	 * @return void
	 */
	public function seed( $table, array $row ) {
		$row += array(
			'name'       => 'Row ' . $row['id'],
			'capacity'   => null,
			'price'      => 0,
			'sort_order' => 0,
			'created_at' => '2026-01-01 00:00:00',
			'updated_at' => '2026-01-01 00:00:00',
		);

		$this->lists[ $table ][] = (object) $row;
		$this->seed_row( $this->prefix . $table, $row['id'], (object) $row );
	}

	/**
	 * Answer list reads by event date from the seeded rows.
	 *
	 * @param array|mixed $query Value returned by prepare().
	 * @return array
	 */
	public function get_results( $query ) {
		if ( ! is_array( $query ) || ! str_contains( $query['query'], 'FROM %i WHERE event_date_id = %d' ) ) {
			return parent::get_results( $query );
		}

		return array_values(
			array_filter(
				$this->lists[ substr( $query['table'], strlen( $this->prefix ) ) ] ?? array(),
				static function ( $row ) use ( $query ) {
					return (int) $row->event_date_id === $query['id'];
				}
			)
		);
	}
}
