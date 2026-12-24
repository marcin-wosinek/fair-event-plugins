<?php
/**
 * Shared static feature API for plugins whose only flag is bundled translations.
 *
 * @package FairEventsShared
 */

namespace FairEventsShared;

defined( 'WPINC' ) || die;

/**
 * Static `Features` methods for a plugin whose registry holds only the
 * `bundled-translations` flag.
 *
 * The using class keeps its own option, constants, and filter in the
 * {@see FeatureFlags} resolver returned by flags(), so plugins active on the
 * same site never read or write each other's settings.
 */
trait BundledTranslationFeatures {

	/**
	 * Resolver configured with the using plugin's option, constants, and
	 * filter. Build a new one per call so nothing is cached.
	 *
	 * @return FeatureFlags
	 */
	abstract protected static function flags();

	/**
	 * The using plugin's directory.
	 *
	 * @return string
	 */
	abstract protected static function plugin_dir();

	/**
	 * Canonical bundle registry.
	 *
	 * @return array<string,array{label:string,description:string,default:bool,always_on?:bool}>
	 */
	public static function registry() {
		return BundledTranslations::registry();
	}

	/**
	 * Resolve whether a feature bundle is enabled. Unknown keys resolve to
	 * false (fail-closed).
	 *
	 * @param string $key Bundle key from registry().
	 * @return bool
	 */
	public static function is_enabled( $key ) {
		return static::flags()->is_enabled( $key );
	}

	/**
	 * Whether the resolved value is forced (always-on, a per-feature
	 * constant, or the master switch) — used by the Settings UI to render the
	 * toggle disabled and by the option sanitizer so a UI write cannot
	 * override wp-config.
	 *
	 * @param string $key Bundle key.
	 * @return bool
	 */
	public static function is_forced( $key ) {
		return static::flags()->is_forced( $key );
	}

	/**
	 * Sanitize an option payload to the known key set. Forced keys keep their
	 * stored value (so a UI write cannot contradict a wp-config decision) and
	 * known keys omitted from the payload keep their existing value.
	 *
	 * @param mixed $value Raw option value.
	 * @return array<string,bool>
	 */
	public static function sanitize_option( $value ) {
		return static::flags()->sanitize_option( $value );
	}

	/**
	 * Path passed to wp_set_script_translations() for the bundled-translations
	 * opt-in: the plugin's build/languages directory, or null when the flag is
	 * off so WordPress resolves language packs.
	 *
	 * @return string|null
	 */
	public static function script_translations_path() {
		return BundledTranslations::script_translations_path( static::flags(), static::plugin_dir() );
	}
}
