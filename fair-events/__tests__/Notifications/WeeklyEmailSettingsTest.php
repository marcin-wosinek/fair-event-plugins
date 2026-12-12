<?php
/**
 * WeeklyEmailSettings tests
 *
 * @package FairEvents
 */

namespace FairEvents\Tests\Notifications;

use FairEvents\Notifications\BulkEmailSettings;
use FairEvents\Notifications\Configurations;
use FairEvents\Notifications\IndividualEmailSettings;
use PHPUnit\Framework\TestCase;

/**
 * The settings lifecycle the bulk and individual weekly emails share, and the
 * mode settings each keeps to itself.
 */
class WeeklyEmailSettingsTest extends TestCase {

	/**
	 * Start without options.
	 *
	 * @return void
	 */
	protected function setUp(): void {
		$GLOBALS['_fair_test_options'] = array();
	}

	/** Each mode lists its own settings between `enabled` and the shared ones. */
	public function test_defaults_of_both_modes() {
		$shared = array(
			'day_of_week' => 1,
			'time_of_day' => '08:00',
			'week_scope'  => 'current',
			'skip_empty'  => true,
			'subject'     => '',
			'intro'       => '',
			'outro'       => '',
		);

		$this->assertSame(
			array_merge(
				array(
					'enabled'     => false,
					'source_slug' => '',
				),
				$shared
			),
			BulkEmailSettings::defaults()
		);
		$this->assertSame(
			array_merge(
				array(
					'enabled'         => false,
					'recipient'       => '',
					'event_selection' => IndividualEmailSettings::LOCAL_EVENTS,
				),
				$shared
			),
			IndividualEmailSettings::defaults()
		);
		$this->assertSame( BulkEmailSettings::defaults(), BulkEmailSettings::sanitize( 'not an array' ) );
		$this->assertSame( IndividualEmailSettings::defaults(), IndividualEmailSettings::sanitize( null ) );
	}

	/**
	 * A blank subject stays blank in storage; get() fills in the translated
	 * default, with its week placeholders. A custom subject is kept.
	 */
	public function test_blank_subject_reads_as_the_translated_default() {
		$default = 'This week’s events: {week_start} – {week_end}';
		Configurations::create( Configurations::BULK_EMAIL, '', array( 'subject' => '' ), 'bulk' );
		Configurations::create( Configurations::INDIVIDUAL_EMAIL, '', array(), 'individual' );
		Configurations::create( Configurations::BULK_EMAIL, '', array( 'subject' => 'Our week {week_start}' ), 'custom' );

		foreach ( array(
			'bulk'       => BulkEmailSettings::class,
			'individual' => IndividualEmailSettings::class,
		) as $id => $settings_class ) {
			$this->assertSame( '', $settings_class::stored( $id )['subject'], $id );
			$this->assertSame( $default, $settings_class::get( $id )['subject'], $id );

			$settings_class::save( $id, array_merge( $settings_class::get( $id ), array( 'subject' => '' ) ) );
			$this->assertSame( '', Configurations::settings( $id )['subject'], $id );
		}

		$this->assertSame( 'Our week {week_start}', BulkEmailSettings::get( 'custom' )['subject'] );
		$this->assertSame( 'Our week {week_start}', BulkEmailSettings::stored( 'custom' )['subject'] );
	}

	/** The default subject is a `fair-events` translation. */
	public function test_default_subject_is_translated() {
		$source = file_get_contents( dirname( __DIR__, 2 ) . '/src/Notifications/WeeklyEmailSettings.php' ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_get_contents_file_get_contents -- reads a local source file.

		$this->assertStringContainsString( "__( 'This week’s events: {week_start} – {week_end}', 'fair-events' )", $source );
	}

	/** Invalid shared and mode values fall back to their defaults in both modes. */
	public function test_invalid_values_fall_back_to_defaults() {
		$invalid = array(
			'enabled'     => 1,
			'day_of_week' => 9,
			'time_of_day' => '25:00',
			'week_scope'  => 'last',
			'skip_empty'  => 0,
			'subject'     => 'Week',
			'intro'       => '<p>Hi</p><script>x()</script>',
		);

		$bulk       = BulkEmailSettings::sanitize( $invalid + array( 'source_slug' => 'City Events!' ) );
		$individual = IndividualEmailSettings::sanitize(
			$invalid + array(
				'recipient'       => 'a@example.com, b@example.com',
				'event_selection' => 'Not A Slug',
			)
		);

		foreach ( array( $bulk, $individual ) as $settings ) {
			$this->assertTrue( $settings['enabled'] );
			$this->assertSame( 1, $settings['day_of_week'] );
			$this->assertSame( '08:00', $settings['time_of_day'] );
			$this->assertSame( 'current', $settings['week_scope'] );
			$this->assertFalse( $settings['skip_empty'] );
			$this->assertSame( 'Week', $settings['subject'] );
			$this->assertSame( '<p>Hi</p>', $settings['intro'] );
			$this->assertSame( '', $settings['outro'] );
		}
		$this->assertSame( 'city-events', $bulk['source_slug'] );
		$this->assertSame( '', $individual['recipient'] );
		$this->assertSame( IndividualEmailSettings::LOCAL_EVENTS, $individual['event_selection'] );
		$this->assertArrayNotHasKey( 'recipient', $bulk );
		$this->assertArrayNotHasKey( 'source_slug', $individual );
	}

	/**
	 * Saving a bulk configuration writes the summary Fair Audience reads,
	 * whether or not Fair Audience is active; saving an individual one leaves
	 * that summary alone.
	 */
	public function test_bulk_save_refreshes_the_summary_and_individual_save_does_not() {
		Configurations::create( Configurations::BULK_EMAIL, '', array(), 'bulk' );
		Configurations::create( Configurations::BULK_EMAIL, '', array(), 'other' );
		Configurations::create( Configurations::INDIVIDUAL_EMAIL, '', array(), 'individual' );

		BulkEmailSettings::save( 'bulk', array( 'source_slug' => 'members' ) );

		$summary = array(
			'summary'        => true,
			'enabled'        => false,
			'configured'     => true,
			'configurations' => 2,
		);
		$this->assertSame( $summary, get_option( BulkEmailSettings::OPTION ) );

		BulkEmailSettings::save(
			'other',
			array(
				'enabled'     => true,
				'source_slug' => 'city',
			)
		);
		$summary['enabled'] = true;
		$this->assertSame( $summary, get_option( BulkEmailSettings::OPTION ) );

		IndividualEmailSettings::save(
			'individual',
			array(
				'enabled'   => false,
				'recipient' => 'organizer@example.com',
			)
		);
		$this->assertSame( $summary, get_option( BulkEmailSettings::OPTION ) );
	}

	/** A save attempt on a removed bulk configuration fails but still refreshes the summary. */
	public function test_failed_bulk_save_still_refreshes_the_summary() {
		$this->assertFalse( BulkEmailSettings::save( 'missing', array( 'enabled' => true ) ) );
		$this->assertSame(
			array(
				'summary'        => true,
				'enabled'        => false,
				'configured'     => false,
				'configurations' => 0,
			),
			get_option( BulkEmailSettings::OPTION )
		);
	}

	/** Editing one mode leaves the other mode's saved settings as they were. */
	public function test_editing_one_mode_leaves_the_other_alone() {
		Configurations::create( Configurations::BULK_EMAIL, '', BulkEmailSettings::sanitize( array( 'source_slug' => 'members' ) ), 'bulk' );
		Configurations::create( Configurations::INDIVIDUAL_EMAIL, '', IndividualEmailSettings::sanitize( array( 'recipient' => 'organizer@example.com' ) ), 'individual' );
		$individual = $GLOBALS['_fair_test_options']['fair_events_notification_config_individual'];

		BulkEmailSettings::save( 'bulk', array( 'time_of_day' => '19:00' ) );
		$bulk = $GLOBALS['_fair_test_options']['fair_events_notification_config_bulk'];
		$this->assertSame( $individual, $GLOBALS['_fair_test_options']['fair_events_notification_config_individual'] );

		IndividualEmailSettings::save( 'individual', array( 'day_of_week' => 4 ) );
		$this->assertSame( $bulk, $GLOBALS['_fair_test_options']['fair_events_notification_config_bulk'] );
		$this->assertSame( '19:00', BulkEmailSettings::stored( 'bulk' )['time_of_day'] );
		$this->assertSame( 4, IndividualEmailSettings::stored( 'individual' )['day_of_week'] );
	}
}
