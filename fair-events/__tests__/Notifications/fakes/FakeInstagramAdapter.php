<?php
/**
 * FakeInstagramAdapter test double.
 *
 * @package FairEvents
 */

namespace FairEvents\Tests\Notifications;

/**
 * The adapter, answering with the fake posting or as unavailable.
 */
class FakeInstagramAdapter {

	/**
	 * Posting, or null while unavailable.
	 *
	 * @var FakeInstagramPosts|null
	 */
	public $posts;

	/**
	 * Whether the companion composes custom content.
	 *
	 * @var bool
	 */
	public $supports_custom = true;

	/**
	 * Whether the companion composes Stories.
	 *
	 * @var bool
	 */
	public $supports_story = true;

	/**
	 * Constructor.
	 *
	 * @param FakeInstagramPosts|null $posts Posting.
	 */
	public function __construct( $posts ) {
		$this->posts = $posts;
	}

	/**
	 * Availability.
	 *
	 * @return string
	 */
	public function availability() {
		return $this->posts ? 'active' : 'instagram_unavailable';
	}

	/**
	 * Message.
	 *
	 * @param string $availability Availability.
	 * @return string
	 */
	public function message( $availability ) {
		return 'active' === $availability ? '' : 'Turn on Instagram.';
	}

	/**
	 * Posting.
	 *
	 * @return FakeInstagramPosts|null
	 */
	public function posts() {
		return $this->posts;
	}

	/**
	 * Compose, as the adapter does: default settings use the original call.
	 *
	 * @param FakeInstagramPosts $posts    Posting.
	 * @param array              $summary  Summary.
	 * @param array              $settings Settings.
	 * @return array|\WP_Error
	 */
	public function compose( $posts, array $summary, array $settings ) {
		if ( 'story' === ( $settings['format'] ?? '' ) ) {
			if ( ! $this->supports_story ) {
				return new \WP_Error( 'instagram_story_unsupported', 'Update Fair Events Experimental.' );
			}
			return $posts->compose_story( $summary, array( 'image_heading' => $settings['image_heading'] ) );
		}
		if ( ! \FairEvents\Notifications\InstagramSettings::is_customized( $settings ) ) {
			return $posts->compose( $summary );
		}
		if ( ! $this->supports_custom ) {
			return new \WP_Error( 'instagram_custom_content_unsupported', 'Update Fair Events Experimental.' );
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
