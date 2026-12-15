<?php
/**
 * Tests for the WhatsApp chat page link.
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\Tests\Frontend;

use FairEventsExperimental\Frontend\WhatsAppChatPage;
use PHPUnit\Framework\TestCase;

/**
 * The link built for each permalink setting.
 */
class WhatsAppChatPageTest extends TestCase {

	/**
	 * Restore the global rewrite object.
	 *
	 * @return void
	 */
	protected function tearDown(): void {
		unset( $GLOBALS['wp_rewrite'] );
	}

	/**
	 * Use a fake rewrite object.
	 *
	 * @param bool   $pretty Whether the site uses pretty permalinks.
	 * @param string $root   Permalink root, e.g. 'index.php/'.
	 * @return void
	 */
	private static function permalinks( $pretty, $root = '' ) {
		// phpcs:ignore WordPress.WP.GlobalVariablesOverride.Prohibited -- test-only fake, removed in tearDown().
		$GLOBALS['wp_rewrite'] = new class( $pretty, $root ) {
			/**
			 * Permalink root.
			 *
			 * @var string
			 */
			public $root;

			/**
			 * Whether pretty permalinks are on.
			 *
			 * @var bool
			 */
			private $pretty;

			/**
			 * Constructor.
			 *
			 * @param bool   $pretty Pretty permalinks.
			 * @param string $root   Permalink root.
			 */
			public function __construct( $pretty, $root ) {
				$this->pretty = $pretty;
				$this->root   = $root;
			}

			/**
			 * Whether pretty permalinks are on.
			 *
			 * @return bool
			 */
			public function using_permalinks() {
				return $this->pretty;
			}
		};
	}

	/**
	 * Pretty permalinks use the page's path.
	 *
	 * @return void
	 */
	public function test_pretty_permalink_url() {
		self::permalinks( true );

		$this->assertSame( 'https://example.test/fair-events-whatsapp-chat/', WhatsAppChatPage::url() );
	}

	/**
	 * PATHINFO permalinks keep their index.php root.
	 *
	 * @return void
	 */
	public function test_index_permalink_url() {
		self::permalinks( true, 'index.php/' );

		$this->assertSame( 'https://example.test/index.php/fair-events-whatsapp-chat/', WhatsAppChatPage::url() );
	}

	/**
	 * Plain permalinks mark the page in the query string.
	 *
	 * @return void
	 */
	public function test_plain_permalink_url() {
		self::permalinks( false );

		$this->assertSame( 'https://example.test/?fair_whatsapp_chat=1', WhatsAppChatPage::url() );
	}
}
