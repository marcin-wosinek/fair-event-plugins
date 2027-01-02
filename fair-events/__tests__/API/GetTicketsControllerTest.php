<?php
/**
 * Get tickets controller tests.
 *
 * @package FairEvents
 */

namespace FairEvents\Tests\API;

use FairEvents\API\GetTicketsController;
use PHPUnit\Framework\TestCase;
use ReflectionMethod;

/**
 * Coverage for what the signups list reports.
 */
class GetTicketsControllerTest extends TestCase {
	/**
	 * Without Fair Audience there is no participant to ask, linked or not, so
	 * the List reports no current consent rather than a refusal.
	 */
	public function test_reports_no_newsletter_consent_without_fair_audience() {
		$this->assertFalse( class_exists( \FairAudience\Database\ParticipantRepository::class ) );

		$method     = new ReflectionMethod( GetTicketsController::class, 'resolve_newsletter_consent' );
		$cache      = array();
		$controller = new GetTicketsController();

		$this->assertNull( $method->invokeArgs( $controller, array( 12, &$cache ) ) );
		$this->assertNull( $method->invokeArgs( $controller, array( null, &$cache ) ) );
		$this->assertSame( array(), $cache );
	}
}
