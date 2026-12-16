<?php
/**
 * Encryption at rest and availability of the stored Mollie credentials
 *
 * @package FairPaymentsConnector
 */

namespace FairPaymentsConnector\Payment;

use FairEventsShared\Payments\MollieGrant;

defined( 'WPINC' ) || die;

/**
 * The Mollie OAuth access and refresh tokens are stored encrypted through
 * the shared ProtectedOptions mechanism. This class registers that
 * protection, converts tokens stored before it existed, and reports whether
 * the stored tokens can be used. The logic lives in the shared MollieGrant,
 * which Fair Events uses on sites without the Connector (#2741).
 *
 * A stored token that cannot be decrypted never clears the connection: the
 * value stays in storage, and the connection is reported unavailable until
 * encryption support returns, or until the admin reconnects when the value
 * is unrecoverable.
 */
class MollieCredentials {

	/**
	 * Protected option names.
	 */
	const OPTIONS = MollieGrant::TOKEN_OPTIONS;

	/**
	 * Set once every stored token is encrypted (or there was none to convert).
	 */
	const CONVERSION_OPTION = MollieGrant::CONVERSION_OPTION;

	/**
	 * The tokens can be used: encrypted, plaintext, or not stored at all.
	 */
	const AVAILABLE = MollieGrant::AVAILABLE;

	/**
	 * The tokens are encrypted, but encryption support is unavailable.
	 */
	const ENCRYPTION_UNAVAILABLE = MollieGrant::ENCRYPTION_UNAVAILABLE;

	/**
	 * A token is encrypted and cannot be recovered; reconnecting replaces it.
	 */
	const UNRECOVERABLE = MollieGrant::UNRECOVERABLE;

	/**
	 * Protect the token options. Runs on every request, before any token is
	 * read or written — a visitor's checkout can refresh and rewrite them.
	 *
	 * @return void
	 */
	public static function protect() {
		MollieGrant::protect();
	}

	/**
	 * Encrypt tokens stored as plaintext, once. While encryption support is
	 * unavailable, or a conversion fails, the plaintext stays usable and the
	 * conversion is tried again on a later request.
	 *
	 * @return void
	 */
	public static function maybe_convert() {
		MollieGrant::maybe_convert();
	}

	/**
	 * Whether the stored tokens can be used.
	 *
	 * @return string One of AVAILABLE, ENCRYPTION_UNAVAILABLE, UNRECOVERABLE.
	 */
	public static function status() {
		return MollieGrant::credential_status();
	}

	/**
	 * Whether the stored tokens can be used.
	 *
	 * @return bool
	 */
	public static function is_available() {
		return self::AVAILABLE === self::status();
	}

	/**
	 * Whether every stored token is encrypted.
	 *
	 * @return bool False when a token is stored as plaintext, or none is stored.
	 */
	public static function is_encrypted() {
		return MollieGrant::is_encrypted();
	}

	/**
	 * Whether new tokens written now would be stored. False while encryption
	 * support is unavailable and the stored tokens are encrypted: they are
	 * never replaced by plaintext.
	 *
	 * @return bool
	 */
	public static function can_store() {
		return MollieGrant::can_store();
	}

	/**
	 * Whether the last token write in this request kept the previous value
	 * instead of storing the new one.
	 *
	 * @return bool
	 */
	public static function last_write_failed() {
		return MollieGrant::last_write_failed();
	}

	/**
	 * Administrator-facing explanation of an unavailable status.
	 *
	 * @param string $status Status from status().
	 * @return string Empty for AVAILABLE.
	 */
	public static function admin_message( $status ) {
		if ( self::ENCRYPTION_UNAVAILABLE === $status ) {
			return __( 'Payments are paused: the Mollie connection is stored encrypted, but this server no longer provides the Sodium encryption support needed to read it. Ask your host to restore PHP Sodium support; the connection then resumes without reconnecting.', 'fair-payments-connector' );
		}

		if ( self::UNRECOVERABLE === $status ) {
			return __( 'Payments are paused: the stored Mollie connection can no longer be read. This happens when the site’s security keys change or the database is moved to another site. Reconnect to Mollie to resume payments.', 'fair-payments-connector' );
		}

		return '';
	}
}
