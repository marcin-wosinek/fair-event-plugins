<?php
/**
 * Instagram event-list notification settings.
 *
 * @package FairEvents
 */

namespace FairEvents\Notifications;

defined( 'WPINC' ) || die;

/**
 * Reads and saves one Instagram configuration's event feed, heading page and
 * schedule, kept by {@see Configurations}.
 *
 * The Instagram connection is not a setting: it lives in Fair Events
 * Experimental (Fair Events → Instagram), and the account it posts to is read
 * when a post is prepared and again just before it is published.
 */
class InstagramSettings {

	/**
	 * Default settings: off, so nothing is posted until an administrator
	 * turns it on.
	 *
	 * @return array
	 */
	public static function defaults() {
		return array(
			'enabled'                       => false,
			'source_slug'                   => '',
			'page_id'                       => 0,
			'day_of_week'                   => TelegramSettings::DEFAULT_DAY,
			'time_of_day'                   => TelegramSettings::DEFAULT_TIME,
			'week_scope'                    => TelegramSettings::DEFAULT_SCOPE,
			// Empty heading: the linked page's title. Empty caption text: none.
			'image_heading'                 => '',
			'caption_text'                  => '',
			'include_event_list_in_caption' => true,
			// Older configurations have no format: they publish feed posts.
			'format'                        => self::FORMAT_FEED,
		);
	}

	const FORMAT_FEED  = 'feed';
	const FORMAT_STORY = 'story';
	const FORMATS      = array( self::FORMAT_FEED, self::FORMAT_STORY );

	/**
	 * Longest image heading and caption text kept. Instagram's own caption
	 * limit is checked when the post is composed.
	 */
	const MAX_HEADING_LENGTH = 200;
	const MAX_CAPTION_LENGTH = 2200;

	/**
	 * Whether a configuration changes the post's heading or caption.
	 *
	 * @param array $settings Normalized settings.
	 * @return bool
	 */
	public static function is_customized( array $settings ) {
		return '' !== ( $settings['image_heading'] ?? '' )
			|| '' !== ( $settings['caption_text'] ?? '' )
			|| false === ( $settings['include_event_list_in_caption'] ?? true );
	}

	/**
	 * A configuration's saved settings, normalized onto the defaults.
	 *
	 * @param string $id Configuration ID.
	 * @return array Defaults when the configuration does not exist.
	 */
	public static function get( $id ) {
		return self::normalize( Configurations::settings( $id ) );
	}

	/**
	 * Save a configuration's settings.
	 *
	 * @param string $id       Configuration ID.
	 * @param array  $settings Settings, validated by the caller.
	 * @return bool Whether it was saved; false when the configuration no longer exists.
	 */
	public static function save( $id, array $settings ) {
		return Configurations::update( $id, array( 'settings' => self::normalize( $settings ) ) );
	}

	/**
	 * Merge stored values onto the defaults, coercing each field's type.
	 *
	 * @param array $settings Raw settings.
	 * @return array
	 */
	public static function normalize( array $settings ) {
		$defaults = self::defaults();
		$day      = isset( $settings['day_of_week'] ) ? (int) $settings['day_of_week'] : $defaults['day_of_week'];
		$time     = isset( $settings['time_of_day'] ) ? (string) $settings['time_of_day'] : '';
		$scope    = isset( $settings['week_scope'] ) ? (string) $settings['week_scope'] : '';

		return array(
			'enabled'                       => ! empty( $settings['enabled'] ),
			'source_slug'                   => isset( $settings['source_slug'] ) ? sanitize_key( (string) $settings['source_slug'] ) : '',
			'page_id'                       => isset( $settings['page_id'] ) ? max( 0, (int) $settings['page_id'] ) : 0,
			'day_of_week'                   => $day >= 1 && $day <= 7 ? $day : $defaults['day_of_week'],
			'time_of_day'                   => TelegramSettings::valid_time( $time ) ? $time : $defaults['time_of_day'],
			'week_scope'                    => in_array( $scope, TelegramSettings::WEEK_SCOPES, true ) ? $scope : $defaults['week_scope'],
			'image_heading'                 => isset( $settings['image_heading'] ) && is_scalar( $settings['image_heading'] )
				? mb_substr( sanitize_text_field( (string) $settings['image_heading'] ), 0, self::MAX_HEADING_LENGTH )
				: '',
			'caption_text'                  => isset( $settings['caption_text'] ) && is_scalar( $settings['caption_text'] )
				? mb_substr( trim( sanitize_textarea_field( (string) $settings['caption_text'] ) ), 0, self::MAX_CAPTION_LENGTH )
				: '',
			'include_event_list_in_caption' => array_key_exists( 'include_event_list_in_caption', $settings )
				? (bool) $settings['include_event_list_in_caption']
				: true,
			'format'                        => isset( $settings['format'] ) && in_array( $settings['format'], self::FORMATS, true )
				? $settings['format']
				: self::FORMAT_FEED,
		);
	}
}
