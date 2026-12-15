<?php
/**
 * Shared bundled-translations opt-in.
 *
 * @package FairEventsShared
 */

namespace FairEventsShared;

defined( 'WPINC' ) || die;

/**
 * Registry entry and script-translation path for a plugin's
 * `bundled-translations` feature flag.
 *
 * The plugin keeps its own option, constants, and filter in the
 * {@see FeatureFlags} resolver it passes in; this class only holds the flag's
 * metadata and where shipped script translations live. With the flag off,
 * WordPress.org language packs stay in charge.
 */
class BundledTranslations {

	/**
	 * Feature key in the plugin's registry.
	 */
	public const KEY = 'bundled-translations';

	/**
	 * Registry entry for the flag: off by default, so language packs are
	 * used unless the site opts in.
	 *
	 * @return array{label:string,description:string,default:bool}
	 */
	public static function registry_entry() {
		return array(
			'label'       => 'Bundled translations',
			'description' => 'Load .mo/.json files shipped with the plugin instead of relying on WordPress.org language packs.',
			'default'     => false,
		);
	}

	/**
	 * Registry holding only the bundled-translations flag.
	 *
	 * @return array<string,array{label:string,description:string,default:bool}>
	 */
	public static function registry() {
		return array( self::KEY => self::registry_entry() );
	}

	/**
	 * Path to pass to wp_set_script_translations(): the plugin's shipped
	 * `build/languages` directory when the flag is on, otherwise null so
	 * WordPress resolves language packs.
	 *
	 * @param FeatureFlags $flags      The owning plugin's resolver.
	 * @param string       $plugin_dir The owning plugin's directory.
	 * @return string|null
	 */
	public static function script_translations_path( FeatureFlags $flags, $plugin_dir ) {
		if ( ! $flags->is_enabled( self::KEY ) ) {
			return null;
		}

		return rtrim( $plugin_dir, '/\\' ) . '/build/languages';
	}
}
