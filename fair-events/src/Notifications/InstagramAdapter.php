<?php
/**
 * Bridge to Fair Events Experimental's Instagram posting.
 *
 * @package FairEvents
 */

namespace FairEvents\Notifications;

defined( 'WPINC' ) || die;

/**
 * Finds the Instagram posting Fair Events Experimental provides.
 *
 * Settings, schedules, duplicate prevention and history stay in this plugin.
 * Drawing the image, writing the caption, storing the image and calling
 * Instagram belong to Fair Events Experimental, with its Instagram
 * connection. Without it (inactive, outdated, or its Instagram feature off)
 * Instagram notifications keep their settings and are paused.
 */
class InstagramAdapter {
	public const API         = '\FairEventsExperimental\Instagram\EventListPosts';
	public const API_VERSION = 1;

	/**
	 * Companion composition version that accepts a custom image heading,
	 * caption text and the caption's event-list switch.
	 */
	public const COMPOSITION_VERSION = 1;

	/**
	 * Companion Story version that can compose and create Stories.
	 */
	public const STORY_VERSION = 1;

	public const ACTIVE      = 'active';
	public const INACTIVE    = 'experimental_inactive';
	public const OUTDATED    = 'experimental_outdated';
	public const UNAVAILABLE = 'instagram_unavailable';

	/**
	 * Whether Instagram posting can be used on this request, and if not, why.
	 *
	 * @return string One of the constants.
	 */
	public function availability() {
		$api = self::API;
		if ( ! defined( 'FAIR_EVENTS_EXPERIMENTAL_VERSION' ) ) {
			return self::INACTIVE;
		}
		if ( ! class_exists( $api ) || ! defined( $api . '::VERSION' ) || (int) $api::VERSION < self::API_VERSION ) {
			return self::OUTDATED;
		}
		return $api::available() ? self::ACTIVE : self::UNAVAILABLE;
	}

	/**
	 * Administrator-facing explanation of an availability.
	 *
	 * @param string $availability From {@see self::availability()}.
	 * @return string '' when active.
	 */
	public function message( $availability ) {
		switch ( $availability ) {
			case self::INACTIVE:
				return __( 'Instagram posts are paused because Fair Events Experimental is not active. It provides the Instagram connection and draws the posts. The settings are kept, and posting resumes with the next scheduled week once it is active again.', 'fair-events' );
			case self::OUTDATED:
				return __( 'Instagram posts need a newer Fair Events Experimental. Update it to manage and send them. The settings are kept.', 'fair-events' );
			case self::UNAVAILABLE:
				$api = self::API;
				return (string) $api::unavailable_message();
			default:
				return '';
		}
	}

	/**
	 * The posting API, or null when it cannot be used now.
	 *
	 * @return object|null
	 */
	public function posts() {
		if ( self::ACTIVE !== $this->availability() ) {
			return null;
		}
		$api = self::API;
		return new $api();
	}

	/**
	 * Whether the companion can compose a post with custom heading and caption.
	 *
	 * @return bool
	 */
	public function supports_custom_content() {
		$api = self::API;
		return class_exists( $api )
			&& defined( $api . '::COMPOSITION_VERSION' )
			&& (int) $api::COMPOSITION_VERSION >= self::COMPOSITION_VERSION;
	}

	/**
	 * Administrator-facing note for a companion that cannot compose custom content.
	 *
	 * @return string
	 */
	public function custom_content_message() {
		return __( 'Custom image headings and captions need a newer Fair Events Experimental. Update it to edit them. Saved customizations are kept, and previews and new posts for a customized configuration are paused until it is updated.', 'fair-events' );
	}

	/**
	 * Whether the companion can compose and create Stories.
	 *
	 * @return bool
	 */
	public function supports_story() {
		$api = self::API;
		return class_exists( $api )
			&& defined( $api . '::STORY_VERSION' )
			&& (int) $api::STORY_VERSION >= self::STORY_VERSION
			&& method_exists( $api, 'compose_story' )
			&& method_exists( $api, 'create_story_container' );
	}

	/**
	 * Administrator-facing note for a companion that cannot publish Stories.
	 *
	 * @return string
	 */
	public function story_message() {
		return __( 'Instagram Stories need a newer Fair Events Experimental. Update it to preview and publish them. The settings are kept, and new Stories are paused until it is updated.', 'fair-events' );
	}

	/**
	 * Compose a configuration's post from its summary and settings.
	 *
	 * Default configurations use the original composition, so they work with
	 * any companion. Customized ones need {@see self::supports_custom_content()}.
	 *
	 * @param object $posts    Posting API from {@see self::posts()}.
	 * @param array  $summary  Summary from SummaryBuilder.
	 * @param array  $settings Normalized Instagram settings.
	 * @return array|\WP_Error
	 */
	public function compose( $posts, array $summary, array $settings ) {
		if ( InstagramSettings::FORMAT_STORY === ( $settings['format'] ?? '' ) ) {
			if ( ! $this->supports_story() || ! method_exists( $posts, 'compose_story' ) ) {
				return new \WP_Error( 'instagram_story_unsupported', $this->story_message() );
			}
			return $posts->compose_story( $summary, array( 'image_heading' => $settings['image_heading'] ) );
		}
		if ( ! InstagramSettings::is_customized( $settings ) ) {
			return $posts->compose( $summary );
		}
		if ( ! $this->supports_custom_content() || ! method_exists( $posts, 'compose_custom' ) ) {
			return new \WP_Error( 'instagram_custom_content_unsupported', $this->custom_content_message() );
		}
		return $posts->compose_custom(
			$summary,
			array(
				'image_heading'                 => $settings['image_heading'],
				'caption_text'                  => $settings['caption_text'],
				'include_event_list_in_caption' => $settings['include_event_list_in_caption'],
			)
		);
	}
}
