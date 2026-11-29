<?php
/**
 * Synthetic local reconciliation fixtures; loaded only by the E2E plugin.
 *
 * @package FairEventsE2E
 *
 * phpcs:disable WordPress.DB.DirectDatabaseQuery -- test-only fixtures and cleanup.
 */

defined( 'ABSPATH' ) || exit;

add_action(
	'rest_api_init',
	static function () {
		register_rest_route(
			'fair-e2e/v1',
			'/settlements/reconciliation',
			array(
				'methods'             => WP_REST_Server::CREATABLE,
				'permission_callback' => static function () {
					return current_user_can( 'manage_options' ); },
				'callback'            => static function ( WP_REST_Request $request ) {
					global $wpdb;
					$provider = new \FairPaymentsConnector\Database\SettlementRepository();
					$store = new \FairPaymentsConnector\Services\SettlementStore();
					$schema = '\FairFinance\Database\Schema';
					$payments = \FairPaymentsConnector\Database\Schema::get_payments_table_name();
					$entries = $schema::get_financial_entries_table_name();
					$schema::create_tables();
					$action = $request->get_param( 'action' ) ?? 'seed';
					if ( 'cleanup' === $action ) {
						foreach ( array( 'decisions', 'evidence', 'history', 'context' ) as $kind ) {
							$wpdb->query( $wpdb->prepare( 'TRUNCATE TABLE %i', $schema::reconciliation_table( $kind ) ) );
						}
						$wpdb->query( $wpdb->prepare( 'DELETE l FROM %i l LEFT JOIN %i e ON e.id = l.entry_id LEFT JOIN %i t ON t.id = l.transaction_id WHERE e.description LIKE %s OR t.description LIKE %s', \FairPaymentsConnector\Models\EntryTransaction::get_table_name(), $entries, $payments, 'Reconcile fixture%', 'Reconcile fixture%' ) );
						// Generated allocations such as report costs carry no fixture description.
						$wpdb->query( $wpdb->prepare( 'DELETE c FROM %i c INNER JOIN %i p ON p.id = c.parent_entry_id WHERE p.description LIKE %s', $entries, $entries, 'Reconcile fixture%' ) );
						$wpdb->query( $wpdb->prepare( 'DELETE FROM %i WHERE description LIKE %s', $entries, 'Reconcile fixture%' ) );
						$wpdb->query( $wpdb->prepare( 'DELETE FROM %i WHERE description LIKE %s', $payments, 'Reconcile fixture%' ) );
						return array( 'cleaned' => true );
					}
					if ( 'fail_write' === $action ) {
						update_option( 'fair_e2e_reconciliation_fail', (bool) $request->get_param( 'enabled' ) );
						return array( 'updated' => true );
					}
					if ( 'seed' !== $action ) {
						$id = (int) $request->get_param( 'settlement_id' );
						$settlement = $provider->get_settlement( $id );
						if ( 'converge' === $action ) {
							$target_account = $store->ensure_connected_account( 'org_e2e0001' );
							$revision = $provider->get_revision( $settlement['csv_revision_id'] );
							$facts = json_decode( $revision['facts'], true );
							$facts['provider_id'] = 'stl_historymerge';
							$facts['amount'] = '38.55';
							$target_id = $store->upsert_api_settlement( $target_account, $facts );
							$result = $store->confirm_account( (int) $settlement['account_id'], 'org_e2e0001' );
							return is_wp_error( $result ) ? $result : array( 'settlement_id' => $target_id );
						}
						if ( 'source_change' === $action || 'metadata' === $action ) {
							if ( 'metadata' === $action ) {
								$provider->update_settlement( $id, array( 'last_refreshed_at' => current_time( 'mysql', true ) ) );
							} else {
								$source = $settlement['api_revision_id'] ? 'api' : 'csv';
								$revision = $provider->get_revision( $settlement[ $source . '_revision_id' ] );
								$items = $provider->get_items( $revision['id'] );
								$items[0]['settlement_amount'] = '26.00';
								unset( $revision['id'], $revision['created_at'] );
								$new = $provider->insert_revision( $revision );
								$provider->save_items( $new, $items );
								$provider->update_settlement( $id, array( $source . '_revision_id' => $new ) );
							}
							return array( 'updated' => true );
						}
						if ( 'record_fees' === $action ) {
							foreach ( array(
								'tr_reconcile01' => '0.90',
								'tr_reconcile02' => '0.55',
							) as $reference => $fee ) {
								$wpdb->update( $payments, array( 'mollie_fee' => $fee ), array( 'mollie_payment_id' => $reference ) );
							}
							return array( 'updated' => true );
						}
						if ( 'categorize' === $action ) {
							// Independent allocation edits, including an explicit untagged row.
							$data = array();
							foreach ( array( 'tag', 'budget_id', 'amount', 'description' ) as $field ) {
								if ( $request->has_param( $field ) ) {
									$data[ $field ] = $request->get_param( $field );
								}
							}
							$wpdb->update( $entries, $data, array( 'id' => (int) $request['entry_id'] ) );
							return array( 'updated' => true );
						}
						if ( 'delete_transaction' === $action ) {
							$wpdb->delete( $payments, array( 'id' => (int) $request['transaction_id'] ) );
							return array( 'deleted' => true );
						}
						if ( 'arrive' === $action || 'duplicate' === $action ) {
							$wpdb->insert(
								$payments,
								array(
									'mollie_payment_id' => 'tr_reconcile02',
									'amount'            => '15.00',
									'currency'          => 'EUR',
									'status'            => 'paid',
									'testmode'          => 0,
									'description'       => 'Reconcile fixture payment B',
								)
							);
							return array( 'transaction_id' => (int) $wpdb->insert_id );
						}
						return new WP_Error( 'invalid_fixture', 'Unknown fixture action.', array( 'status' => 400 ) );
					}
					$origin = $request->get_param( 'origin' ) ?? 'csv';
					$variant = $request->get_param( 'variant' ) ?? 'fees';
					$account_id = $request->get_param( 'account_id' ) ?? $provider->insert_account(
						array(
							'label'    => 'Reconcile fixture account',
							'verified' => false,
						)
					);
					$account = $provider->get_account( $account_id );
					$items = array();
					$payment_list = array( array( 'tr_reconcile01', '25.00' ), array( 'tr_reconcile02', '15.00' ) );
					$recorded_fees = array( '0.90', '0.55' );
					if ( 'mixed' === $variant ) {
						// #2509: five payments, then the earlier payments of two refunds.
						$payment_list = array( array( 'tr_reconcile01', '25.00' ), array( 'tr_reconcile02', '70.00' ), array( 'tr_reconcile03', '45.00' ), array( 'tr_reconcile04', '25.00' ), array( 'tr_reconcile05', '15.00' ), array( 'tr_reconcile06', '40.00' ), array( 'tr_reconcile07', '25.00' ) );
						$recorded_fees = array( '1.07', '2.28', '0.79', '0.55', '0.39', '0.73', '0.55' );
					}
					foreach ( 'mixed' === $variant ? array_slice( $payment_list, 0, 5 ) : $payment_list as $payment ) {
						$items[] = \FairPaymentsConnector\Settlements\Movements::make(
							array(
								'type'                => 'payment',
								'external_id'         => $payment[0],
								'payment_reference'   => $payment[0],
								'amount'              => $payment[1],
								'currency'            => 'EUR',
								'settlement_amount'   => $payment[1],
								'settlement_currency' => 'EUR',
								'description'         => 'Reconcile fixture payment',
								'provider_status'     => 'paid',
							)
						);
					}
					$payout = '40.00';
					if ( 'fees' === $variant ) {
						$payout = '38.55';
						$items[] = \FairPaymentsConnector\Settlements\Movements::make(
							array(
								'type'                => 'fee',
								'is_aggregate'        => true,
								'settlement_amount'   => '-1.45',
								'settlement_currency' => 'EUR',
								'description'         => 'Reconcile fixture aggregate fees',
							)
						);
					}
					if ( 'fractional' === $variant ) {
						$payout = '38.55';
						foreach ( array( '-0.725', '-0.725' ) as $index => $fee ) {
							$items[] = \FairPaymentsConnector\Settlements\Movements::make(
								array(
									'type'                => 'fee',
									'is_aggregate'        => true,
									'settlement_amount'   => $fee,
									'settlement_currency' => 'EUR',
									'description'         => 'Reconcile fixture fractional fees ' . ( $index + 1 ),
								)
							);
						}
					}
					$line = static function ( $group, $gross, $method, $description, $count = null ) {
						$report = \FairPaymentsConnector\Settlements\Report::line(
							'2026',
							'05',
							$group,
							array(
								'method'      => $method,
								'count'       => $count,
								'amountGross' => array(
									'value'    => $gross,
									'currency' => 'EUR',
								),
							)
						);
						return \FairPaymentsConnector\Settlements\Movements::make(
							array(
								'type'                => 'costs' === $group ? 'fee' : 'summary',
								'is_aggregate'        => true,
								'settlement_amount'   => \FairPaymentsConnector\Settlements\Report::contribution( $report )['value'],
								'settlement_currency' => 'EUR',
								'description'         => $description,
								'raw_type'            => '2026-05|' . (string) $method,
								'report'              => $report,
							)
						);
					};
					if ( 'mixed' === $variant ) {
						// The #2509 report: exact fees by method, a refund cost line and
						// the rounding Mollie withheld with the payment fees.
						$payout = '121.92';
						foreach ( array( array( 'tr_reconcile06', '40.00' ), array( 'tr_reconcile07', '12.50' ) ) as $index => $refund ) {
							$items[] = \FairPaymentsConnector\Settlements\Movements::make(
								array(
									'type'                => 'refund',
									'external_id'         => 're_reconcile0' . ( $index + 6 ),
									'payment_reference'   => $refund[0],
									'amount'              => $refund[1],
									'currency'            => 'EUR',
									'settlement_amount'   => '-' . $refund[1],
									'settlement_currency' => 'EUR',
									'description'         => 'Reconcile fixture refund',
									'provider_status'     => 'refunded',
								)
							);
						}
						$items[] = $line( 'revenue', '25.00', 'creditcard', 'Cards - Online - Default', 1 );
						$items[] = $line( 'revenue', '70.00', 'creditcard', 'Cards - Online - Domestic Consumer', 2 );
						$items[] = $line( 'revenue', '-52.50', 'refund', 'Cards - Online - Domestic Consumer Refund', 2 );
						$items[] = $line( 'revenue', '70.00', 'creditcard', 'Cards - Online - European Commercial', 1 );
						$items[] = $line( 'revenue', '15.00', 'paybybank', 'Pay By Bank', 1 );
						$items[] = $line( 'costs', '1.0625', 'creditcard', 'Cards - Online - Default', 1 );
						$items[] = $line( 'costs', '1.3400', 'creditcard', 'Cards - Online - Domestic Consumer', 2 );
						$items[] = $line( 'costs', '2.2800', 'creditcard', 'Cards - Online - European Commercial', 1 );
						$items[] = $line( 'costs', '0.3850', 'paybybank', 'Pay By Bank', 1 );
						$items[] = $line( 'costs', '0.5000', 'refund', 'Refunds', 2 );
						$items[] = $line( 'costs', '0.0125', null, 'Rounding differences', 2 );
					}
					if ( 'compensation' === $variant ) {
						// A Mollie report: payment fees by method, and an invoice
						// compensation line without a payment method (#2344).
						$payout = '38.57';
						$items[] = $line( 'revenue', '40.00', 'ideal', 'iDEAL' );
						$items[] = $line( 'costs', '1.45', 'ideal', 'iDEAL' );
						$items[] = $line( 'costs', '-0.02', null, 'Reconcile fixture invoice compensation' );
					}
					if ( 'unknown' === $variant ) {
						$items[] = \FairPaymentsConnector\Settlements\Movements::make(
							array(
								'type'                => 'unknown',
								'settlement_amount'   => '0.00',
								'settlement_currency' => 'EUR',
								'needs_review'        => true,
							)
						);
					}
					if ( 'refund' === $variant ) {
						$items[1]['type'] = 'refund';
						$items[1]['external_id'] = 're_reconcile02';
						$items[1]['settlement_amount'] = '-15.00';
						$payout = '10.00';
					}
					$items = \FairPaymentsConnector\Settlements\Movements::assign_identities( $items );
					$facts = array(
						'provider_id' => 'api' === $origin ? 'stl_reconcile' : null,
						'reference'   => 'RECONCILE.2605.01',
						'currency'    => 'EUR',
						'amount'      => 'api' === $origin ? $payout : null,
						'status'      => 'paidout',
						'created_at'  => '2026-05-01 00:00:00',
						'settled_at'  => '2026-05-02 00:00:00',
						'invoice_id'  => null,
						'balance_id'  => null,
					);
					$id = $provider->insert_settlement(
						array(
							'account_id'   => $account_id,
							'reference'    => $facts['reference'],
							'provider_id'  => $facts['provider_id'],
							'currency'     => 'EUR',
							'amount'       => $facts['amount'],
							'completeness' => 'unverified',
						)
					);
					$revision_id = $provider->insert_revision(
						array(
							'settlement_id' => $id,
							'source'        => $origin,
							'status'        => 'published',
							'content_hash'  => \FairPaymentsConnector\Settlements\Movements::content_hash( $facts, $items ),
							'facts'         => wp_json_encode( $facts ),
							'coverage'      => wp_json_encode(
								'api' === $origin ? array(
									'retrieved' => array(
										'payments'    => 'mixed' === $variant ? 5 : 2,
										'captures'    => 0,
										'refunds'     => 'mixed' === $variant ? 2 : 0,
										'chargebacks' => 0,
									),
								) : array( 'format' => 'en' )
							),
							'totals'        => wp_json_encode( \FairPaymentsConnector\Settlements\Movements::totals( $items ) ),
							'item_count'    => count( $items ),
							'published_at'  => current_time( 'mysql', true ),
						)
					);
					$provider->save_items( $revision_id, $items );
					$provider->update_settlement( $id, array( $origin . '_revision_id' => $revision_id ) );
					$ids = array();
					foreach ( $payment_list as $index => $payment ) {
						if ( $request->get_param( 'missing' ) && 1 === $index ) {
							continue;
						}
						$existing = $request->get_param( 'reuse_transactions' ) ? \FairPaymentsConnector\Models\Transaction::get_by_mollie_id( $payment[0] ) : null;
						if ( $existing ) {
							$ids[] = (int) $existing->id;
							continue; }
						$wpdb->insert(
							$payments,
							array(
								'mollie_payment_id' => $payment[0],
								'amount'            => $payment[1],
								'currency'          => 'EUR',
								'status'            => 'paid',
								'testmode'          => 0,
								'description'       => 'Reconcile fixture payment ' . ( $index + 1 ),
								// Transaction-attributed fees that explain the payout.
								'mollie_fee'        => $request->get_param( 'transaction_fees' ) ? $recorded_fees[ $index ] : null,
							)
						);
						$ids[] = (int) $wpdb->insert_id;
					}
					$padding = (int) $request->get_param( 'bank_padding' );
					for ( $i = 0; $i < $padding; ++$i ) {
						\FairFinance\Models\FinancialEntry::create( 1, 'income', '2026-01-01', 'Reconcile fixture decoy' );
					}
					$entry_id = \FairFinance\Models\FinancialEntry::create( (float) $payout, 'income', '2026-05-02', 'Reconcile fixture RECONCILE.2605.01' );
					return array(
						'settlement_id'   => $id,
						'entry_id'        => $entry_id,
						'account_id'      => $account_id,
						'transaction_ids' => $ids,
						'revision_id'     => $revision_id,
					);
				},
			)
		);
	}
);

// Deterministic database failure after decision/context writes, before commit.
add_filter(
	'query',
	static function ( $query ) {
		if ( str_starts_with( $query, 'INSERT INTO' ) && str_contains( $query, 'fair_finance_reconciliation_evidence' ) && get_option( 'fair_e2e_reconciliation_fail' ) ) {
			return 'INSERT INTO fair_e2e_deliberately_missing_table (id) VALUES (1)';
		}
		return $query;
	}
);
