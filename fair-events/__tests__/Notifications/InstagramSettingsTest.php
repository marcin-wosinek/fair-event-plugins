<?php
/**
 * InstagramSettings unit tests.
 *
 * @package FairEvents
 */

namespace FairEvents\Tests\Notifications;

use FairEvents\Notifications\Configurations;
use FairEvents\Notifications\InstagramSettings;
use PHPUnit\Framework\TestCase;

/**
 * Settings of an Instagram notification: off by default, each field coerced,
 * and kept per configuration.
 */
class InstagramSettingsTest extends TestCase {

	/** Reset the stubs. */
	protected function setUp(): void {
		$GLOBALS['_fair_test_options'] = array();
	}

	/** Starts off. */
	public function test_starts_off() {
		$this->assertFalse( InstagramSettings::defaults()['enabled'] );
	}

	/** Normalizes invalid values to defaults. */
	public function test_normalizes_invalid_values_to_defaults() {
		$settings = InstagramSettings::normalize(
			array(
				'enabled'     => 1,
				'source_slug' => 'Local Feed!',
				'page_id'     => -4,
				'day_of_week' => 9,
				'time_of_day' => '25:00',
				'week_scope'  => 'last',
				'chat_ids'    => array( '@nope' ),
			)
		);

		$this->assertSame(
			array(
				'enabled'                       => true,
				'source_slug'                   => 'localfeed',
				'page_id'                       => 0,
				'day_of_week'                   => 1,
				'time_of_day'                   => '09:00',
				'week_scope'                    => 'current',
				'image_heading'                 => '',
				'caption_text'                  => '',
				'include_event_list_in_caption' => true,
				'format'                        => 'feed',
			),
			$settings
		);
	}

	/** Existing configurations without the new keys keep their output. */
	public function test_missing_content_keys_default_to_the_legacy_output() {
		$settings = InstagramSettings::normalize( array( 'enabled' => true ) );

		$this->assertSame( '', $settings['image_heading'] );
		$this->assertSame( '', $settings['caption_text'] );
		$this->assertTrue( $settings['include_event_list_in_caption'] );
		$this->assertFalse( InstagramSettings::is_customized( $settings ) );
	}

	/** Heading and caption persist, keep line breaks and clear independently. */
	public function test_content_persists_keeps_line_breaks_and_clears_independently() {
		$id = Configurations::create( Configurations::INSTAGRAM, 'One', InstagramSettings::defaults() )['id'];

		InstagramSettings::save(
			$id,
			array(
				'image_heading'                 => ' Semana 1 ',
				'caption_text'                  => "Hola\n\nAdiós",
				'include_event_list_in_caption' => false,
			)
		);
		$saved = InstagramSettings::get( $id );
		$this->assertSame( 'Semana 1', $saved['image_heading'] );
		$this->assertSame( "Hola\n\nAdiós", $saved['caption_text'] );
		$this->assertFalse( $saved['include_event_list_in_caption'] );
		$this->assertTrue( InstagramSettings::is_customized( $saved ) );

		$saved['image_heading'] = '';
		InstagramSettings::save( $id, $saved );
		$cleared = InstagramSettings::get( $id );
		$this->assertSame( '', $cleared['image_heading'] );
		$this->assertSame( "Hola\n\nAdiós", $cleared['caption_text'] );
	}

	/** Configurations are independent. */
	public function test_configurations_are_independent() {
		$first  = Configurations::create( Configurations::INSTAGRAM, 'First', InstagramSettings::defaults() )['id'];
		$second = Configurations::create( Configurations::INSTAGRAM, 'Second', InstagramSettings::defaults() )['id'];

		InstagramSettings::save(
			$first,
			array(
				'enabled'     => true,
				'day_of_week' => 5,
				'time_of_day' => '18:30',
				'week_scope'  => 'next',
			)
		);

		$this->assertSame( 5, InstagramSettings::get( $first )['day_of_week'] );
		$this->assertSame( 'next', InstagramSettings::get( $first )['week_scope'] );
		$this->assertFalse( InstagramSettings::get( $second )['enabled'] );
		$this->assertSame( 1, InstagramSettings::get( $second )['day_of_week'] );
	}

	/** Instagram is not migrated from single settings. */
	public function test_instagram_is_not_migrated_from_single_settings() {
		$this->assertContains( Configurations::INSTAGRAM, Configurations::TYPES );
		$this->assertNotContains( Configurations::INSTAGRAM, Configurations::LEGACY_TYPES );
	}
}
