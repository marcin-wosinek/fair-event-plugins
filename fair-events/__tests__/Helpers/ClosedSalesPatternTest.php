<?php
/**
 * ClosedSalesPattern::is_eligible() unit tests
 *
 * Pure-logic tests only — render() needs a live WordPress (get_post(),
 * render_block()) and is covered by the closed-sales pattern E2E spec.
 *
 * @package FairEvents
 */

namespace FairEvents\Tests\Helpers;

use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;
use FairEvents\Helpers\ClosedSalesPattern;

/**
 * Tests for ClosedSalesPattern::is_eligible()
 */
class ClosedSalesPatternTest extends TestCase {

	/**
	 * A published, unprotected, synced pattern post.
	 *
	 * @param array $overrides Properties to change.
	 * @return object
	 */
	private function pattern( array $overrides = array() ) {
		return (object) array_merge(
			array(
				'post_type'     => 'wp_block',
				'post_status'   => 'publish',
				'post_password' => '',
				'post_content'  => '<!-- wp:paragraph --><p>Waitlist</p><!-- /wp:paragraph -->',
			),
			$overrides
		);
	}

	/**
	 * A published synced pattern qualifies, whether its sync meta is empty
	 * or explicitly "fully".
	 */
	public function test_published_synced_pattern_is_eligible() {
		$this->assertTrue( ClosedSalesPattern::is_eligible( $this->pattern(), '' ) );
		$this->assertTrue( ClosedSalesPattern::is_eligible( $this->pattern(), 'fully' ) );
	}

	/**
	 * Each disqualifying property falls back to the standard notice.
	 *
	 * @param array  $overrides   Post properties.
	 * @param string $sync_status Sync meta value.
	 */
	#[DataProvider( 'ineligible_provider' )]
	public function test_ineligible_patterns( array $overrides, $sync_status ) {
		$this->assertFalse( ClosedSalesPattern::is_eligible( $this->pattern( $overrides ), $sync_status ) );
	}

	/**
	 * Disqualifying cases.
	 *
	 * @return array
	 */
	public static function ineligible_provider() {
		return array(
			'unsynced'           => array( array(), 'unsynced' ),
			'draft'              => array( array( 'post_status' => 'draft' ), '' ),
			'trashed'            => array( array( 'post_status' => 'trash' ), '' ),
			'password-protected' => array( array( 'post_password' => 'secret' ), '' ),
			'wrong post type'    => array( array( 'post_type' => 'page' ), '' ),
			'empty content'      => array( array( 'post_content' => "  \n" ), '' ),
		);
	}

	/**
	 * A missing post (get_post() returned null) is not eligible.
	 */
	public function test_missing_post_is_not_eligible() {
		$this->assertFalse( ClosedSalesPattern::is_eligible( null, '' ) );
	}
}
