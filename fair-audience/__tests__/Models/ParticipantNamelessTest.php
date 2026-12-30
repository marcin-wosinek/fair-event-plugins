<?php
/**
 * Tests for profiles without a name (#2951).
 *
 * @package FairAudience
 */

namespace FairAudience\Tests\Models;

use FairAudience\Models\Participant;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

/**
 * A profile needs a name or an email address to be saved.
 */
class ParticipantNamelessTest extends TestCase {

	/**
	 * The database double other tests share.
	 *
	 * @var mixed
	 */
	private $wpdb;

	/**
	 * Record writes instead of making them.
	 */
	protected function setUp(): void {
		$this->wpdb = $GLOBALS['wpdb'] ?? null;
		// phpcs:ignore WordPress.WP.GlobalVariablesOverride.Prohibited -- database double.
		$GLOBALS['wpdb'] = new class() {
			/**
			 * Table prefix.
			 *
			 * @var string
			 */
			public $prefix = 'wp_';

			/**
			 * ID of the last insert.
			 *
			 * @var int
			 */
			public $insert_id = 12;

			/**
			 * Number of writes.
			 *
			 * @var int
			 */
			public $writes = 0;

			/**
			 * Return the query as it is.
			 *
			 * @param string $query Query.
			 * @return string
			 */
			public function prepare( $query ) {
				return $query;
			}

			/**
			 * Count a write.
			 *
			 * @return int
			 */
			public function query() {
				return ++$this->writes;
			}
		};
	}

	/**
	 * Restore the shared double.
	 */
	protected function tearDown(): void {
		// phpcs:ignore WordPress.WP.GlobalVariablesOverride.Prohibited -- database double.
		$GLOBALS['wpdb'] = $this->wpdb;
	}

	/**
	 * Names and emails, and whether they make a profile.
	 *
	 * @return array<string, array{0: string, 1: string, 2: bool}>
	 */
	public static function profiles(): array {
		return array(
			'name and email' => array( 'Ana', 'ana@example.test', true ),
			'name only'      => array( 'Ana', '', true ),
			'email only'     => array( '', 'ana@example.test', true ),
			'neither'        => array( '', '', false ),
		);
	}

	/**
	 * Only a profile with neither is refused, before anything is written.
	 *
	 * @param string $name  Name.
	 * @param string $email Email address.
	 * @param bool   $saved Whether it is saved.
	 */
	#[DataProvider( 'profiles' )]
	public function test_a_profile_needs_a_name_or_an_email( string $name, string $email, bool $saved ) {
		$participant = new Participant(
			array(
				'name'  => $name,
				'email' => $email,
			)
		);

		$this->assertSame( $saved, $participant->save() );
		$this->assertSame( $saved ? 1 : 0, $GLOBALS['wpdb']->writes );
	}
}
