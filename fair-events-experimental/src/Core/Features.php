<?php
/**
 * Feature flag registry for Fair Events Experimental.
 *
 * Manages the advanced bundles moved out of fair-events:
 * sources, ticketing extensions, mailings, Meta conversions, organizers,
 * the Instagram connection, the WhatsApp connection, team members, event
 * images, marketing assets and marketing tasks.
 * Existing internal bundles default on; processing integrations that
 * require explicit consent and credentials, and multiple organizers, default
 * off.
 *
 * Resolution for is_enabled(), implemented by
 * {@see \FairEventsShared\FeatureFlags}:
 *
 *   1. Per-feature constant `FAIR_EVENTS_EXPERIMENTAL_FEATURE_<UPPER>` (true/false) wins outright;
 *      the filter is not applied.
 *   2. Master switch `FAIR_EVENTS_EXPERIMENTAL_INTERNAL` (strictly true) → enabled; otherwise
 *      the stored option `fair_events_experimental_features` ([ key => bool ]) from the
 *      Settings UI, then the hardcoded default in the registry below.
 *   3. `fair_events_experimental_feature_enabled` filter receives the step-2 result and has the
 *      last word — it can override the master switch, although
 *      is_forced() still reports the key as forced.
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\Core;

use FairEventsShared\FeatureFlags;

defined( 'WPINC' ) || die;

/**
 * Feature flag registry for experimental bundles.
 */
class Features {

	/**
	 * Option key holding user-toggled feature state.
	 */
	public const OPTION = 'fair_events_experimental_features';

	/**
	 * Master switch constant.
	 */
	public const MASTER_CONSTANT = 'FAIR_EVENTS_EXPERIMENTAL_INTERNAL';

	/**
	 * Canonical bundle registry.
	 *
	 * Labels are intentionally untranslated here; translation is applied in
	 * {@see self::all()} which only runs in admin REST contexts.
	 *
	 * @return array<string,array{label:string,description:string,default:bool,always_on?:bool}>
	 */
	public static function registry() {
		return array(
			'sources'          => array(
				'label'       => 'Event feeds',
				'description' => 'Event feeds with iCal/JSON output, external calendar imports, Facebook import, event proposals.',
				'default'     => true,
			),
			'ticketing'        => array(
				'label'       => 'Ticketing extensions',
				'description' => 'Group pricing and group permission rules for tickets. Requires Ticketing in the Fair Events features and Fair Audience. Turning this off keeps base ticketing and stored rules.',
				'default'     => true,
			),
			'mailings'         => array(
				'label'       => 'Mailings',
				'description' => 'Scheduled email mailings for event attendees. Requires fair-audience.',
				'default'     => true,
			),
			'meta-conversions' => array(
				'label'       => 'Meta Conversions',
				'description' => 'Consent-gated server-side Meta measurement of event-button clicks, checkouts and purchases. Requires explicit credentials; checkout and purchase measurement also requires Fair Payments Connector.',
				'default'     => false,
			),
			'organizers'       => array(
				'label'       => 'Organizers',
				'description' => 'Manage additional organizers, each with its own identity and private notification addresses, next to the sitewide organizer. Turning this off keeps every organizer.',
				'default'     => false,
			),
			'instagram'        => array(
				'label'       => 'Instagram',
				'description' => 'Connect an Instagram professional account in Fair Events → Instagram. Turning this off keeps the stored connection; Fair Audience then manages it again.',
				'default'     => false,
			),
			'whatsapp'         => array(
				'label'       => 'WhatsApp',
				'description' => 'Connect a WhatsApp Business account in Fair Events → WhatsApp and send test templates. Turning this off keeps the saved connection, credentials and delivery history.',
				'default'     => false,
			),
			'team-members'     => array(
				'label'       => 'Team members',
				'description' => 'Keep a sitewide directory of team members in Fair Events → Team members and add them to events. Contact details stay private to administrators. Turning this off keeps every profile and event team.',
				'default'     => false,
			),
			'event-images'     => array(
				'label'       => 'Event images',
				'description' => 'Ordered images for an event and its programme items, each with an optional circle marking what matters when the image is cropped. Turning this off hides the event and programme item photos in Manage Event and their API and keeps every saved image link.',
				'default'     => false,
			),
			'marketing-assets' => array(
				'label'       => 'Marketing assets',
				'description' => 'Text and PNG/JPEG images for promoting each event date, managed in the Marketing tab of Manage Event and through an authenticated API, and shared on a public page for each date that anyone can open without an account. Images are ordinary Media Library files: anyone with an image\'s link can open it. While on, users who can upload media can also upload static SVG files, checked for unsafe content, to the Media Library. Turning this off hides the tab, the public pages and their APIs and keeps every asset; it does not remove images or their links.',
				'default'     => false,
			),
			'marketing-tasks'  => array(
				'label'       => 'Marketing tasks',
				'description' => 'Dated marketing tasks, such as sharing the weekly summary in WhatsApp groups or posting a WhatsApp Status or Instagram post, each assigned to one team member. Organizers manage them in Marketing → Marketing Tasks, or in Fair Events → Marketing Tasks while Marketing assets is off; assignees sign in to see their own tasks on a private page. Saving a task sends no messages and publishes nothing. Requires Team members. Turning this off hides the screens and their APIs and keeps every task.',
				'default'     => false,
			),
		);
	}

	/**
	 * Resolve whether a feature bundle is enabled.
	 *
	 * @param string $key Bundle key from registry().
	 * @return bool
	 */
	public static function is_enabled( $key ) {
		return self::flags()->is_enabled( $key );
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
		return self::flags()->is_forced( $key );
	}

	/**
	 * Full snapshot for the Settings UI.
	 *
	 * @return array<string,array{label:string,description:string,default:bool,always_on:bool,enabled:bool,forced:bool}>
	 */
	public static function all() {
		$translated = array(
			'sources'          => array(
				'label'       => __( 'Event feeds', 'fair-events-experimental' ),
				'description' => __( 'Event feeds with iCal/JSON output, external calendar imports, Facebook import, event proposals.', 'fair-events-experimental' ),
			),
			'ticketing'        => array(
				'label'       => __( 'Ticketing extensions', 'fair-events-experimental' ),
				'description' => __( 'Group pricing and group permission rules for tickets. Requires Ticketing in the Fair Events features and Fair Audience. Turning this off keeps base ticketing and stored rules.', 'fair-events-experimental' ),
			),
			'mailings'         => array(
				'label'       => __( 'Mailings', 'fair-events-experimental' ),
				'description' => __( 'Scheduled email mailings for event attendees. Requires fair-audience.', 'fair-events-experimental' ),
			),
			'meta-conversions' => array(
				'label'       => __( 'Meta Conversions', 'fair-events-experimental' ),
				'description' => __( 'Consent-gated server-side Meta measurement of event-button clicks, checkouts and purchases. Requires explicit credentials; checkout and purchase measurement also requires Fair Payments Connector.', 'fair-events-experimental' ),
			),
			'organizers'       => array(
				'label'       => __( 'Organizers', 'fair-events-experimental' ),
				'description' => __( 'Manage additional organizers, each with its own identity and private notification addresses, next to the sitewide organizer. Turning this off keeps every organizer.', 'fair-events-experimental' ),
			),
			'instagram'        => array(
				'label'       => __( 'Instagram', 'fair-events-experimental' ),
				'description' => __( 'Connect an Instagram professional account in Fair Events → Instagram. Turning this off keeps the stored connection; Fair Audience then manages it again.', 'fair-events-experimental' ),
			),
			'whatsapp'         => array(
				'label'       => __( 'WhatsApp', 'fair-events-experimental' ),
				'description' => __( 'Connect a WhatsApp Business account in Fair Events → WhatsApp and send test templates. Turning this off keeps the saved connection, credentials and delivery history.', 'fair-events-experimental' ),
			),
			'team-members'     => array(
				'label'       => __( 'Team members', 'fair-events-experimental' ),
				'description' => __( 'Keep a sitewide directory of team members in Fair Events → Team members and add them to events. Contact details stay private to administrators. Turning this off keeps every profile and event team.', 'fair-events-experimental' ),
			),
			'event-images'     => array(
				'label'       => __( 'Event images', 'fair-events-experimental' ),
				'description' => __( 'Ordered images for an event and its programme items, each with an optional circle marking what matters when the image is cropped. Turning this off hides the event and programme item photos in Manage Event and their API and keeps every saved image link.', 'fair-events-experimental' ),
			),
			'marketing-assets' => array(
				'label'       => __( 'Marketing assets', 'fair-events-experimental' ),
				'description' => __( 'Text and PNG/JPEG images for promoting each event date, managed in the Marketing tab of Manage Event and through an authenticated API, and shared on a public page for each date that anyone can open without an account. Images are ordinary Media Library files: anyone with an image\'s link can open it. While on, users who can upload media can also upload static SVG files, checked for unsafe content, to the Media Library. Turning this off hides the tab, the public pages and their APIs and keeps every asset; it does not remove images or their links.', 'fair-events-experimental' ),
			),
			'marketing-tasks'  => array(
				'label'       => __( 'Marketing tasks', 'fair-events-experimental' ),
				'description' => __( 'Dated marketing tasks, such as sharing the weekly summary in WhatsApp groups or posting a WhatsApp Status or Instagram post, each assigned to one team member. Organizers manage them in Marketing → Marketing Tasks, or in Fair Events → Marketing Tasks while Marketing assets is off; assignees sign in to see their own tasks on a private page. Saving a task sends no messages and publishes nothing. Requires Team members. Turning this off hides the screens and their APIs and keeps every task.', 'fair-events-experimental' ),
			),
		);

		return self::flags()->settings_snapshot( $translated );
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
		return self::flags()->sanitize_option( $value );
	}

	/**
	 * Bundled translations path. This companion is never distributed on
	 * WordPress.org, so it always loads the .mo/.json files it ships instead
	 * of waiting on a language pack that will never exist.
	 *
	 * @return string
	 */
	public static function script_translations_path() {
		return FAIR_EVENTS_EXPERIMENTAL_PLUGIN_DIR . 'build/languages';
	}

	/**
	 * Shared resolver configured with this plugin's registry, option,
	 * constants, and filter. Built per call so nothing is cached.
	 *
	 * @return FeatureFlags
	 */
	private static function flags() {
		return new FeatureFlags(
			self::registry(),
			self::OPTION,
			'FAIR_EVENTS_EXPERIMENTAL_FEATURE_',
			self::MASTER_CONSTANT,
			'fair_events_experimental_feature_enabled'
		);
	}
}
