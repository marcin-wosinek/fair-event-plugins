<?php
/**
 * Linked event article sections for campaign facts (#2552).
 *
 * @package FairEvents
 */

namespace FairEvents\Services;

defined( 'WPINC' ) || die;

use FairEvents\Models\EventDates;
use FairEvents\Models\ScheduleItem;
use WP_Error;

/**
 * Reads the Group blocks of an event's articles that editors linked to one
 * of the event's schedule items or team members (Fair Events Experimental,
 * #2507), with the plain text of each one, for the `linkedSections` of the
 * campaign-facts responses.
 *
 * Each entry is `{ sourcePostId, targetId, text }`, where `targetId` is
 * `schedule-item:<id>` or `team-member:<id>`; the source post and the typed
 * target together identify a section. Entries come in article order (see
 * EventDates::get_article_ids_checked()), then document order.
 *
 * Every read parses the saved post content, so edits, relinks, cleared
 * links, deleted schedule items and changed team assignments show on the
 * next read. Nothing is rendered: no block, shortcode or synced pattern
 * runs. Text comes only from static editorial blocks (TEXT_BLOCKS), inside
 * known layout containers (CONTAINERS); any other block contributes
 * nothing, and neither does anything inside it.
 *
 * A link counts only when it names the event's series and a current
 * target. Per article, the first eligible Group linking a target is its
 * section; separate articles each keep their own. A section without text
 * is left out.
 *
 * Team targets come from the optional `fair_events_campaign_linked_section_team_members`
 * provider (null, int $owner_id): the member IDs currently assigned to the
 * event, null while team members are unavailable (no team targets then),
 * or a WP_Error for a failed read.
 */
class CampaignLinkedSections {

	/**
	 * Group attribute holding the link: `{ eventId, type, id, publicAssociation? }`.
	 */
	const ATTRIBUTE = 'fairEventsExperimentalEventLink';

	const TYPE_SCHEDULE = 'schedule';
	const TYPE_TEAM     = 'team';

	/**
	 * Blocks whose own saved HTML is editorial text.
	 */
	const TEXT_BLOCKS = array(
		'core/paragraph',
		'core/heading',
		'core/list-item',
		'core/quote',
		'core/pullquote',
		'core/preformatted',
		'core/verse',
	);

	/**
	 * Blocks whose inner blocks are read.
	 */
	const CONTAINERS = array(
		'core/group',
		'core/columns',
		'core/column',
		'core/list',
		'core/list-item',
		'core/quote',
	);

	/**
	 * Post statuses never read.
	 */
	const SKIPPED_STATUSES = array( 'trash', 'auto-draft', 'inherit' );

	/**
	 * Read the linked sections of an event date's articles.
	 *
	 * @param EventDates $event_date Selected occurrence (a series is read through its master).
	 * @param array      $options    Read options. `public` (bool): a public read, with only
	 *                               published, publicly viewable articles without a password,
	 *                               regardless of the caller, schedule items only while the
	 *                               schedule is enabled, and team members only on Groups that
	 *                               allow the public association. `schedule_item_ids` (int[]):
	 *                               the schedule item IDs already read for this occurrence.
	 * @return array[]|WP_Error Sections, or an error for a failed read.
	 */
	public static function read( EventDates $event_date, array $options = array() ) {
		$is_public = ! empty( $options['public'] );
		$owner_id  = EventSchedule::config_event_date_id( $event_date );

		$article_ids = $event_date->get_article_ids_checked();
		if ( is_wp_error( $article_ids ) ) {
			return $article_ids;
		}

		$candidates = array();
		foreach ( $article_ids as $post_id ) {
			$post = get_post( $post_id );
			if ( ! $post || ! self::readable( $post, $is_public ) ) {
				continue;
			}

			foreach ( self::linked_groups( parse_blocks( (string) $post->post_content ), $owner_id ) as $group ) {
				$candidates[] = array_merge( $group, array( 'post_id' => (int) $post->ID ) );
			}
		}

		if ( ! $candidates ) {
			return array();
		}

		$eligible = self::eligible_targets( $owner_id, $is_public, $options['schedule_item_ids'] ?? null );
		if ( is_wp_error( $eligible ) ) {
			return $eligible;
		}

		return self::sections( $candidates, $eligible, $is_public );
	}

	/**
	 * Whether an article may be read: on a public read, a published,
	 * publicly viewable post without a password; otherwise also any post
	 * the current user can edit.
	 *
	 * @param \WP_Post $post   Article.
	 * @param bool     $is_public Public read.
	 * @return bool
	 */
	private static function readable( $post, $is_public ) {
		if ( in_array( $post->post_status, self::SKIPPED_STATUSES, true ) ) {
			return false;
		}

		$publicly_readable = 'publish' === $post->post_status
			&& is_post_publicly_viewable( $post )
			&& '' === (string) $post->post_password;

		if ( $is_public || $publicly_readable ) {
			return $publicly_readable;
		}

		return current_user_can( 'edit_post', $post->ID );
	}

	/**
	 * The Groups of a block tree linked to the event, in document order,
	 * nested Groups included.
	 *
	 * @param array[] $blocks   Parsed blocks.
	 * @param int     $owner_id Event date that owns the event's links.
	 * @return array[] `{ type, id, public, block }` per linked Group.
	 */
	public static function linked_groups( array $blocks, $owner_id ) {
		$groups = array();

		foreach ( $blocks as $block ) {
			if ( 'core/group' === ( $block['blockName'] ?? null ) ) {
				$link = self::link( $block['attrs'][ self::ATTRIBUTE ] ?? null, $owner_id );
				if ( $link ) {
					$groups[] = array_merge( $link, array( 'block' => $block ) );
				}
			}

			if ( ! empty( $block['innerBlocks'] ) && is_array( $block['innerBlocks'] ) ) {
				$groups = array_merge( $groups, self::linked_groups( $block['innerBlocks'], $owner_id ) );
			}
		}

		return $groups;
	}

	/**
	 * A stored link to the event, or null when it is malformed or names
	 * another event.
	 *
	 * @param mixed $value    Attribute value.
	 * @param int   $owner_id Event date that owns the event's links.
	 * @return array{type: string, id: int, public: bool}|null
	 */
	public static function link( $value, $owner_id ) {
		if ( ! is_array( $value ) ) {
			return null;
		}

		$event_id = self::positive_int( $value['eventId'] ?? null );
		$id       = self::positive_int( $value['id'] ?? null );
		$type     = $value['type'] ?? null;

		if ( (int) $owner_id !== $event_id || null === $id || ! in_array( $type, array( self::TYPE_SCHEDULE, self::TYPE_TEAM ), true ) ) {
			return null;
		}

		return array(
			'type'   => $type,
			'id'     => $id,
			'public' => true === ( $value['publicAssociation'] ?? null ),
		);
	}

	/**
	 * The targets a link may name now.
	 *
	 * @param int        $owner_id          Event date that owns the schedule and team.
	 * @param bool       $is_public         Public read.
	 * @param int[]|null $schedule_item_ids Schedule item IDs already read, or null.
	 * @return array{schedule: array<int, true>, team: array<int, true>}|WP_Error
	 */
	private static function eligible_targets( $owner_id, $is_public, $schedule_item_ids ) {
		global $wpdb;

		if ( null === $schedule_item_ids ) {
			$schedule_item_ids = array();
			$enabled           = ! $is_public || EventSchedule::is_enabled( $owner_id );
			if ( '' !== $wpdb->last_error ) {
				return self::source_unavailable();
			}

			if ( $enabled ) {
				$schedule_item_ids = wp_list_pluck( ScheduleItem::get_all_by_event_date_id( $owner_id ), 'id' );
				if ( '' !== $wpdb->last_error ) {
					return self::source_unavailable();
				}
			}
		}

		/**
		 * Filters the team members a linked section may name: the members
		 * currently assigned to the event (#2552).
		 *
		 * @param int[]|null|WP_Error $member_ids Member IDs; null while team members are unavailable.
		 * @param int                 $owner_id   Event date that owns the team.
		 */
		$member_ids = apply_filters( 'fair_events_campaign_linked_section_team_members', null, (int) $owner_id );
		if ( is_wp_error( $member_ids ) ) {
			return $member_ids;
		}

		return array(
			'schedule' => array_fill_keys( array_map( 'intval', (array) $schedule_item_ids ), true ),
			'team'     => array_fill_keys( array_map( 'intval', (array) $member_ids ), true ),
		);
	}

	/**
	 * The sections of the eligible linked Groups.
	 *
	 * @param array[] $candidates `{ type, id, public, block, post_id }` in article, then document order.
	 * @param array   $eligible   From eligible_targets().
	 * @param bool    $is_public     Public read.
	 * @return array[]
	 */
	public static function sections( array $candidates, array $eligible, $is_public ) {
		$claimed  = array();
		$sections = array();

		foreach ( $candidates as $candidate ) {
			if ( ! isset( $eligible[ $candidate['type'] ][ $candidate['id'] ] )
				|| ( $is_public && self::TYPE_TEAM === $candidate['type'] && ! $candidate['public'] )
			) {
				continue;
			}

			$target_id = ( self::TYPE_TEAM === $candidate['type'] ? 'team-member:' : 'schedule-item:' ) . $candidate['id'];
			$claim     = $candidate['post_id'] . '|' . $target_id;
			if ( isset( $claimed[ $claim ] ) ) {
				continue;
			}
			$claimed[ $claim ] = true;

			$text = self::text( $candidate['block'] );
			if ( '' === $text ) {
				continue;
			}

			$sections[] = array(
				'sourcePostId' => $candidate['post_id'],
				'targetId'     => $target_id,
				'text'         => $text,
			);
		}

		return $sections;
	}

	/**
	 * The plain text of a block: its supported blocks' text, one paragraph
	 * per block, with list items on their own lines.
	 *
	 * @param array $block Parsed block.
	 * @return string
	 */
	public static function text( array $block ) {
		return implode( "\n\n", self::chunks( $block ) );
	}

	/**
	 * The text chunks of a block, in document order.
	 *
	 * @param array $block Parsed block.
	 * @return string[]
	 */
	private static function chunks( array $block ) {
		$name         = $block['blockName'] ?? null;
		$is_text      = in_array( $name, self::TEXT_BLOCKS, true );
		$is_container = in_array( $name, self::CONTAINERS, true );

		if ( ! $is_text && ! $is_container ) {
			return array();
		}

		$inner  = is_array( $block['innerBlocks'] ?? null ) ? array_values( $block['innerBlocks'] ) : array();
		$chunks = array();
		$html   = '';
		$next   = 0;

		foreach ( (array) ( $block['innerContent'] ?? array() ) as $part ) {
			if ( is_string( $part ) ) {
				$html .= $is_text ? $part : '';
				continue;
			}

			$chunks = self::add_chunk( $chunks, $html );
			$html   = '';
			if ( $is_container && isset( $inner[ $next ] ) ) {
				$chunks = array_merge( $chunks, self::chunks( $inner[ $next ] ) );
			}
			++$next;
		}
		$chunks = self::add_chunk( $chunks, $html );

		if ( 'core/list' === $name ) {
			return $chunks ? array( implode( "\n", $chunks ) ) : array();
		}

		return $chunks;
	}

	/**
	 * Add the plain text of an HTML fragment, when it has any.
	 *
	 * @param string[] $chunks Chunks so far.
	 * @param string   $html   Saved HTML.
	 * @return string[]
	 */
	private static function add_chunk( array $chunks, $html ) {
		$text = self::plain_text( $html );
		if ( '' !== $text ) {
			$chunks[] = $text;
		}
		return $chunks;
	}

	/**
	 * Saved HTML as plain text: tags removed (script and style with their
	 * content), entities decoded, line breaks kept and runs of spaces
	 * collapsed.
	 *
	 * @param string $html Saved HTML.
	 * @return string
	 */
	public static function plain_text( $html ) {
		$html = preg_replace( '#<(script|style)\b[^>]*>.*?</\1\s*>#is', '', (string) $html );
		$html = preg_replace( '#<br\s*/?>#i', "\n", (string) $html );
		$text = html_entity_decode( wp_strip_all_tags( (string) $html ), ENT_QUOTES | ENT_HTML5, 'UTF-8' );

		$lines = array();
		foreach ( preg_split( '/\R/u', $text ) as $line ) {
			$line = trim( (string) preg_replace( '/[\s\x{00A0}]+/u', ' ', $line ) );
			if ( '' !== $line ) {
				$lines[] = $line;
			}
		}

		return implode( "\n", $lines );
	}

	/**
	 * A positive integer, or null.
	 *
	 * @param mixed $value Value.
	 * @return int|null
	 */
	private static function positive_int( $value ) {
		if ( is_int( $value ) ) {
			return $value > 0 ? $value : null;
		}

		if ( is_string( $value ) && preg_match( '/^[1-9]\d*$/', $value ) ) {
			return (int) $value;
		}

		return null;
	}

	/**
	 * Error for a failed source query.
	 *
	 * @return WP_Error
	 */
	private static function source_unavailable() {
		return new WP_Error(
			'fair_events_source_unavailable',
			__( 'Event data could not be read.', 'fair-events' ),
			array( 'status' => 500 )
		);
	}
}
