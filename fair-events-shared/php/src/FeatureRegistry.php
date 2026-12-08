<?php
/**
 * Shared base for per-plugin feature-flag registries.
 *
 * @package FairEventsShared
 */

namespace FairEventsShared;

defined( 'WPINC' ) || die;

/**
 * Entry points every plugin's `Core\Features` registry shares.
 *
 * A plugin extends this class and declares only what is its own: the feature
 * list ({@see self::registry()}), the option, constant, and filter names
 * ({@see self::configuration()}), and optionally its translated copy
 * ({@see self::translated_copy()}). Resolution rules live in
 * {@see FeatureFlags}; nothing is cached, so every call reads the current
 * constants, option, and filters.
 *
 * `registry()` and `configuration()` must stay free of translation calls so
 * `is_enabled()` is safe before `init`. `translated_copy()` runs only when a
 * settings snapshot is requested, after `init`, and keeps literal `__()` calls
 * with the plugin's own textdomain so string extraction finds them.
 */
abstract class FeatureRegistry {

	/**
	 * Canonical feature registry: `key => array( label, description, default,
	 * always_on? )`, with untranslated label and description.
	 *
	 * @return array<string,array>
	 */
	abstract public static function registry();

	/**
	 * Plugin identifiers for the shared resolver.
	 *
	 * @return array{option:string,constant_prefix:string,master_constant:string,filter:string}
	 */
	abstract protected static function configuration();

	/**
	 * Translated label and description by feature key, using literal `__()`
	 * calls. Rows without an entry fall back to the registry's own copy.
	 *
	 * @return array<string,array{label?:string,description?:string}>
	 */
	protected static function translated_copy() {
		return array();
	}

	/**
	 * Resolve whether a feature is enabled. Unknown keys resolve to false.
	 *
	 * @param string $key Feature key.
	 * @return bool
	 */
	public static function is_enabled( $key ) {
		return self::flags()->is_enabled( $key );
	}

	/**
	 * Whether the resolved value is forced (always-on, a per-feature constant,
	 * or the master switch), so the Settings UI renders the toggle disabled and
	 * the sanitizer keeps the stored value.
	 *
	 * @param string $key Feature key.
	 * @return bool
	 */
	public static function is_forced( $key ) {
		return self::flags()->is_forced( $key );
	}

	/**
	 * Sanitize an option payload to the known, unforced keys. Forced keys and
	 * keys omitted from the payload keep their stored value.
	 *
	 * @param mixed $value Raw option value.
	 * @return array<string,bool>
	 */
	public static function sanitize_option( $value ) {
		return self::flags()->sanitize_option( $value );
	}

	/**
	 * Settings UI snapshot with the plugin's translated copy.
	 *
	 * @param bool $include_central Whether every row carries a Boolean `central` field.
	 * @return array<string,array>
	 */
	protected static function snapshot( $include_central = false ) {
		return self::flags()->settings_snapshot( static::translated_copy(), $include_central );
	}

	/**
	 * Path for wp_set_script_translations() under a plugin directory when the
	 * bundled-translations opt-in is on, otherwise null so core resolves JSON
	 * from the WordPress.org language-pack location.
	 *
	 * @param string $plugin_dir Plugin directory, with trailing slash.
	 * @return string|null
	 */
	protected static function bundled_languages_path( $plugin_dir ) {
		return static::is_enabled( 'bundled-translations' )
			? $plugin_dir . 'build/languages'
			: null;
	}

	/**
	 * Shared resolver configured for the extending plugin.
	 *
	 * @return FeatureFlags
	 */
	private static function flags() {
		$config = static::configuration();

		return new FeatureFlags(
			static::registry(),
			$config['option'],
			$config['constant_prefix'],
			$config['master_constant'],
			$config['filter']
		);
	}
}
