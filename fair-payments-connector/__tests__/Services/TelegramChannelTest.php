<?php
/**
 * TelegramChannel tests
 *
 * @package FairPaymentsConnector
 */

namespace FairPaymentsConnector\Tests\Services;

use FairPaymentsConnector\Services\TelegramChannel;
use FairPaymentsConnector\Services\TelegramService;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

/**
 * Daily report messages are only repeated when Telegram certainly refused them.
 */
class TelegramChannelTest extends TestCase {

	/**
	 * Configure a bot token.
	 */
	protected function setUp(): void {
		$GLOBALS['_fair_test_options']['fair_payment_telegram_bot_token'] = '123:abc';
	}

	/**
	 * Clear seeded globals.
	 */
	protected function tearDown(): void {
		unset( $GLOBALS['_fair_test_options']['fair_payment_telegram_bot_token'], $GLOBALS['_fair_test_remote_post'], $GLOBALS['_fair_test_remote_requests'] );
	}

	/**
	 * Provider responses and their outcomes.
	 *
	 * @return array<string, array{mixed, string}>
	 */
	public static function responses(): array {
		$http  = static function ( int $code, string $body ) {
			return array(
				'response' => array( 'code' => $code ),
				'body'     => $body,
			);
		};
		$error = static function ( string $message ) {
			return new \WP_Error( 'http_request_failed', $message );
		};

		return array(
			'accepted'           => array( $http( 200, '{"ok":true,"result":{}}' ), 'accepted' ),
			'refused'            => array( $http( 400, '{"ok":false,"description":"message is too long"}' ), 'failed' ),
			'rate limited'       => array( $http( 429, '{"ok":false}' ), 'failed' ),
			'server error'       => array( $http( 502, '<html>' ), 'uncertain' ),
			'unreadable answer'  => array( $http( 200, 'oops' ), 'uncertain' ),
			'unknown host'       => array( $error( 'cURL error 6: Could not resolve host: api.telegram.org' ), 'failed' ),
			'connection refused' => array( $error( 'cURL error 7: Failed to connect' ), 'failed' ),
			'connection timeout' => array( $error( 'cURL error 28: Connection timed out after 10001 milliseconds' ), 'failed' ),
			'answer timeout'     => array( $error( 'cURL error 28: Operation timed out after 10001 milliseconds with 0 bytes received' ), 'uncertain' ),
			'connection reset'   => array( $error( 'cURL error 56: Recv failure: Connection reset by peer' ), 'uncertain' ),
			'requests blocked'   => array( new \WP_Error( 'http_request_not_executed', 'User has blocked requests through HTTP.' ), 'failed' ),
		);
	}

	/**
	 * Each response maps to the outcome it proves.
	 *
	 * @param mixed  $response Response of wp_remote_post().
	 * @param string $outcome  Expected outcome.
	 */
	#[DataProvider( 'responses' )]
	public function test_outcome( $response, string $outcome ) {
		$GLOBALS['_fair_test_remote_post'] = $response;

		$this->assertSame( $outcome, ( new TelegramChannel( new TelegramService() ) )->deliver_report( '42', 'Text' ) );
	}

	/**
	 * Nothing is sent without a token, so a retry is safe.
	 */
	public function test_missing_token_is_a_confirmed_failure() {
		unset( $GLOBALS['_fair_test_options']['fair_payment_telegram_bot_token'] );

		$this->assertSame( 'failed', ( new TelegramChannel( new TelegramService() ) )->deliver_report( '42', 'Text' ) );
		$this->assertArrayNotHasKey( '_fair_test_remote_requests', $GLOBALS );
	}
}
