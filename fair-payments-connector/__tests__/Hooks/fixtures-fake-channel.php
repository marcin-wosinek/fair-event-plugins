<?php
/**
 * Channel double for the digest delivery tests
 *
 * @package FairPaymentsConnector
 */

namespace FairPaymentsConnector\Tests\Hooks;

use FairPaymentsConnector\Services\NotificationChannel;

/**
 * Channel that records what it is asked to send and can be told to fail.
 */
class FakeChannel implements NotificationChannel {

	/**
	 * Recorded sends as [ destination, text, catch-up dates ].
	 *
	 * @var array[]
	 */
	public $sent = array();

	/**
	 * Result to report.
	 *
	 * @var bool
	 */
	public $result = true;

	/**
	 * Exception to throw instead of reporting a result.
	 *
	 * @var \Throwable|null
	 */
	public $throw = null;

	/**
	 * Called with each send before it is recorded, for simulating overlap.
	 *
	 * @var callable|null
	 */
	public $on_send = null;

	/**
	 * Record a send.
	 *
	 * @param string $destination Destination.
	 * @param string $text        Message.
	 * @return bool
	 * @throws \Throwable When configured to.
	 */
	public function send( string $destination, string $text ): bool {
		if ( $this->on_send ) {
			call_user_func( $this->on_send, $destination, $text );
		}
		if ( $this->throw ) {
			throw $this->throw;
		}
		$this->sent[] = array( $destination, $text );
		return $this->result;
	}

	/**
	 * Outcomes of the next daily report messages, in order; then ACCEPTED.
	 *
	 * @var string[]
	 */
	public $outcomes = array();

	/**
	 * Message length limit.
	 *
	 * @var int
	 */
	public $limit = 0;

	/**
	 * Record a daily report message.
	 *
	 * @param string $destination Destination.
	 * @param string $text        Message.
	 * @param string $catch_up    Dates a catch-up report covers.
	 * @return string
	 * @throws \Throwable When configured to.
	 */
	public function deliver_report( string $destination, string $text, string $catch_up = '' ): string {
		if ( $this->on_send ) {
			call_user_func( $this->on_send, $destination, $text );
		}
		if ( $this->throw ) {
			throw $this->throw;
		}
		$this->sent[] = array( $destination, $text, $catch_up );
		return array_shift( $this->outcomes ) ?? self::ACCEPTED;
	}

	/**
	 * The configured limit.
	 *
	 * @return int
	 */
	public function max_length(): int {
		return $this->limit;
	}
}
