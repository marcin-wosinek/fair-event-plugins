<?php
/**
 * Tests for passing respondents on to Fair Audience (#2951): a submission is
 * never lost because Fair Audience is missing, too old or failing.
 *
 * @package FairForm
 */

namespace FairForm\Tests\Services;

use FairForm\Services\AudienceRespondents;
use PHPUnit\Framework\Attributes\PreserveGlobalState;
use PHPUnit\Framework\Attributes\RunInSeparateProcess;
use PHPUnit\Framework\TestCase;

/**
 * Each test declares its own Fair Audience, so each needs its own process.
 */
class AudienceRespondentsTest extends TestCase {

	/**
	 * Declare a Fair Audience entry point.
	 *
	 * @param string $fixture Fixture name in `fakes/`.
	 * @return void
	 */
	private function with_fair_audience( string $fixture ): void {
		require __DIR__ . '/fakes/' . $fixture . '.php';
	}

	/**
	 * Tell Fair Audience about a stored submission.
	 *
	 * @return void
	 */
	private function submission_stored(): void {
		AudienceRespondents::submission_stored( 7, array( array( 'answer_value' => 'x' ) ), 9, true, array( 3 ) );
	}

	/**
	 * Without Fair Audience there is no participant, and nothing fails.
	 */
	#[RunInSeparateProcess]
	#[PreserveGlobalState( false )]
	public function test_without_fair_audience_there_is_no_participant() {
		$this->assertNull( AudienceRespondents::participant_id( 'ana@example.test' ) );
		$this->submission_stored();
	}

	/**
	 * A Fair Audience whose class lacks the methods counts as missing.
	 */
	#[RunInSeparateProcess]
	#[PreserveGlobalState( false )]
	public function test_a_fair_audience_without_the_methods_counts_as_missing() {
		$this->with_fair_audience( 'incompatible-form-submissions' );

		$this->assertNull( AudienceRespondents::participant_id( 'ana@example.test' ) );
		$this->submission_stored();
	}

	/**
	 * A failure is logged without the respondent's details, and is not thrown.
	 */
	#[RunInSeparateProcess]
	#[PreserveGlobalState( false )]
	public function test_a_failure_is_logged_without_personal_data() {
		$this->with_fair_audience( 'throwing-form-submissions' );
		$log = tempnam( sys_get_temp_dir(), 'fair-form-log' );
		// phpcs:ignore WordPress.PHP.IniSet.Risky, WordPress.PHP.DiscouragedPHPFunctions.runtime_configuration_ini_set -- reads back what was logged.
		ini_set( 'error_log', $log );

		$this->assertNull( AudienceRespondents::participant_id( 'ana@example.test' ) );
		$this->submission_stored();

		// phpcs:ignore WordPress.WP.AlternativeFunctions.file_get_contents_file_get_contents -- local file.
		$logged = file_get_contents( $log );
		unlink( $log ); // phpcs:ignore WordPress.WP.AlternativeFunctions.unlink_unlink -- local file.
		$this->assertStringContainsString( 'participant_id()', $logged );
		$this->assertStringContainsString( 'stored()', $logged );
		$this->assertStringNotContainsString( 'ana@example.test', $logged );
	}

	/**
	 * Fair Audience gets the email first, and the stored submission after.
	 */
	#[RunInSeparateProcess]
	#[PreserveGlobalState( false )]
	public function test_passes_the_respondent_and_the_submission_on() {
		$this->with_fair_audience( 'recording-form-submissions' );

		$this->assertSame( 7, AudienceRespondents::participant_id( 'ana@example.test' ) );
		$this->assertNull( AudienceRespondents::participant_id( 'unstorable@example.test' ) );
		$this->submission_stored();

		$this->assertSame(
			array(
				array( 'ana@example.test' ),
				array( 'unstorable@example.test' ),
				array( 7, array( array( 'answer_value' => 'x' ) ), 9, true, array( 3 ) ),
			),
			$GLOBALS['_fair_test_form_submissions']
		);
	}

	/**
	 * A form without an email answer asks Fair Audience for nothing.
	 */
	#[RunInSeparateProcess]
	#[PreserveGlobalState( false )]
	public function test_no_email_means_no_participant() {
		$this->with_fair_audience( 'throwing-form-submissions' );

		$this->assertNull( AudienceRespondents::participant_id( null ) );
		$this->assertNull( AudienceRespondents::participant_id( '' ) );
	}
}
