<?php
/**
 * One transaction's request for a Mollie payment
 *
 * @package FairEventsShared
 *
 * phpcs:disable WordPress.DB.DirectDatabaseQuery -- payment state must never be cached.
 */

namespace FairEventsShared\Payments;

use FairEventsShared\Money;

defined( 'WPINC' ) || die;

/**
 * Makes sure a transaction gets one Mollie payment, also when Mollie's
 * answer to an earlier request was lost (#3071).
 *
 * Before Mollie is asked for a payment, the request's idempotency key is
 * stored with the transaction. A later request that finds a key first looks
 * for the payment at Mollie, and asks for one only when Mollie has none.
 * The key alone isn't enough: Mollie ties it to the access token, which is
 * renewed regularly.
 *
 * Fair Payments Connector and Fair Events both start payments through
 * start(), each with its own Mollie client. Only the plugin that owns the
 * connection may call it. It fires no hooks and writes no log: callers do,
 * from the outcome, once the lock is released.
 */
class PaymentAttempt {

	/**
	 * Key of a transaction Mollie was never asked about.
	 */
	const NOT_SENT = '';

	/**
	 * Key of a transaction from before keys were stored: Mollie may have
	 * been asked.
	 */
	const UNKNOWN = 'unknown';

	// Outcomes of start().
	const ALREADY_STARTED = 'already_started';
	const CREATED         = 'created';
	const ADOPTED         = 'adopted';
	const FAILED          = 'failed';
	const NOT_SAVED       = 'not_saved';
	const UNCERTAIN       = 'uncertain';

	// Results of classify().
	const MATCH    = 'match';
	const OTHER    = 'other';
	const CONFLICT = 'conflict';

	/**
	 * Seconds to wait for another request starting the same payment.
	 */
	const LOCK_TIMEOUT = 10;

	/**
	 * Limits of the search at Mollie: payments per page (Mollie's maximum),
	 * pages, and seconds.
	 */
	const PAGE_SIZE = 250;
	const MAX_PAGES = 4;
	const MAX_TIME  = 10;

	/**
	 * Seconds before the transaction's creation at which the search stops:
	 * room for clocks that differ.
	 */
	const CLOCK_MARGIN = 600;

	/**
	 * Give a draft transaction its Mollie payment: the one an earlier
	 * request created, or else a new one.
	 *
	 * @param int      $transaction_id Transaction ID.
	 * @param array    $terms          `amount` and `currency` Mollie is asked for.
	 * @param callable $list_page      Reads a page of payments, newest first: receives the cursor (or null)
	 *                                 and the seconds left, returns Mollie's decoded answer, or null on failure.
	 * @param callable $create         Creates the payment: receives the idempotency key, returns `payment`
	 *                                 (id, status, mode, checkout_url; null on failure), `refused` (whether
	 *                                 Mollie certainly created nothing) and `error` (the caller's own).
	 * @return array{outcome: string, payment: array|null, error: mixed, reason: string}
	 */
	public static function start( $transaction_id, array $terms, callable $list_page, callable $create ) {
		$transaction_id = (int) $transaction_id;
		if ( ! self::lock( $transaction_id ) ) {
			return self::outcome( self::UNCERTAIN, null, 'attempt_busy' );
		}

		try {
			return self::start_locked( $transaction_id, $terms, $list_page, $create );
		} finally {
			self::unlock( $transaction_id );
		}
	}

	/**
	 * Start the payment while holding the transaction's lock.
	 *
	 * @param int      $transaction_id Transaction ID.
	 * @param array    $terms          As for start().
	 * @param callable $list_page      As for start().
	 * @param callable $create         As for start().
	 * @return array As for start().
	 */
	private static function start_locked( $transaction_id, array $terms, callable $list_page, callable $create ) {
		$transaction = self::read( $transaction_id );
		if ( ! $transaction || 'draft' !== $transaction->status || '' !== (string) $transaction->mollie_payment_id || null !== $transaction->payment_initiated_at ) {
			return self::outcome( self::ALREADY_STARTED );
		}

		$key       = (string) $transaction->provider_attempt_key;
		$first_use = true;
		if ( self::NOT_SENT !== $key ) {
			$found = self::find( self::expected( $transaction, $terms ), $list_page );
			if ( '' !== $found['reason'] ) {
				return self::outcome( self::UNCERTAIN, null, $found['reason'] );
			}
			if ( $found['payment'] ) {
				return self::adopt( $transaction_id, $found['payment'] );
			}
			$first_use = self::UNKNOWN === $key;
		}

		if ( $first_use ) {
			$key = wp_generate_uuid4();
			if ( ! self::store_key( $transaction_id, $key ) ) {
				return self::outcome( self::UNCERTAIN, null, 'attempt_not_stored' );
			}
		}

		$answer = $create( $key );
		if ( empty( $answer['payment'] ) ) {
			// A refused key that was used before proves nothing: Mollie also
			// refuses a changed request after the first one arrived.
			if ( $first_use && ! empty( $answer['refused'] ) ) {
				self::store_key( $transaction_id, self::NOT_SENT );
			}
			return self::outcome( self::FAILED, null, '', $answer['error'] ?? null );
		}

		return self::outcome( self::save( $transaction_id, $answer['payment'] ) ? self::CREATED : self::NOT_SAVED, $answer['payment'] );
	}

	/**
	 * Take over the payment found at Mollie.
	 *
	 * @param int   $transaction_id Transaction ID.
	 * @param array $payment        Payment, see payment().
	 * @return array As for start().
	 */
	private static function adopt( $transaction_id, array $payment ) {
		if ( self::used_elsewhere( $transaction_id, $payment['id'] ) ) {
			return self::outcome( self::UNCERTAIN, $payment, 'payment_used_elsewhere' );
		}
		if ( 'open' === $payment['status'] && '' === $payment['checkout_url'] ) {
			return self::outcome( self::UNCERTAIN, $payment, 'checkout_missing' );
		}

		return self::outcome( self::save( $transaction_id, $payment ) ? self::ADOPTED : self::NOT_SAVED, $payment );
	}

	/**
	 * Reference stored with a payment at Mollie to recognize it by. It
	 * depends on the site's address, so a copy of the site, with the same
	 * transaction IDs and tokens, has another one.
	 *
	 * @param object $transaction Transaction row.
	 * @return string
	 */
	public static function reference( $transaction ) {
		return hash( 'sha256', self::site() . '|' . (int) $transaction->id . '|' . (string) $transaction->access_token );
	}

	/**
	 * Whether an HTTP status says that Mollie created nothing. A timeout, a
	 * conflict with a request in progress and a rate limit don't.
	 *
	 * @param int $status HTTP status, 0 without an answer.
	 * @return bool
	 */
	public static function is_refusal( $status ) {
		return $status >= 400 && $status < 500 && ! in_array( (int) $status, array( 408, 409, 429 ), true );
	}

	/**
	 * What a payment of the transaction looks like at Mollie.
	 *
	 * @param object $transaction Transaction row, with `created_at_unix`.
	 * @param array  $terms       `amount` and `currency`.
	 * @return array
	 */
	public static function expected( $transaction, array $terms ) {
		return array(
			'transaction_id' => (int) $transaction->id,
			'reference'      => self::reference( $transaction ),
			'token'          => (string) $transaction->access_token,
			'host'           => self::host( self::site() ),
			'mode'           => empty( $transaction->testmode ) ? 'live' : 'test',
			'amount'         => Money::format_value( (float) $terms['amount'] ),
			'currency'       => (string) $terms['currency'],
			'since'          => (int) $transaction->created_at_unix - self::CLOCK_MARGIN,
		);
	}

	/**
	 * Look for the transaction's payment at Mollie.
	 *
	 * @param array         $expected  See expected().
	 * @param callable      $list_page As for start().
	 * @param callable|null $clock     Current time in seconds; for tests.
	 * @return array{payment: array|null, reason: string} The payment, or null when Mollie has none.
	 *                                                    A reason says why neither is certain.
	 */
	public static function find( array $expected, callable $list_page, ?callable $clock = null ) {
		$clock    = $clock ?? static function () {
			return microtime( true );
		};
		$deadline = $clock() + self::MAX_TIME;
		$matches  = array();
		$from     = null;

		for ( $number = 1; $number <= self::MAX_PAGES; $number++ ) {
			$left = $deadline - $clock();
			if ( $left <= 0 ) {
				return self::not_found( 'lookup_time_limit' );
			}

			$page = self::page( $list_page( $from, $left ) );
			if ( null === $page || ( null !== $page['next'] && $page['next'] === $from ) ) {
				return self::not_found( 'lookup_failed' );
			}

			foreach ( $page['payments'] as $payment ) {
				if ( $payment['created_at'] < $expected['since'] ) {
					// Everything after this is older still.
					$page['next'] = null;
					break;
				}
				$result = self::classify( $expected, $payment );
				if ( self::CONFLICT === $result ) {
					return self::not_found( 'payment_mismatch' );
				}
				if ( self::MATCH === $result ) {
					$matches[] = $payment;
				}
			}

			if ( null === $page['next'] ) {
				return count( $matches ) > 1
					? self::not_found( 'several_payments' )
					: array(
						'payment' => $matches[0] ?? null,
						'reason'  => '',
					);
			}
			$from = $page['next'];
		}

		return self::not_found( 'lookup_page_limit' );
	}

	/**
	 * Whether a payment at Mollie belongs to the transaction.
	 *
	 * @param array $expected See expected().
	 * @param array $payment  See payment().
	 * @return string MATCH, OTHER, or CONFLICT when it can't be told.
	 */
	public static function classify( array $expected, array $payment ) {
		$reference = $payment['metadata']['attempt_ref'] ?? null;
		if ( null !== $reference ) {
			if ( ! is_string( $reference ) || ! hash_equals( $expected['reference'], $reference ) ) {
				return self::OTHER;
			}
			$ours = true;
		} else {
			// Made by a version that stored no reference.
			if ( (int) ( $payment['metadata']['transaction_id'] ?? 0 ) !== $expected['transaction_id'] ) {
				return self::OTHER;
			}
			$ours = self::returns_to_transaction( $expected, $payment['redirect_url'] );
		}

		$same_terms = $payment['mode'] === $expected['mode']
			&& $payment['currency'] === $expected['currency']
			&& Money::format_value( (float) $payment['amount'] ) === $expected['amount'];

		return $ours && $same_terms ? self::MATCH : self::CONFLICT;
	}

	/**
	 * Whether a payment sends its buyer back to this site with the
	 * transaction's own token.
	 *
	 * @param array  $expected     See expected().
	 * @param string $redirect_url Redirect URL of the payment.
	 * @return bool
	 */
	private static function returns_to_transaction( array $expected, $redirect_url ) {
		$query = array();
		wp_parse_str( (string) wp_parse_url( $redirect_url, PHP_URL_QUERY ), $query );
		$token = $query['token'] ?? '';

		return '' !== $expected['token'] && is_string( $token ) && hash_equals( $expected['token'], $token )
			&& '' !== $expected['host'] && self::host( $redirect_url ) === $expected['host'];
	}

	/**
	 * The payments and next cursor of a page.
	 *
	 * @param mixed $answer Mollie's decoded answer.
	 * @return array{payments: array[], next: string|null}|null Null when it can't be read completely.
	 */
	private static function page( $answer ) {
		if ( ! is_object( $answer ) || ! is_array( $answer->_embedded->payments ?? null ) || ! is_object( $answer->_links ?? null ) ) {
			return null;
		}

		$payments = array();
		foreach ( $answer->_embedded->payments as $item ) {
			$payment = self::payment( $item );
			if ( null === $payment ) {
				return null;
			}
			$payments[] = $payment;
		}

		$next = null;
		if ( null !== ( $answer->_links->next ?? null ) ) {
			$query = array();
			wp_parse_str( (string) wp_parse_url( (string) ( $answer->_links->next->href ?? '' ), PHP_URL_QUERY ), $query );
			$next = $query['from'] ?? null;
			if ( ! is_string( $next ) || 1 !== preg_match( '/^[A-Za-z0-9_]{1,64}$/', $next ) ) {
				return null;
			}
		}

		return array(
			'payments' => $payments,
			'next'     => $next,
		);
	}

	/**
	 * The fields of a listed payment that matter here.
	 *
	 * @param mixed $item Payment as Mollie lists it.
	 * @return array|null Null when a field is missing or unreadable.
	 */
	private static function payment( $item ) {
		// phpcs:disable WordPress.NamingConventions.ValidVariableName.UsedPropertyNotSnakeCase -- Mollie API fields.
		$created = is_string( $item->createdAt ?? null ) ? strtotime( $item->createdAt ) : false;
		if ( false === $created || ! is_string( $item->id ?? null ) || '' === $item->id || ! is_string( $item->status ?? null )
			|| ! is_string( $item->mode ?? null ) || ! isset( $item->amount->value, $item->amount->currency ) ) {
			return null;
		}

		return array(
			'id'           => $item->id,
			'status'       => $item->status,
			'mode'         => $item->mode,
			'amount'       => $item->amount->value,
			'currency'     => $item->amount->currency,
			'metadata'     => is_object( $item->metadata ?? null ) ? (array) $item->metadata : array(),
			'redirect_url' => is_string( $item->redirectUrl ?? null ) ? $item->redirectUrl : '',
			'checkout_url' => is_string( $item->_links->checkout->href ?? null ) ? $item->_links->checkout->href : '',
			'created_at'   => $created,
		);
		// phpcs:enable WordPress.NamingConventions.ValidVariableName.UsedPropertyNotSnakeCase
	}

	/**
	 * The transaction as stored now. Its creation time is read as a
	 * timestamp, because the column is in the database's time zone.
	 *
	 * @param int $transaction_id Transaction ID.
	 * @return object|null
	 */
	private static function read( $transaction_id ) {
		global $wpdb;

		return $wpdb->get_row(
			$wpdb->prepare( 'SELECT *, UNIX_TIMESTAMP(created_at) AS created_at_unix FROM %i WHERE id = %d', PaymentTables::transactions(), $transaction_id )
		);
	}

	/**
	 * Store the key of the request about to be sent, or NOT_SENT once it
	 * was refused.
	 *
	 * @param int    $transaction_id Transaction ID.
	 * @param string $key            Key.
	 * @return bool
	 */
	private static function store_key( $transaction_id, $key ) {
		global $wpdb;

		return 1 === (int) $wpdb->query(
			$wpdb->prepare(
				"UPDATE %i SET provider_attempt_key = %s WHERE id = %d AND status = 'draft' AND mollie_payment_id = ''",
				PaymentTables::transactions(),
				$key,
				$transaction_id
			)
		);
	}

	/**
	 * Store the payment of a transaction that is still waiting for one,
	 * with the mode Mollie reported.
	 *
	 * @param int   $transaction_id Transaction ID.
	 * @param array $payment        id, checkout_url and mode.
	 * @return bool
	 */
	public static function save( $transaction_id, array $payment ) {
		global $wpdb;

		return 1 === (int) $wpdb->query(
			$wpdb->prepare(
				"UPDATE %i SET mollie_payment_id = %s, checkout_url = %s, status = 'pending_payment', payment_initiated_at = %s, provider_mode = %s, testmode = %d WHERE id = %d AND status = 'draft' AND mollie_payment_id = '' AND payment_initiated_at IS NULL",
				PaymentTables::transactions(),
				$payment['id'],
				(string) $payment['checkout_url'],
				gmdate( 'Y-m-d H:i:s' ),
				$payment['mode'],
				'test' === $payment['mode'] ? 1 : 0,
				$transaction_id
			)
		);
	}

	/**
	 * Whether another transaction of this site has the payment.
	 *
	 * @param int    $transaction_id Transaction ID.
	 * @param string $payment_id     Mollie payment ID.
	 * @return bool
	 */
	private static function used_elsewhere( $transaction_id, $payment_id ) {
		global $wpdb;

		return null !== $wpdb->get_var(
			$wpdb->prepare( 'SELECT id FROM %i WHERE mollie_payment_id = %s AND id != %d LIMIT 1', PaymentTables::transactions(), $payment_id, $transaction_id )
		);
	}

	/**
	 * The site's stored address, without its scheme: switching to HTTPS
	 * doesn't make it another site.
	 *
	 * @return string
	 */
	private static function site() {
		return strtolower( rtrim( (string) preg_replace( '#^https?://#i', '', (string) get_option( 'home', '' ) ), '/' ) );
	}

	/**
	 * Host, with its port, of an address with or without a scheme.
	 *
	 * @param string $url Address.
	 * @return string
	 */
	private static function host( $url ) {
		$parts = wp_parse_url( preg_match( '#^https?://#i', (string) $url ) ? (string) $url : 'https://' . $url );
		$host  = is_array( $parts ) ? strtolower( $parts['host'] ?? '' ) : '';

		return '' !== $host && isset( $parts['port'] ) ? $host . ':' . $parts['port'] : $host;
	}

	/**
	 * Name of a transaction's lock, unique per site on a shared database
	 * server. MySQL allows 64 characters.
	 *
	 * @param int $transaction_id Transaction ID.
	 * @return string
	 */
	private static function lock_name( $transaction_id ) {
		global $wpdb;

		return 'fair_payment_attempt_' . substr( hash( 'sha256', ( defined( 'DB_NAME' ) ? DB_NAME : '' ) . '|' . $wpdb->prefix . '|' . $transaction_id ), 0, 40 );
	}

	/**
	 * Take a transaction's lock.
	 *
	 * @param int $transaction_id Transaction ID.
	 * @return bool
	 */
	private static function lock( $transaction_id ) {
		global $wpdb;

		return 1 === (int) $wpdb->get_var( $wpdb->prepare( 'SELECT GET_LOCK(%s, %d)', self::lock_name( $transaction_id ), self::LOCK_TIMEOUT ) );
	}

	/**
	 * Release a transaction's lock.
	 *
	 * @param int $transaction_id Transaction ID.
	 * @return void
	 */
	private static function unlock( $transaction_id ) {
		global $wpdb;

		$wpdb->get_var( $wpdb->prepare( 'SELECT RELEASE_LOCK(%s)', self::lock_name( $transaction_id ) ) );
	}

	/**
	 * Result of a search that settled nothing.
	 *
	 * @param string $reason Why, for the payment log.
	 * @return array As for find().
	 */
	private static function not_found( $reason ) {
		return array(
			'payment' => null,
			'reason'  => $reason,
		);
	}

	/**
	 * Result of start().
	 *
	 * @param string     $outcome Outcome.
	 * @param array|null $payment Payment.
	 * @param string     $reason  Why the outcome is uncertain, for the payment log.
	 * @param mixed      $error   The caller's error.
	 * @return array As for start().
	 */
	private static function outcome( $outcome, $payment = null, $reason = '', $error = null ) {
		return array(
			'outcome' => $outcome,
			'payment' => $payment,
			'reason'  => $reason,
			'error'   => $error,
		);
	}
}
