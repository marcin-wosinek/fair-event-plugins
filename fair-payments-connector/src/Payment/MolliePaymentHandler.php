<?php
/**
 * Mollie Payment Handler
 *
 * @package FairPaymentsConnector
 */

namespace FairPaymentsConnector\Payment;

use Mollie\Api\MollieApiClient;
use Mollie\Api\Exceptions\MollieException;
use FairPaymentsConnector\AuditLog\AuditLogger;
use FairPaymentsConnector\Database\PaymentLogRepository;
use FairPaymentsConnector\OAuth\GrantedScopes;
use FairEventsShared\Helpers\DisplayText;
use FairEventsShared\Money;

defined( 'WPINC' ) || die;

/**
 * Class for handling Mollie API interactions
 */
class MolliePaymentHandler {
	/**
	 * Mollie API client instance
	 *
	 * @var MollieApiClient
	 */
	private $mollie;

	/**
	 * Constructor
	 *
	 * @param MollieApiClient|null $client Optional pre-authenticated client (for tests).
	 *                                     When omitted, the real client is built and
	 *                                     authenticated exactly as in production.
	 */
	public function __construct( ?MollieApiClient $client = null ) {
		if ( null !== $client ) {
			$this->mollie = $client;
			return;
		}

		$this->mollie = new MollieApiClient();

		$this->set_access_token();
	}

	/**
	 * The authenticated Mollie client, for sibling adapters that read other
	 * resources through the same connection.
	 *
	 * @return MollieApiClient
	 */
	public function client() {
		return $this->mollie;
	}

	/**
	 * Set OAuth access token
	 *
	 * Sets the Mollie API client to use OAuth access token authentication.
	 * Automatically refreshes expired tokens before use.
	 *
	 * @return void
	 * @throws \Exception If no valid access token is available.
	 */
	private function set_access_token() {
		$access_token = $this->get_valid_access_token();

		if ( empty( $access_token ) ) {
			throw new \Exception( esc_html__( 'Mollie is not connected. Please connect your Mollie account in settings.', 'fair-payments-connector' ) );
		}

		$this->mollie->setAccessToken( $access_token );
	}

	/**
	 * Get valid access token
	 *
	 * Returns a valid access token, automatically refreshing if expired.
	 *
	 * @return string|false Valid access token or false if unavailable.
	 * @throws \Exception If the stored tokens cannot be read.
	 */
	private function get_valid_access_token() {
		// Neither authenticate nor refresh with tokens that cannot be read.
		// The connection itself stays in place, so restoring encryption
		// support recovers it without a reconnect.
		$credentials = MollieCredentials::status();
		if ( MollieCredentials::AVAILABLE !== $credentials ) {
			throw new \Exception( esc_html( MollieCredentials::admin_message( $credentials ) ) );
		}

		$token   = get_option( 'fair_payment_mollie_access_token' );
		$expires = get_option( 'fair_payment_mollie_token_expires', 0 );

		// Token valid if not expired (5 min buffer).
		if ( $token && time() < ( $expires - 300 ) ) {
			return $token;
		}

		// Expired - refresh it.
		return $this->refresh_access_token();
	}

	/**
	 * Refresh OAuth access token
	 *
	 * Contacts fair-platform to exchange refresh token for new access token.
	 *
	 * @return string|false New access token or false if refresh failed.
	 */
	private function refresh_access_token() {
		$refresh_token = get_option( 'fair_payment_mollie_refresh_token' );

		if ( empty( $refresh_token ) ) {
			if ( defined( 'WP_DEBUG' ) && WP_DEBUG ) {
				// phpcs:ignore WordPress.PHP.DevelopmentFunctions.error_log_error_log
				error_log( '[Fair Payments Connector] Token refresh failed: No refresh token found in database' );
			}
			$this->mark_connection_lost( __( 'Mollie connection lost: no refresh token was stored.', 'fair-payments-connector' ) );
			return false;
		}

		$response = wp_remote_post(
			'https://fair-event-plugins.com/oauth/refresh',
			array(
				'body'    => array( 'refresh_token' => $refresh_token ),
				'timeout' => 15,
			)
		);

		if ( is_wp_error( $response ) ) {
			if ( defined( 'WP_DEBUG' ) && WP_DEBUG ) {
				// phpcs:ignore WordPress.PHP.DevelopmentFunctions.error_log_error_log
				error_log( '[Fair Payments Connector] Token refresh failed: HTTP error - ' . $response->get_error_message() . ' (code: ' . $response->get_error_code() . ')' );
			}
			return false;
		}

		$response_body = wp_remote_retrieve_body( $response );
		$body          = json_decode( $response_body, true );

		if ( json_last_error() !== JSON_ERROR_NONE ) {
			if ( defined( 'WP_DEBUG' ) && WP_DEBUG ) {
				// phpcs:ignore WordPress.PHP.DevelopmentFunctions.error_log_error_log
				error_log( '[Fair Payments Connector] Token refresh failed: Invalid JSON response - ' . json_last_error_msg() );
			}
			return false;
		}

		if ( empty( $body['success'] ) ) {
			if ( defined( 'WP_DEBUG' ) && WP_DEBUG ) {
				$error_message = isset( $body['message'] ) ? $body['message'] : 'Unknown error';
				// phpcs:ignore WordPress.PHP.DevelopmentFunctions.error_log_error_log
				error_log( '[Fair Payments Connector] Token refresh failed: Server returned success=false - ' . $error_message );
			}
			$this->mark_connection_lost( __( 'Mollie connection lost: the token refresh request was rejected.', 'fair-payments-connector' ) );
			return false;
		}

		// Verify required keys exist in response (nested under data.data).
		if ( ! isset( $body['data']['data']['access_token'] ) || ! isset( $body['data']['data']['expires_in'] ) ) {
			if ( defined( 'WP_DEBUG' ) && WP_DEBUG ) {
				// phpcs:ignore WordPress.PHP.DevelopmentFunctions.error_log_error_log
				error_log( '[Fair Payments Connector] Token refresh failed: Missing required fields in response' );
			}
			$this->mark_connection_lost( __( 'Mollie connection lost: the token refresh response was malformed.', 'fair-payments-connector' ) );
			return false;
		}

		$new_token  = $body['data']['data']['access_token'];
		$expires_in = $body['data']['data']['expires_in'];
		update_option( 'fair_payment_mollie_access_token', $new_token );
		update_option( 'fair_payment_mollie_token_expires', time() + $expires_in );

		// Mollie may rotate the refresh token; the old one stops working then.
		$new_refresh_token = $body['data']['data']['refresh_token'] ?? '';
		if ( is_string( $new_refresh_token ) && '' !== $new_refresh_token ) {
			update_option( 'fair_payment_mollie_refresh_token', $new_refresh_token );
		}

		// Replace the recorded permissions only with ones this response
		// reports. A refresh that says nothing about scopes keeps what the
		// authorization recorded, and never grants anything by itself.
		$refreshed_scopes = GrantedScopes::normalize( $body['data']['data']['scope'] ?? null );
		if ( ! empty( $refreshed_scopes ) ) {
			GrantedScopes::store( $body['data']['data']['scope'] );
		}

		AuditLogger::record_system_action(
			'mollie_token_refreshed',
			__( 'Mollie access token refreshed automatically before expiry.', 'fair-payments-connector' )
		);

		return $new_token;
	}

	/**
	 * Mark the site as disconnected and, if it was actually connected a
	 * moment ago, record the loss to the audit log. Guarding on the prior
	 * state keeps this from writing a fresh entry on every failed API call
	 * while the site is already known to be disconnected.
	 *
	 * @param string $reason Generated reason describing why the connection was lost.
	 * @return void
	 */
	private function mark_connection_lost( $reason ) {
		$was_connected = (bool) get_option( 'fair_payment_mollie_connected', false );
		update_option( 'fair_payment_mollie_connected', false );

		if ( $was_connected ) {
			AuditLogger::record_system_action( 'mollie_connection_lost', $reason );
		}
	}

	/**
	 * Get Mollie profile ID
	 *
	 * Required for OAuth payments. Fetches and caches the current profile ID.
	 *
	 * @return string|false Profile ID or false if unavailable.
	 */
	private function get_profile_id() {
		// Not needed for API key authentication.
		if ( ! get_option( 'fair_payment_mollie_connected', false ) ) {
			return false;
		}

		// Profile ID is stored at connect time. Org-level OAuth tokens can't
		// resolve /profiles/me (it 403s), so there is no live fallback here.
		$profile_id = get_option( 'fair_payment_mollie_profile_id' );

		return ! empty( $profile_id ) ? $profile_id : false;
	}

	/**
	 * Get a snapshot of the connected Mollie profile and its enabled payment methods.
	 *
	 * Used by the settings page to show the profile name and enabled methods for
	 * the currently selected mode. Cached briefly so an admin page load doesn't
	 * always incur a live Mollie round trip.
	 *
	 * @return array Connection overview: profile_name, profile_id, mode, methods.
	 * @throws \Exception If the Mollie profile/methods lookup fails.
	 */
	public function get_connection_overview() {
		$mode      = get_option( 'fair_payment_mode', 'test' );
		$cache_key = 'fair_payment_connection_overview_' . $mode;

		$cached = get_transient( $cache_key );
		if ( false !== $cached ) {
			return $cached;
		}

		$profile_id = get_option( 'fair_payment_mollie_profile_id' );

		if ( empty( $profile_id ) ) {
			throw new \Exception(
				esc_html__( 'Failed to load Mollie connection overview: Mollie profile is not configured.', 'fair-payments-connector' )
			);
		}

		try {
			$profile  = $this->mollie->profiles->get( $profile_id );
			$testmode = ( 'live' !== $mode );
			$methods  = $this->mollie->methods->allEnabled(
				array(
					'profileId' => $profile->id,
					'testmode'  => $testmode,
				)
			);
		} catch ( MollieException $e ) {
			throw new \Exception(
				esc_html(
					sprintf(
						/* translators: %s: error message */
						__( 'Failed to load Mollie connection overview: %s', 'fair-payments-connector' ),
						$e->getMessage()
					)
				)
			);
		} catch ( \Error $e ) {
			// The SDK could not read the response into its typed resources.
			throw new \Exception( esc_html__( 'Failed to load Mollie connection overview: Mollie returned data that could not be read.', 'fair-payments-connector' ) );
		}

		$method_list = array();
		foreach ( $methods as $method ) {
			$method_list[] = array(
				'id'          => $method->id ?? '',
				'description' => $method->description ?? '',
				'image'       => isset( $method->image->size1x ) ? $method->image->size1x : '',
			);
		}

		$overview = array(
			'profile_name' => $profile->name ?? '',
			'profile_id'   => $profile->id ?? '',
			'mode'         => $mode,
			'methods'      => $method_list,
		);

		set_transient( $cache_key, $overview, 5 * MINUTE_IN_SECONDS );

		return $overview;
	}

	/**
	 * Create a payment
	 *
	 * @param array $args Payment arguments.
	 * @return array Payment data including mollie_payment_id and checkout_url.
	 * @throws PaymentGatewayException If the Mollie API call fails.
	 */
	public function create_payment( $args ) {
		$defaults = array(
			'amount'          => '10.00',
			'currency'        => Money::site_currency(),
			'application_fee' => null,
			'description'     => __( 'Payment', 'fair-payments-connector' ),
			'redirect_url'    => home_url(),
			'webhook_url'     => '',
			'metadata'        => array(),
			'disable_methods' => array(),
		);

		$args = wp_parse_args( $args, $defaults );

		$logger         = new PaymentLogRepository();
		$transaction_id = isset( $args['metadata']['transaction_id'] )
			? (int) $args['metadata']['transaction_id']
			: null;

		try {
			$payment_data = array(
				'amount'      => array(
					'currency' => $args['currency'],
					'value'    => Money::format_value( (float) $args['amount'] ),
				),
				// Mollie shows the description as plain text; descriptions
				// built from event titles carry their entities (#2300).
				'description' => DisplayText::decode( $args['description'] ),
				'redirectUrl' => $args['redirect_url'],
				'metadata'    => $args['metadata'],
			);

			// Mollie rejects a webhook URL it cannot reach, and the webhook is
			// optional. An explicit null (set through the
			// fair_payment_before_initiate_payment filter, e.g. by a local
			// development helper) leaves it out; any other value is sent.
			if ( null !== $args['webhook_url'] ) {
				$payment_data['webhookUrl'] = $args['webhook_url'];
			}

			// Add application fee if provided (for OAuth).
			if ( ! empty( $args['application_fee'] ) && $args['application_fee'] > 0 ) {
				$payment_data['applicationFee'] = array(
					'amount'      => array(
						'currency' => $args['currency'],
						'value'    => Money::format_value( (float) $args['application_fee'] ),
					),
					'description' => __( 'Application fee', 'fair-payments-connector' ),
				);
			}

			// Add profile ID for OAuth authentication.
			$profile_id = $this->get_profile_id();
			if ( $profile_id ) {
				$payment_data['profileId'] = $profile_id;
			}

			// Set test mode based on settings (required for OAuth).
			// The SDK takes testmode as the query/third arg, not in the payload.
			$mode     = get_option( 'fair_payment_mode', 'test' );
			$testmode = ( 'live' !== $mode );

			// Build a method allowlist when callers want to suppress specific methods.
			// Mollie has no "exclude" parameter; the supported way is to pass `method`
			// as an allowlist. We fetch the currently active set so the allowlist.
			// stays in sync with the merchant's Mollie configuration.
			if ( ! empty( $args['disable_methods'] ) && is_array( $args['disable_methods'] ) ) {
				$allowed = $this->build_method_allowlist(
					$payment_data['amount'],
					$args['disable_methods'],
					$profile_id,
					$testmode
				);
				if ( ! empty( $allowed ) ) {
					$payment_data['method'] = array_values( $allowed );
				}
			}

			$logger->log(
				'mollie_call_started',
				array(
					'level'          => 'info',
					'transaction_id' => $transaction_id,
					'message'        => sprintf(
						'Calling Mollie API to create payment (%s, testmode=%s)',
						Money::format_display( (float) $args['amount'], $args['currency'] ),
						$testmode ? 'true' : 'false'
					),
					'context'        => array(
						'amount'      => (float) $args['amount'],
						'currency'    => $args['currency'],
						'testmode'    => $testmode,
						'has_profile' => (bool) $profile_id,
					),
				)
			);

			$payment = self::normalize_payment( $this->mollie->payments->create( $payment_data, array(), $testmode ) );

			$logger->log(
				'mollie_call_succeeded',
				array(
					'level'          => 'info',
					'transaction_id' => $transaction_id,
					'message'        => sprintf( 'Mollie returned payment %s (status %s)', $payment->id, $payment->status ),
					'context'        => array(
						'mollie_payment_id' => $payment->id,
						'status'            => $payment->status,
					),
				)
			);

			return array(
				'mollie_payment_id' => $payment->id,
				'checkout_url'      => $payment->getCheckoutUrl(),
				'status'            => $payment->status,
				// The mode Mollie made the payment in (#2705); normalize_payment()
				// guarantees 'live' or 'test'.
				'mode'              => $payment->mode,
			);
		} catch ( MollieException | \UnexpectedValueException | \Error $e ) {
			// At this point Mollie may or may not have created the payment — we never
			// got a confirmed response. Log the amount, currency and transaction so an
			// admin can search the Mollie dashboard for an orphan payment. The exception
			// text stays out of the log; its class is the diagnostic category.
			$logger->log(
				'mollie_call_failed',
				array(
					'level'          => 'error',
					'transaction_id' => $transaction_id,
					'message'        => 'Mollie API call failed',
					'context'        => array(
						'exception_class' => get_class( $e ),
						'amount'          => (float) $args['amount'],
						'currency'        => $args['currency'],
					),
				)
			);
			$error = $e instanceof MollieException ? PaymentGatewayError::from_exception( $e ) : PaymentGatewayError::generic();
			// phpcs:ignore WordPress.Security.EscapeOutput.ExceptionNotEscaped -- constructor takes a PaymentGatewayError value object, not a message string; nothing here is unescaped output.
			throw new PaymentGatewayException( $error );
		}
	}

	/**
	 * Build a Mollie `method` allowlist that excludes the given method IDs.
	 *
	 * Queries Mollie for the currently active methods (scoped to the payment's
	 * amount/currency, profile, and test mode) and returns their IDs minus the
	 * disabled ones. Returns an empty array if the API call fails or filtering
	 * would yield no methods — callers should treat that as "let Mollie decide".
	 *
	 * @param array       $amount          Mollie amount array with 'currency' and 'value'.
	 * @param array       $disable_methods Method IDs to exclude (e.g. ['banktransfer']).
	 * @param string|null $profile_id      Mollie profile ID (required under OAuth).
	 * @param bool        $testmode        Whether the payment is created in test mode.
	 * @return string[] Allowed method IDs, or empty array if no allowlist should be applied.
	 */
	private function build_method_allowlist( $amount, $disable_methods, $profile_id, $testmode ) {
		try {
			$parameters = array( 'amount' => $amount );
			if ( $profile_id ) {
				$parameters['profileId'] = $profile_id;
				// Pass a real bool, not a string: Utility::extractBool() only trusts
				// is_bool() checks, so a 'false' string is truthy and always coerces
				// to testmode=true downstream.
				$parameters['testmode'] = $testmode;
			}

			$methods = $this->mollie->methods->allEnabled( $parameters );
		} catch ( MollieException | \Error $e ) {
			if ( defined( 'WP_DEBUG' ) && WP_DEBUG ) {
				// phpcs:ignore WordPress.PHP.DevelopmentFunctions.error_log_error_log
				error_log( '[Fair Payments Connector] Failed to list Mollie methods for filter: ' . $e->getMessage() );
			}
			return array();
		}

		$disable = array_map( 'strval', $disable_methods );
		$allowed = array();
		foreach ( $methods as $method ) {
			if ( empty( $method->id ) || in_array( $method->id, $disable, true ) ) {
				continue;
			}
			$allowed[] = $method->id;
		}

		// If filtering left us with nothing, fall back to letting Mollie show.
		// all enabled methods rather than passing an empty allowlist.
		if ( count( $allowed ) === count( $methods ) || empty( $allowed ) ) {
			return array();
		}

		return $allowed;
	}

	/**
	 * Get payment status from Mollie
	 *
	 * The payment's status and method are plain strings (see normalize_payment()).
	 *
	 * @param string $mollie_payment_id Mollie payment ID.
	 * @param array  $options Options for retrieving payment (e.g., testmode).
	 * @return object Payment object from Mollie.
	 * @throws \Exception If the underlying Mollie call fails or returns an unreadable payment.
	 */
	public function get_payment( $mollie_payment_id, $options = array() ) {
		try {
			$testmode = ! empty( $options['testmode'] );
			unset( $options['testmode'] );
			return self::normalize_payment( $this->mollie->payments->get( $mollie_payment_id, $options, $testmode ) );
		} catch ( MollieException $e ) {
			throw new \Exception(
				esc_html(
					sprintf(
						/* translators: %s: error message */
						__( 'Failed to retrieve payment: %s', 'fair-payments-connector' ),
						$e->getMessage()
					)
				)
			);
		} catch ( \UnexpectedValueException | \Error $e ) {
			throw new \Exception( esc_html__( 'Failed to retrieve payment: Mollie returned a payment that could not be read.', 'fair-payments-connector' ) );
		}
	}

	/**
	 * Check that a Mollie payment has the fields the plugin relies on, and
	 * bring its status and method to Mollie's plain string values.
	 *
	 * Callers compare and store these strings, and pass the payment on to
	 * the `fair_payment_*` hooks, whose listeners expect them as strings.
	 * The SDK's own helpers accept either form.
	 *
	 * @param object $payment Mollie payment resource.
	 * @return object The same payment.
	 * @throws \UnexpectedValueException When a required field is missing or unreadable.
	 */
	private static function normalize_payment( $payment ) {
		$id     = $payment->id ?? null;
		$status = MollieValue::text( $payment->status ?? null );
		$mode   = $payment->mode ?? null;

		if ( ! is_string( $id ) || '' === $id || null === $status || ! in_array( $mode, array( 'live', 'test' ), true ) || ! isset( $payment->amount->value, $payment->amount->currency ) ) {
			throw new \UnexpectedValueException( 'Mollie returned an incomplete payment.' );
		}

		$payment->status = $status;
		$payment->method = MollieValue::text( $payment->method ?? null );

		return $payment;
	}

	/**
	 * List a bounded page of payments, newest first.
	 *
	 * @param string|null $from Cursor payment identifier.
	 * @param int         $limit Page size.
	 * @param bool        $testmode Whether to query test payments.
	 * @return \Mollie\Api\Resources\PaymentCollection Payments normalized like get_payment().
	 * @throws \Exception If Mollie cannot return the page, or any payment on it is unreadable.
	 */
	public function list_payments( $from, $limit, $testmode ) {
		try {
			$page = $this->mollie->payments->page(
				$from ? $from : null,
				$limit,
				array(
					'testmode' => (bool) $testmode,
					'sort'     => 'desc',
				)
			);
			foreach ( $page as $payment ) {
				self::normalize_payment( $payment );
			}
			return $page;
		} catch ( MollieException | \UnexpectedValueException | \Error $e ) {
			throw new \Exception( esc_html__( 'Mollie payments could not be loaded. Please try again.', 'fair-payments-connector' ) );
		}
	}

	/**
	 * Convert a Mollie payment into fields supported by the local transaction table.
	 *
	 * @param object $payment Mollie payment resource.
	 * @param bool   $include_fee Whether to attempt a balance-transaction fee lookup.
	 * @return array
	 */
	public function map_payment_for_import( $payment, $include_fee = true ) {
		// phpcs:ignore WordPress.NamingConventions.ValidVariableName.UsedPropertyNotSnakeCase -- Mollie API field.
		$application_fee = isset( $payment->applicationFee->amount->value )
			// phpcs:ignore WordPress.NamingConventions.ValidVariableName.UsedPropertyNotSnakeCase -- Mollie API field.
			? (float) $payment->applicationFee->amount->value
			: null;
		$mollie_fee = $include_fee ? $this->find_processing_fee( $payment->id, 'test' === $payment->mode, $application_fee ) : null;

		return array(
			'mollie_payment_id' => (string) $payment->id,
			'amount'            => (float) $payment->amount->value,
			'currency'          => (string) $payment->amount->currency,
			'status'            => (string) MollieValue::text( $payment->status ),
			'description'       => (string) ( $payment->description ?? '' ),
			'testmode'          => 'test' === $payment->mode,
			'provider_mode'     => (string) $payment->mode,
			// phpcs:ignore WordPress.NamingConventions.ValidVariableName.UsedPropertyNotSnakeCase -- Mollie API field.
			'created_at'        => gmdate( 'Y-m-d H:i:s', strtotime( $payment->createdAt ) ),
			'application_fee'   => $application_fee,
			'mollie_fee'        => $mollie_fee,
		);
	}

	/**
	 * Best-effort processing-fee lookup.
	 *
	 * @param string     $payment_id Mollie payment identifier.
	 * @param bool       $testmode Whether to query test data.
	 * @param float|null $application_fee Application fee already included in deductions.
	 * @return float|null
	 */
	private function find_processing_fee( $payment_id, $testmode, $application_fee ) {
		try {
			$scanned = 0;
			foreach ( $this->iterate_primary_balance_transactions( $testmode ) as $transaction ) {
				++$scanned;
				if ( isset( $transaction->context->paymentId ) && $payment_id === $transaction->context->paymentId && isset( $transaction->deductions->value ) ) {
					return max( 0, round( abs( (float) $transaction->deductions->value ) - (float) $application_fee, 2 ) );
				}
				if ( $scanned >= 200 ) {
					break;
				}
			}
		} catch ( \Exception | \Error $e ) {
			return null;
		}

		return null;
	}

	/**
	 * Iterate balance transactions on the primary balance (newest first).
	 *
	 * Used to look up the real Mollie processing fee charged on a payment, which is
	 * exposed via BalanceTransaction.deductions rather than on the Payment object.
	 *
	 * Pages are fetched while iterating, so a failure can also surface then, as
	 * a MollieException.
	 *
	 * @param bool $testmode Whether to query the test balance.
	 * @return \Mollie\Api\Resources\LazyCollection
	 * @throws \Exception If the balance transactions endpoint is unreachable.
	 */
	public function iterate_primary_balance_transactions( $testmode = false ) {
		try {
			// A real bool: the SDK rejects a 'true' string in the query.
			return $this->mollie->balanceTransactions->iteratorForPrimary( array(), false, (bool) $testmode );
		} catch ( MollieException $e ) {
			throw new \Exception(
				esc_html(
					sprintf(
						/* translators: %s: error message */
						__( 'Failed to list balance transactions: %s', 'fair-payments-connector' ),
						$e->getMessage()
					)
				)
			);
		}
	}

	/**
	 * Check if API is configured
	 *
	 * @return bool True if the site has an OAuth Mollie connection whose
	 *              stored tokens can be used.
	 */
	public static function is_configured() {
		return (bool) get_option( 'fair_payment_mollie_connected', false ) && MollieCredentials::is_available();
	}
}
