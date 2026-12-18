<?php
/**
 * Webhook rate limiter tests.
 *
 * @package FairEvents
 */

namespace FairEvents\Tests\Payments;

use FairEvents\Payments\WebhookRateLimiter;
use PHPUnit\Framework\TestCase;

/**
 * Covers the limit on payment notifications this site can't handle (#2739).
 */
class WebhookRateLimiterTest extends TestCase {

	/**
	 * Start without counted requests.
	 *
	 * @return void
	 */
	protected function setUp(): void {
		$GLOBALS['_fair_test_transients'] = array();
	}

	/**
	 * Clean up the request address.
	 *
	 * @return void
	 */
	protected function tearDown(): void {
		unset( $_SERVER['REMOTE_ADDR'], $_SERVER['HTTP_X_FORWARDED_FOR'] );
	}

	/**
	 * Each client has its own budget, whatever it claims in a header.
	 *
	 * @return void
	 */
	public function test_each_client_has_its_own_budget() {
		$_SERVER['REMOTE_ADDR'] = '192.0.2.1';
		for ( $request = 0; $request < WebhookRateLimiter::MAX; $request++ ) {
			$this->assertSame( 0, WebhookRateLimiter::attempt() );
		}

		$_SERVER['HTTP_X_FORWARDED_FOR'] = '192.0.2.2';
		$wait                            = WebhookRateLimiter::attempt();
		$this->assertGreaterThan( 0, $wait );
		$this->assertLessThanOrEqual( WebhookRateLimiter::WINDOW, $wait );

		$_SERVER['REMOTE_ADDR'] = '192.0.2.2';
		$this->assertSame( 0, WebhookRateLimiter::attempt() );
	}
}
