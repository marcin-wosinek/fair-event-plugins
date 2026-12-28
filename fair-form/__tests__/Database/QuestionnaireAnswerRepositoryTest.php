<?php
/**
 * Tests for replacing a submission's answers.
 *
 * @package FairForm
 */

namespace FairForm\Tests\Database;

use FairForm\Database\QuestionnaireAnswerRepository;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

/**
 * The result of every statement decides whether the new answers are kept.
 */
class QuestionnaireAnswerRepositoryTest extends TestCase {

	/**
	 * The $wpdb global before the test.
	 *
	 * @var mixed
	 */
	private $previous_wpdb;

	/**
	 * Remember the $wpdb global.
	 */
	protected function setUp(): void {
		$this->previous_wpdb = $GLOBALS['wpdb'] ?? null;
	}

	/**
	 * Restore the $wpdb global.
	 */
	protected function tearDown(): void {
		$GLOBALS['wpdb'] = $this->previous_wpdb; // phpcs:ignore WordPress.WP.GlobalVariablesOverride.Prohibited -- test double.
	}

	/**
	 * Install a $wpdb double that records statements and fails one of them.
	 *
	 * @param string $failing Statement to fail, or ''.
	 * @return object
	 */
	private function wpdb_failing_on( $failing ) {
		$GLOBALS['wpdb'] = new class( $failing ) { // phpcs:ignore WordPress.WP.GlobalVariablesOverride.Prohibited -- test double.
			/**
			 * Table prefix.
			 *
			 * @var string
			 */
			public $prefix = 'wp_';

			/**
			 * Last insert ID.
			 *
			 * @var int
			 */
			public $insert_id = 1;

			/**
			 * Statements run, in order.
			 *
			 * @var string[]
			 */
			public $statements = array();

			/**
			 * Statement to fail.
			 *
			 * @var string
			 */
			private $failing;

			/**
			 * Constructor.
			 *
			 * @param string $failing Statement to fail.
			 */
			public function __construct( $failing ) {
				$this->failing = $failing;
			}

			/**
			 * Record a statement.
			 *
			 * @param string $statement Statement.
			 * @return bool|int Result as wpdb reports it.
			 */
			public function query( $statement ) {
				$this->statements[] = $statement;
				return $statement === $this->failing ? false : 1;
			}

			/**
			 * Record a deletion.
			 *
			 * @return bool|int
			 */
			public function delete() {
				return $this->query( 'DELETE' );
			}

			/**
			 * Record an insertion.
			 *
			 * @param string $table Table.
			 * @param array  $data  Row.
			 * @return bool|int
			 */
			public function insert( $table, $data ) {
				return $this->query( 'INSERT ' . $data['answer_value'] );
			}
		};

		return $GLOBALS['wpdb'];
	}

	/**
	 * Two valid answers.
	 *
	 * @return array[]
	 */
	private function answers() {
		return array(
			array(
				'question_text' => 'First',
				'answer_value'  => 'one',
			),
			array(
				'question_text' => 'Second',
				'answer_value'  => 'two',
			),
		);
	}

	/**
	 * A standalone replacement runs in its own transaction.
	 */
	public function test_save_answers_commits_the_whole_set() {
		$wpdb = $this->wpdb_failing_on( '' );

		$this->assertTrue( ( new QuestionnaireAnswerRepository() )->save_answers( 5, $this->answers() ) );
		$this->assertSame( array( 'START TRANSACTION', 'DELETE', 'INSERT one', 'INSERT two', 'COMMIT' ), $wpdb->statements );
	}

	/**
	 * Statements that can fail, and what runs then.
	 *
	 * @return array[]
	 */
	public static function failures() {
		return array(
			'start'        => array( 'START TRANSACTION', array( 'START TRANSACTION' ) ),
			'deletion'     => array( 'DELETE', array( 'START TRANSACTION', 'DELETE', 'ROLLBACK' ) ),
			'later insert' => array( 'INSERT two', array( 'START TRANSACTION', 'DELETE', 'INSERT one', 'INSERT two', 'ROLLBACK' ) ),
			'commit'       => array( 'COMMIT', array( 'START TRANSACTION', 'DELETE', 'INSERT one', 'INSERT two', 'COMMIT', 'ROLLBACK' ) ),
		);
	}

	/**
	 * Any failure is reported and rolled back.
	 *
	 * @param string   $failing    Statement that fails.
	 * @param string[] $statements Statements expected to run.
	 */
	#[DataProvider( 'failures' )]
	public function test_save_answers_rolls_back_on_failure( $failing, $statements ) {
		$wpdb = $this->wpdb_failing_on( $failing );

		$this->assertFalse( ( new QuestionnaireAnswerRepository() )->save_answers( 5, $this->answers() ) );
		$this->assertSame( $statements, $wpdb->statements );
	}

	/**
	 * Inside a caller's transaction, ending it is left to the caller.
	 */
	public function test_replace_answers_leaves_the_transaction_to_the_caller() {
		$wpdb = $this->wpdb_failing_on( 'INSERT two' );

		$this->assertFalse( ( new QuestionnaireAnswerRepository() )->replace_answers( 5, $this->answers() ) );
		$this->assertSame( array( 'DELETE', 'INSERT one', 'INSERT two' ), $wpdb->statements );
	}
}
