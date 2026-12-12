<?php
/**
 * Settings shared by the weekly email notification types.
 *
 * @package FairEvents
 */

namespace FairEvents\Notifications;

defined( 'WPINC' ) || die;

/**
 * Reads, normalizes and saves one weekly email configuration, kept by
 * {@see Configurations}: its schedule, its wording, and the settings of its
 * own mode.
 *
 * Each weekly email type ({@see BulkEmailSettings},
 * {@see IndividualEmailSettings}) names its own settings in
 * {@see static::mode_defaults()} and normalizes them in
 * {@see static::sanitize_mode()}. Everything else is common to both.
 */
abstract class WeeklyEmailSettings {
	public const WEEK_SCOPES  = array( 'current', 'next' );
	public const DEFAULT_DAY  = 1;
	public const DEFAULT_TIME = '08:00';

	/**
	 * Defaults of the settings only this mode has, in the order they are
	 * listed after `enabled`.
	 *
	 * @return array
	 */
	abstract protected static function mode_defaults();

	/**
	 * Normalize the settings only this mode has.
	 *
	 * @param array $value    Raw settings.
	 * @param array $defaults This mode's defaults.
	 * @return array The mode's settings, keyed as in {@see static::mode_defaults()}.
	 */
	abstract protected static function sanitize_mode( array $value, array $defaults );

	/**
	 * Default settings. The subject is filled in by {@see static::get()}.
	 *
	 * @return array
	 */
	public static function defaults() {
		return array_merge(
			array( 'enabled' => false ),
			static::mode_defaults(),
			array(
				'day_of_week' => self::DEFAULT_DAY,
				'time_of_day' => self::DEFAULT_TIME,
				'week_scope'  => 'current',
				'skip_empty'  => true,
				'subject'     => '',
				'intro'       => '',
				'outro'       => '',
			)
		);
	}

	/**
	 * A configuration's saved settings, normalized onto the defaults.
	 *
	 * Translates nothing, so it is safe before `init`.
	 *
	 * @param string $id Configuration ID.
	 * @return array Defaults when the configuration does not exist.
	 */
	public static function stored( $id ) {
		return static::sanitize( Configurations::settings( $id ) );
	}

	/**
	 * A configuration's saved settings, with the default subject where none
	 * was saved.
	 *
	 * Call on or after `init`: the default subject is translated.
	 *
	 * @param string $id Configuration ID.
	 * @return array
	 */
	public static function get( $id ) {
		$settings = static::stored( $id );
		if ( '' === $settings['subject'] ) {
			$settings['subject'] = __( 'This week’s events: {week_start} – {week_end}', 'fair-events' );
		}

		return $settings;
	}

	/**
	 * Save a configuration's settings.
	 *
	 * @param string $id       Configuration ID.
	 * @param array  $settings Settings.
	 * @return bool Whether it was saved; false when the configuration no longer exists.
	 */
	public static function save( $id, array $settings ) {
		return Configurations::update( $id, array( 'settings' => static::sanitize( $settings ) ) );
	}

	/**
	 * Merge values onto the defaults, coercing each field's type.
	 *
	 * @param mixed $value Raw settings.
	 * @return array
	 */
	public static function sanitize( $value ) {
		$defaults = static::defaults();
		if ( ! is_array( $value ) ) {
			return $defaults;
		}

		$day   = isset( $value['day_of_week'] ) ? (int) $value['day_of_week'] : $defaults['day_of_week'];
		$time  = isset( $value['time_of_day'] ) ? (string) $value['time_of_day'] : '';
		$scope = isset( $value['week_scope'] ) ? (string) $value['week_scope'] : '';

		return array_merge(
			array( 'enabled' => ! empty( $value['enabled'] ) ),
			static::sanitize_mode( $value, $defaults ),
			array(
				'day_of_week' => $day >= 1 && $day <= 7 ? $day : $defaults['day_of_week'],
				'time_of_day' => TelegramSettings::valid_time( $time ) ? $time : $defaults['time_of_day'],
				'week_scope'  => in_array( $scope, self::WEEK_SCOPES, true ) ? $scope : $defaults['week_scope'],
				'skip_empty'  => isset( $value['skip_empty'] ) ? ! empty( $value['skip_empty'] ) : $defaults['skip_empty'],
				'subject'     => isset( $value['subject'] ) ? sanitize_text_field( (string) $value['subject'] ) : $defaults['subject'],
				'intro'       => isset( $value['intro'] ) ? wp_kses_post( (string) $value['intro'] ) : $defaults['intro'],
				'outro'       => isset( $value['outro'] ) ? wp_kses_post( (string) $value['outro'] ) : $defaults['outro'],
			)
		);
	}
}
