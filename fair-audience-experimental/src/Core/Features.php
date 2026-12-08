<?php
/**
 * Feature flag registry for Fair Audience Experimental.
 *
 * Manages the nine advanced bundles carried by this companion: fees,
 * polls, Instagram, groups, messaging, timeline, import, invitations,
 * manage-event-ext. All default to true — installing this plugin signals
 * intent to use the full internal feature set.
 *
 * Resolution for is_enabled(), implemented by
 * {@see \FairEventsShared\FeatureFlags}:
 *
 *   1. Per-feature constant `FAIR_AUDIENCE_EXPERIMENTAL_FEATURE_<UPPER>` (true/false) wins outright;
 *      the filter is not applied.
 *   2. Master switch `FAIR_AUDIENCE_EXPERIMENTAL_INTERNAL` (strictly true) → enabled; otherwise
 *      the stored option `fair_audience_experimental_features` ([ key => bool ]) from the
 *      Settings UI, then the hardcoded default in the registry below.
 *   3. `fair_audience_experimental_feature_enabled` filter receives the step-2 result and has the
 *      last word — it can override the master switch, although
 *      is_forced() still reports the key as forced.
 *
 * @package FairAudienceExperimental
 */

namespace FairAudienceExperimental\Core;

use FairEventsShared\FeatureRegistry;

defined( 'WPINC' ) || die;

/**
 * Feature flag registry for experimental bundles.
 */
class Features extends FeatureRegistry {

	/**
	 * Option key holding user-toggled feature state.
	 */
	public const OPTION = 'fair_audience_experimental_features';

	/**
	 * Master switch constant.
	 */
	public const MASTER_CONSTANT = 'FAIR_AUDIENCE_EXPERIMENTAL_INTERNAL';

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
			'fees'             => array(
				'label'       => 'Fees',
				'description' => 'Event fees, fee payments, fee audit log.',
				'default'     => true,
			),
			'polls'            => array(
				'label'       => 'Polls',
				'description' => 'Attendee polls and responses.',
				'default'     => true,
			),
			'instagram'        => array(
				'label'       => 'Instagram',
				'description' => 'Instagram post import and scheduled posting.',
				'default'     => true,
			),
			'groups'           => array(
				'label'       => 'Groups',
				'description' => 'Participant groups.',
				'default'     => true,
			),
			'messaging'        => array(
				'label'       => 'Messaging',
				'description' => 'Custom mail to the whole audience, extra messages, scheduled messages.',
				'default'     => true,
			),
			'timeline'         => array(
				'label'       => 'Timeline',
				'description' => 'Participant activity timeline.',
				'default'     => true,
			),
			'import'           => array(
				'label'       => 'Import',
				'description' => 'Bulk participant import.',
				'default'     => true,
			),
			'invitations'      => array(
				'label'       => 'Invitations',
				'description' => 'Event invitations, consumed by fair-events-experimental ticketing.',
				'default'     => true,
			),
			'manage-event-ext' => array(
				'label'       => 'Manage-event extensions',
				'description' => 'The Mailings tab in the manage-event admin UI.',
				'default'     => true,
			),
		);
	}

	/**
	 * Option, constant, and filter names for the shared resolver.
	 *
	 * @return array{option:string,constant_prefix:string,master_constant:string,filter:string}
	 */
	protected static function configuration() {
		return array(
			'option'          => self::OPTION,
			'constant_prefix' => 'FAIR_AUDIENCE_EXPERIMENTAL_FEATURE_',
			'master_constant' => self::MASTER_CONSTANT,
			'filter'          => 'fair_audience_experimental_feature_enabled',
		);
	}

	/**
	 * Translated copy, with literal calls so string extraction finds it. Runs
	 * only for a settings snapshot, after `init`.
	 *
	 * @return array<string,array{label:string,description:string}>
	 */
	protected static function translated_copy() {
		return array(
			'fees'             => array(
				'label'       => __( 'Fees', 'fair-audience-experimental' ),
				'description' => __( 'Event fees, fee payments, fee audit log.', 'fair-audience-experimental' ),
			),
			'polls'            => array(
				'label'       => __( 'Polls', 'fair-audience-experimental' ),
				'description' => __( 'Attendee polls and responses.', 'fair-audience-experimental' ),
			),
			'instagram'        => array(
				'label'       => __( 'Instagram', 'fair-audience-experimental' ),
				'description' => __( 'Instagram post import and scheduled posting.', 'fair-audience-experimental' ),
			),
			'groups'           => array(
				'label'       => __( 'Groups', 'fair-audience-experimental' ),
				'description' => __( 'Participant groups.', 'fair-audience-experimental' ),
			),
			'messaging'        => array(
				'label'       => __( 'Messaging', 'fair-audience-experimental' ),
				'description' => __( 'Custom mail to the whole audience, extra messages, scheduled messages.', 'fair-audience-experimental' ),
			),
			'timeline'         => array(
				'label'       => __( 'Timeline', 'fair-audience-experimental' ),
				'description' => __( 'Participant activity timeline.', 'fair-audience-experimental' ),
			),
			'import'           => array(
				'label'       => __( 'Import', 'fair-audience-experimental' ),
				'description' => __( 'Bulk participant import.', 'fair-audience-experimental' ),
			),
			'invitations'      => array(
				'label'       => __( 'Invitations', 'fair-audience-experimental' ),
				'description' => __( 'Event invitations, consumed by fair-events-experimental ticketing.', 'fair-audience-experimental' ),
			),
			'manage-event-ext' => array(
				'label'       => __( 'Manage-event extensions', 'fair-audience-experimental' ),
				'description' => __( 'The Mailings tab in the manage-event admin UI.', 'fair-audience-experimental' ),
			),
		);
	}

	/**
	 * Full snapshot for the Settings UI.
	 *
	 * @return array<string,array>
	 */
	public static function all() {
		return self::snapshot();
	}

	/**
	 * Bundled translations path. This companion is never distributed on
	 * WordPress.org, so it always loads the .mo/.json files it ships instead
	 * of waiting on a language pack that will never exist.
	 *
	 * @return string
	 */
	public static function script_translations_path() {
		return FAIR_AUDIENCE_EXPERIMENTAL_PLUGIN_DIR . 'build/languages';
	}
}
