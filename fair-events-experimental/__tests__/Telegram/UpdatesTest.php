<?php
/**
 * Tests for reading Telegram updates (#2608).
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\Tests\Telegram;

use FairEventsExperimental\Telegram\Updates;
use PHPUnit\Framework\TestCase;

/**
 * Tests Updates.
 */
class UpdatesTest extends TestCase {

	/**
	 * A start message.
	 *
	 * @param array $overrides Message fields.
	 * @return array
	 */
	private static function update( array $overrides = array() ) {
		return array(
			'message' => array_merge(
				array(
					'chat' => array(
						'id'   => 55,
						'type' => 'private',
					),
					'from' => array(
						'id'         => 55,
						'is_bot'     => false,
						'first_name' => "Ana\n",
						'last_name'  => "\u{202E}Demo",
						'username'   => 'ana',
					),
					'text' => '/start ' . str_repeat( 'a', 43 ),
				),
				$overrides
			),
		);
	}

	/**
	 * The sender's own private chat is accepted, with a plain name.
	 */
	public function test_private_start() {
		$this->assertSame(
			array(
				'challenge' => str_repeat( 'a', 43 ),
				'chat'      => array(
					'id'       => '55',
					'name'     => 'Ana Demo',
					'username' => 'ana',
				),
			),
			Updates::pairing( self::update() )
		);
	}

	/**
	 * Everything else is ignored.
	 */
	public function test_ignores_other_updates() {
		$others = array(
			null,
			array(),
			array( 'message' => 'text' ),
			self::update(
				array(
					'chat' => array(
						'id'   => -55,
						'type' => 'group',
					),
				)
			),
			self::update(
				array(
					'chat' => array(
						'id'   => 56,
						'type' => 'private',
					),
				)
			),
			self::update(
				array(
					'from' => array(
						'id'     => 55,
						'is_bot' => true,
					),
				)
			),
			self::update( array( 'text' => '/start' ) ),
			self::update( array( 'text' => '/start short' ) ),
			self::update( array( 'text' => array( '/start' ) ) ),
		);
		foreach ( $others as $update ) {
			$this->assertNull( Updates::pairing( $update ) );
		}
	}
}
