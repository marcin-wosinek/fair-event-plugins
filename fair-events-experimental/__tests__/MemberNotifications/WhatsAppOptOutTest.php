<?php
/**
 * Tests for recognising WhatsApp opt-outs (#2608).
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\Tests\MemberNotifications;

use FairEventsExperimental\MemberNotifications\WhatsAppOptOut;
use PHPUnit\Framework\TestCase;

/**
 * Tests WhatsAppOptOut.
 */
class WhatsAppOptOutTest extends TestCase {

	/**
	 * Only a message that is nothing but the word counts.
	 */
	public function test_is_opt_out() {
		foreach ( array( 'STOP', ' stop. ', '¡Baja!', 'Stopp', 'REZYGNUJĘ' ) as $text ) {
			$this->assertTrue( WhatsAppOptOut::is_opt_out( $text ), $text );
		}
		foreach ( array( 'Do not stop', 'stop the music', '', null, array( 'stop' ) ) as $text ) {
			$this->assertFalse( WhatsAppOptOut::is_opt_out( $text ) );
		}
	}
}
