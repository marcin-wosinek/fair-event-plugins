<?php
/**
 * Create transactions as each payment owner does and report the stored
 * integration fee, for the #1655/#2606 waiver/2% API regression tests:
 * through the Connector's Transaction::create(), or with `standalone`
 * through the TransactionStore::create() Fair Events uses without it (#2739).
 *
 * Creates one transaction a second before and one exactly at local midnight
 * on 1 March 2027 in the given site timezone, reads back the stored
 * application_fee of each, marks the first paid and reads its fee again
 * (`paid_after`), then deletes both and restores the timezone.
 *
 * Usage: wp eval-file .../transaction-fee-fixture.php <timezone> [standalone]
 *
 * @package FairPaymentsConnector
 */

// phpcs:disable WordPress.DB.DirectDatabaseQuery -- Test fixture inspects and cleans up custom-table rows directly.

defined( 'ABSPATH' ) || exit;

use FairEvents\Payments\TransactionStore;
use FairPaymentsConnector\Database\Schema;
use FairPaymentsConnector\Models\Transaction;

$fixture_timezone = isset( $args[0] ) ? sanitize_text_field( $args[0] ) : 'UTC';
if ( ! in_array( $fixture_timezone, timezone_identifiers_list(), true ) ) {
	WP_CLI::error( 'A valid timezone is required.' );
}

$standalone = 'standalone' === ( $args[1] ?? '' );

global $wpdb;
$table_name        = Schema::get_payments_table_name();
$previous_timezone = get_option( 'timezone_string', '' );
$previous_offset   = get_option( 'gmt_offset', 0 );
update_option( 'timezone_string', $fixture_timezone );

$moments = array(
	'before' => new DateTimeImmutable( '2027-02-28 23:59:59', wp_timezone() ),
	'cutoff' => new DateTimeImmutable( '2027-03-01 00:00:00', wp_timezone() ),
);
$fees    = array();

foreach ( $moments as $name => $moment ) {
	$data           = array(
		'amount'       => 1000,
		'currency'     => 'EUR',
		'description'  => 'Integration fee fixture ' . $name,
		'access_token' => wp_generate_password( 64, false ),
	);
	$transaction_id = $standalone
		? TransactionStore::create(
			$data,
			array(
				array(
					'name'   => 'Ticket',
					'amount' => 1000,
				),
			),
			$moment
		)
		: Transaction::create( $data, $moment );
	if ( ! $transaction_id ) {
		WP_CLI::error( 'Could not create the ' . $name . ' transaction fixture.' );
	}
	$fees[ $name ] = (float) $wpdb->get_var(
		$wpdb->prepare( 'SELECT application_fee FROM %i WHERE id = %d', $table_name, $transaction_id )
	);
	if ( 'before' === $name ) {
		// Paid after the cutoff: the fee stays the one decided at creation.
		TransactionStore::transition( $transaction_id, 'draft', 'paid' );
		$fees['paid_after'] = (float) TransactionStore::get( $transaction_id )->application_fee;
	}
	$wpdb->delete( Schema::get_line_items_table_name(), array( 'transaction_id' => $transaction_id ), array( '%d' ) );
	$wpdb->delete( $table_name, array( 'id' => $transaction_id ), array( '%d' ) );
}

update_option( 'timezone_string', $previous_timezone );
update_option( 'gmt_offset', $previous_offset );

WP_CLI::line( 'TRANSACTION_FEE_FIXTURE:' . wp_json_encode( $fees ) );
