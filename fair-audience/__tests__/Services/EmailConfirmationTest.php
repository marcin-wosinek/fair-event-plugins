<?php
/**
 * EmailConfirmation tests.
 *
 * @package FairAudience
 */

namespace FairAudience\Tests\Services;

use PHPUnit\Framework\TestCase;
use FairAudience\Models\Participant;
use FairAudience\Services\EmailConfirmation;
use FairAudience\Services\WeeklyFeeds;
use FairAudience\Tests\Services\Fakes\FakeMailingRequests;
use FairAudience\Tests\Services\Fakes\FakeParticipantFeedRepository;
use FairAudience\Tests\Services\Fakes\FakeWeeklyFeedCatalog;

require_once __DIR__ . '/fakes/FakeWeeklyFeedCatalog.php';
require_once __DIR__ . '/fakes/FakeParticipantFeedRepository.php';
require_once __DIR__ . '/fakes/FakeMailingRequests.php';

/**
 * A confirmation applies the preferences submitted with its token, and
 * uses the token up only once everything is stored.
 */
class EmailConfirmationTest extends TestCase {

	/**
	 * Tokens the fake lookup knows, by token string.
	 *
	 * @var object[]
	 */
	private $tokens = array();

	/**
	 * Participants the fake lookup knows, by ID.
	 *
	 * @var Participant[]
	 */
	private $participants = array();

	/**
	 * Stored weekly feeds.
	 *
	 * @var FakeParticipantFeedRepository
	 */
	private $feed_repository;

	/**
	 * Stored announcement categories by participant, and whether storing fails.
	 *
	 * @var object
	 */
	private $categories;

	/**
	 * Mailing requests; participant 7 has one with the token's revision.
	 *
	 * @var FakeMailingRequests
	 */
	private $requests;

	/**
	 * Participant IDs whose audience session was started.
	 *
	 * @var int[]
	 */
	private $sessions = array();

	/**
	 * Seed a pending participant.
	 */
	protected function setUp(): void {
		$GLOBALS['_fair_test_transients'] = array();
		$this->feed_repository            = new FakeParticipantFeedRepository();
		$this->categories                 = new class() {
			/**
			 * Categories by participant.
			 *
			 * @var array
			 */
			public $stored = array();

			/**
			 * Whether storing fails.
			 *
			 * @var bool
			 */
			public $fails = false;

			/**
			 * Replace a participant's categories.
			 *
			 * @param int   $participant_id Participant ID.
			 * @param int[] $ids            Category IDs.
			 * @return bool
			 */
			public function set_categories( $participant_id, array $ids ) {
				if ( $this->fails ) {
					return false;
				}
				$this->stored[ $participant_id ] = $ids;
				return true;
			}
		};
		$this->requests                   = new FakeMailingRequests();
		$this->requests->start( 7, 'r1' );
		$this->participants = array( 7 => self::participant() );
		$this->tokens       = array();
		$this->sessions     = array();
	}

	/**
	 * A pending participant whose saves can fail.
	 *
	 * @return Participant
	 */
	private static function participant() {
		$participant = new class() extends Participant {
			/**
			 * Whether saving succeeds.
			 *
			 * @var bool
			 */
			public $succeeds = true;

			/**
			 * Constructor.
			 */
			public function __construct() {}

			/**
			 * Report the configured outcome.
			 *
			 * @return bool
			 */
			public function save() {
				return $this->succeeds;
			}
		};

		$participant->id                     = 7;
		$participant->name                   = 'Ada';
		$participant->email_profile          = 'minimal';
		$participant->status                 = 'pending';
		$participant->weekly_summary_opt_out = 0;
		$participant->weekly_feed_mode       = WeeklyFeeds::MODE_SELECTED;
		return $participant;
	}

	/**
	 * Store a token for participant 7.
	 *
	 * @param array|null $pending_preferences Weekly preferences submitted with it.
	 * @param bool       $expired             Whether it has expired.
	 * @return object
	 */
	private function token( $pending_preferences = null, $expired = false ) {
		$token = new class( $expired ) {
			/**
			 * Participant ID.
			 *
			 * @var int
			 */
			public $participant_id = 7;

			/**
			 * Weekly preferences submitted with the signup.
			 *
			 * @var array|null
			 */
			public $pending_preferences;

			/**
			 * Request it confirms.
			 *
			 * @var string
			 */
			public $request_revision = 'r1';

			/**
			 * Whether it was deleted.
			 *
			 * @var bool
			 */
			public $deleted = false;

			/**
			 * Whether it has expired.
			 *
			 * @var bool
			 */
			private $expired;

			/**
			 * Constructor.
			 *
			 * @param bool $expired Whether it has expired.
			 */
			public function __construct( $expired ) {
				$this->expired = $expired;
			}

			/**
			 * Whether it has expired.
			 *
			 * @return bool
			 */
			public function is_expired() {
				return $this->expired;
			}

			/**
			 * Mark it deleted.
			 *
			 * @return bool
			 */
			public function delete() {
				$this->deleted = true;
				return true;
			}
		};

		$token->pending_preferences = $pending_preferences;
		$this->tokens['abc']        = $token;
		return $token;
	}

	/**
	 * Confirmation backed by the fakes.
	 *
	 * @return EmailConfirmation
	 */
	private function confirmation() {
		return new EmailConfirmation(
			function ( $token ) {
				return $this->tokens[ $token ] ?? null;
			},
			function ( $participant_id ) {
				return $this->participants[ $participant_id ] ?? null;
			},
			new WeeklyFeeds( new FakeWeeklyFeedCatalog(), $this->feed_repository ),
			$this->categories,
			function ( $participant_id ) {
				$this->sessions[] = $participant_id;
			},
			$this->requests
		);
	}

	/** The submitted feeds, weekly opt-out and categories apply, and the token is used up. */
	public function test_applies_submitted_preferences() {
		$token = $this->token(
			array(
				'weekly_summary' => false,
				'feed_ids'       => array( 1 ),
			)
		);
		$GLOBALS['_fair_test_transients']['fair_audience_pending_cats_7'] = array( 4 );

		$this->assertSame( EmailConfirmation::CONFIRMED, $this->confirmation()->confirm( 'abc' ) );

		$participant = $this->participants[7];
		$this->assertSame( 'confirmed', $participant->status );
		$this->assertSame( array( array( 7, 'marketing', 'email_confirmation' ) ), $this->requests->changes );
		$this->assertSame( WeeklyFeeds::MODE_SELECTED, $participant->weekly_feed_mode );
		$this->assertSame( 1, $participant->weekly_summary_opt_out );
		$this->assertSame( array( 1 ), $this->feed_repository->feeds[7] );
		$this->assertSame( array( 4 ), $this->categories->stored[7] );
		$this->assertArrayNotHasKey( 'fair_audience_pending_cats_7', $GLOBALS['_fair_test_transients'] );
		$this->assertTrue( $token->deleted );
		$this->assertSame( array( 7 ), $this->sessions );
	}

	/** A request without preferences grants mailing permission and subscribes to no feeds. */
	public function test_request_grants_marketing_but_no_feeds() {
		$this->token();

		$this->assertSame( EmailConfirmation::CONFIRMED, $this->confirmation()->confirm( 'abc' ) );

		$this->assertSame( array( array( 7, 'marketing', 'email_confirmation' ) ), $this->requests->changes );
		$this->assertSame( WeeklyFeeds::MODE_SELECTED, $this->participants[7]->weekly_feed_mode );
		$this->assertSame( 0, $this->participants[7]->weekly_summary_opt_out );
		$this->assertArrayNotHasKey( 7, $this->feed_repository->feeds );
	}

	/** Granting changes permission once and settles the request. */
	public function test_grant_settles_the_request() {
		$this->token();

		$this->confirmation()->confirm( 'abc' );

		$this->assertSame( array( array( 7, 'marketing', 'email_confirmation' ) ), $this->requests->changes );
		$this->assertNull( $this->requests->pending( 7 ) );
	}

	/**
	 * A token that is not of the current request grants nothing, whatever
	 * choices it carries, and does not apply its feeds either.
	 */
	public function test_token_without_a_current_request_is_refused() {
		$cases = array(
			'withdrawn'   => array( null, 'r1' ),
			'renewed'     => array( 'r2', 'r1' ),
			'no revision' => array( 'r1', '' ),
		);
		foreach ( $cases as $case => list( $current, $revision ) ) {
			$this->requests->cancel( 7 );
			if ( null !== $current ) {
				$this->requests->start( 7, $current );
			}
			$token                   = $this->token(
				array(
					'feed_ids'  => array( 1 ),
					'marketing' => true,
				)
			);
			$token->request_revision = $revision;

			$this->assertSame( EmailConfirmation::INVALID_TOKEN, $this->confirmation()->confirm( 'abc' ), $case );
			$this->assertSame( array(), $this->requests->changes, $case );
			$this->assertSame( array(), $this->feed_repository->feeds, $case );
			$this->assertTrue( $token->deleted, $case );
		}
	}

	/** Categories come from the request once their transient is gone. */
	public function test_request_keeps_the_categories() {
		$this->requests->start( 7, 'r1', array( 'category_ids' => array( 5 ) ) );
		$this->token();

		$this->confirmation()->confirm( 'abc' );

		$this->assertSame( array( 5 ), $this->categories->stored[7] );
	}

	/** Without the participant's lock nothing changes, and the link still works later. */
	public function test_busy_participant_keeps_the_link() {
		$token                = $this->token();
		$this->requests->busy = true;

		$this->assertSame( EmailConfirmation::UPDATE_FAILED, $this->confirmation()->confirm( 'abc' ) );
		$this->assertSame( array(), $this->requests->changes );
		$this->assertFalse( $token->deleted );
	}

	/** Confirming a feeds-only signup verifies the address without granting marketing consent. */
	public function test_feeds_only_signup_confirms_without_marketing_consent() {
		$token = $this->token(
			array(
				'weekly_summary' => true,
				'feed_ids'       => array( 2 ),
				'marketing'      => false,
			)
		);

		$this->assertSame( EmailConfirmation::CONFIRMED, $this->confirmation()->confirm( 'abc' ) );

		$participant = $this->participants[7];
		$this->assertSame( 'confirmed', $participant->status );
		$this->assertSame( 'minimal', $participant->email_profile );
		$this->assertSame( 0, $participant->weekly_summary_opt_out );
		$this->assertSame( array( 2 ), $this->feed_repository->feeds[7] );
		$this->assertTrue( $token->deleted );
		$this->assertSame( array(), $this->requests->changes );
		$this->assertNotNull( $this->requests->pending( 7 ), 'A separate request keeps waiting.' );
	}

	/** Declining marketing on a signup never revokes consent given earlier. */
	public function test_declining_marketing_keeps_earlier_consent() {
		$this->participants[7]->email_profile = 'marketing';
		$this->token(
			array(
				'feed_ids'  => array( 1 ),
				'marketing' => false,
			)
		);

		$this->assertSame( EmailConfirmation::CONFIRMED, $this->confirmation()->confirm( 'abc' ) );
		$this->assertSame( 'marketing', $this->participants[7]->email_profile );
	}

	/** An explicit marketing choice grants marketing consent. */
	public function test_explicit_marketing_choice_grants_consent() {
		$this->token(
			array(
				'feed_ids'  => array(),
				'marketing' => true,
			)
		);

		$this->assertSame( EmailConfirmation::CONFIRMED, $this->confirmation()->confirm( 'abc' ) );
		$this->assertSame( array( array( 7, 'marketing', 'email_confirmation' ) ), $this->requests->changes );
		$this->assertSame( array(), $this->feed_repository->feeds[7] );
	}

	/** A feed no longer offered is dropped, and none is put in its place. */
	public function test_unavailable_feed_is_left_out() {
		$this->token( array( 'feed_ids' => array( 3 ) ) );

		$this->assertSame( EmailConfirmation::CONFIRMED, $this->confirmation()->confirm( 'abc' ) );

		$this->assertSame( WeeklyFeeds::MODE_SELECTED, $this->participants[7]->weekly_feed_mode );
		$this->assertSame( array(), $this->feed_repository->feeds[7] );
	}

	/** Failing to store anything keeps the token, and a retry succeeds. */
	public function test_failure_keeps_the_token_for_a_retry() {
		$token = $this->token( array( 'feed_ids' => array( 2 ) ) );
		$GLOBALS['_fair_test_transients']['fair_audience_pending_cats_7'] = array( 4 );

		foreach ( array( 'feeds', 'participant', 'categories' ) as $failing ) {
			$this->feed_repository->fails         = 'feeds' === $failing;
			$this->participants[7]->succeeds      = 'participant' !== $failing;
			$this->categories->fails              = 'categories' === $failing;
			$this->participants[7]->status        = 'pending';
			$this->participants[7]->email_profile = 'minimal';

			$this->assertSame( EmailConfirmation::UPDATE_FAILED, $this->confirmation()->confirm( 'abc' ), $failing );
			$this->assertFalse( $token->deleted, $failing );
			$this->assertSame( array(), $this->sessions, $failing );
		}

		$this->categories->fails = false;
		$this->assertSame( EmailConfirmation::CONFIRMED, $this->confirmation()->confirm( 'abc' ) );
		$this->assertSame( array( 2 ), $this->feed_repository->feeds[7] );
		$this->assertSame( array( 4 ), $this->categories->stored[7] );
		$this->assertTrue( $token->deleted );
	}

	/** Unknown, empty, expired and orphaned tokens change nothing. */
	public function test_unusable_tokens_change_nothing() {
		$this->assertSame( EmailConfirmation::INVALID_TOKEN, $this->confirmation()->confirm( 'nope' ) );
		$this->assertSame( EmailConfirmation::INVALID_TOKEN, $this->confirmation()->confirm( '' ) );

		$expired = $this->token( array( 'feed_ids' => array( 1 ) ), true );
		$this->assertSame( EmailConfirmation::TOKEN_EXPIRED, $this->confirmation()->confirm( 'abc' ) );
		$this->assertTrue( $expired->deleted );

		$orphan = $this->token( array( 'feed_ids' => array( 1 ) ) );
		unset( $this->participants[7] );
		$this->assertSame( EmailConfirmation::PARTICIPANT_NOT_FOUND, $this->confirmation()->confirm( 'abc' ) );
		$this->assertTrue( $orphan->deleted );

		$this->assertSame( array(), $this->feed_repository->feeds );
		$this->assertSame( array(), $this->sessions );
	}

	/** An address already on the list still gets the preferences its link carried. */
	public function test_already_subscribed_participant_gets_the_link_preferences() {
		$this->participants[7]->status        = 'confirmed';
		$this->participants[7]->email_profile = 'marketing';
		$token                                = $this->token( array( 'feed_ids' => array( 2 ) ) );

		$this->assertSame( EmailConfirmation::CONFIRMED, $this->confirmation()->confirm( 'abc' ) );
		$this->assertSame( array( 2 ), $this->feed_repository->feeds[7] );
		$this->assertTrue( $token->deleted );
	}

	/** A link that brings nothing new to an address already on the list says so. */
	public function test_already_subscribed_without_pending_choices() {
		$this->participants[7]->status        = 'confirmed';
		$this->participants[7]->email_profile = 'marketing';
		$token                                = $this->token();

		$this->assertSame( EmailConfirmation::ALREADY_CONFIRMED, $this->confirmation()->confirm( 'abc' ) );
		$this->assertTrue( $token->deleted );
	}
}
