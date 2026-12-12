<?php
/**
 * PaymentMode tests
 *
 * @package FairEvents
 */

namespace FairEvents\Tests\Services;

use FairEvents\Services\PaymentMode;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

/**
 * A payment's mode comes from the mode Mollie reported, or from
 * corroborated evidence of its own; anything else is Unknown (#2705).
 */
class PaymentModeTest extends TestCase {

	/**
	 * Evidence and the mode it gives.
	 *
	 * @return array[]
	 */
	public static function evidence() {
		return array(
			'Mollie reported live'                      => array( 'live', array(), true, PaymentMode::PRODUCTION ),
			'Mollie reported test, site flag says live' => array( 'test', array( false ), false, PaymentMode::TEST ),
			'logged test call, matching flag'           => array( null, array( true ), true, PaymentMode::TEST ),
			'logged live calls, matching flag'          => array( null, array( false, false ), false, PaymentMode::PRODUCTION ),
			'legacy flag alone'                         => array( null, array(), true, PaymentMode::UNKNOWN ),
			'legacy live flag alone'                    => array( null, array(), false, PaymentMode::UNKNOWN ),
			'flag contradicts the logged call'          => array( null, array( true ), false, PaymentMode::UNKNOWN ),
			'logged calls in both modes'                => array( null, array( true, false ), true, PaymentMode::UNKNOWN ),
			'unreadable flag'                           => array( null, array( false ), null, PaymentMode::UNKNOWN ),
			'unrecognized provider value'               => array( 'sandbox', array(), true, PaymentMode::UNKNOWN ),
		);
	}

	/**
	 * Each kind of evidence.
	 *
	 * @param string|null $provider Mode Mollie reported.
	 * @param bool[]      $logged   Logged test modes.
	 * @param bool|null   $stored   Stored flag.
	 * @param string      $expected Mode.
	 */
	#[DataProvider( 'evidence' )]
	public function test_mode_from_evidence( $provider, array $logged, $stored, $expected ) {
		$this->assertSame( $expected, PaymentMode::from_evidence( $provider, $logged, $stored ) );
	}

	/** Paid charges that agree give their mode; conflicting ones Unknown. */
	public function test_combines_charges() {
		$this->assertSame( PaymentMode::TEST, PaymentMode::combine( array( PaymentMode::TEST, PaymentMode::TEST ) ) );
		$this->assertSame( PaymentMode::PRODUCTION, PaymentMode::combine( array( PaymentMode::PRODUCTION ) ) );
		$this->assertSame( PaymentMode::UNKNOWN, PaymentMode::combine( array( PaymentMode::TEST, PaymentMode::PRODUCTION ) ) );
		$this->assertSame( PaymentMode::UNKNOWN, PaymentMode::combine( array() ) );
	}
}
