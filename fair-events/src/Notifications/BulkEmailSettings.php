<?php
/**
 * Weekly bulk email notification settings.
 *
 * @package FairEvents
 */

namespace FairEvents\Notifications;

defined( 'WPINC' ) || die;

/**
 * Reads and saves one bulk email configuration's schedule, event selection
 * and wording, kept by {@see Configurations}.
 *
 * The settings stay saved while Fair Audience, which sends the email, is
 * inactive.
 */
class BulkEmailSettings extends WeeklyEmailSettings {
	/**
	 * Where the single bulk email configuration was saved before
	 * configurations had IDs. Once it is migrated, the option holds a
	 * read-only summary of every bulk email configuration instead
	 * ({@see self::refresh_summary()}): Fair Audience reads its `enabled` flag
	 * to decide whether to offer the weekly-summary preference, also while
	 * this plugin is inactive.
	 */
	public const OPTION = 'fair_events_notification_bulk_email';

	/**
	 * The event feed the email lists, unset by default.
	 *
	 * @return array
	 */
	protected static function mode_defaults() {
		return array( 'source_slug' => '' );
	}

	/**
	 * Normalize the event feed slug.
	 *
	 * @param array $value    Raw settings.
	 * @param array $defaults Defaults.
	 * @return array
	 */
	protected static function sanitize_mode( array $value, array $defaults ) {
		return array(
			'source_slug' => isset( $value['source_slug'] ) ? sanitize_title( (string) $value['source_slug'] ) : $defaults['source_slug'],
		);
	}

	/**
	 * Save a configuration's settings, then refresh the summary Fair Audience
	 * reads.
	 *
	 * @param string $id       Configuration ID.
	 * @param array  $settings Settings.
	 * @return bool Whether it was saved; false when the configuration no longer exists.
	 */
	public static function save( $id, array $settings ) {
		$saved = parent::save( $id, $settings );
		self::refresh_summary();
		return $saved;
	}

	/**
	 * Write the summary Fair Audience reads: whether any bulk email
	 * configuration is on, and whether any was set up (an event feed chosen).
	 *
	 * The weekly-summary preference covers every bulk email configuration,
	 * so a participant who opts out receives none of them. Which feeds a
	 * subscriber receives is chosen in Fair Audience ({@see WeeklyFeedCatalog}).
	 *
	 * @return void
	 */
	public static function refresh_summary() {
		$configurations = Configurations::all( Configurations::BULK_EMAIL );
		$enabled        = false;
		$configured     = false;
		foreach ( $configurations as $configuration ) {
			$settings   = self::sanitize( $configuration['settings'] );
			$enabled    = $enabled || $settings['enabled'];
			$configured = $configured || $settings['enabled'] || '' !== $settings['source_slug'];
		}

		update_option(
			self::OPTION,
			array(
				'summary'        => true,
				'enabled'        => $enabled,
				'configured'     => $configured,
				'configurations' => count( $configurations ),
			),
			false
		);
	}
}
