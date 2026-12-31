<?php
/**
 * Clears links to participants that no longer exist.
 *
 * @package FairEventsShared
 *
 * phpcs:disable WordPress.DB.DirectDatabaseQuery -- each owner repairs its own tables; no cache holds these rows.
 */

namespace FairEventsShared\Participants;

defined( 'WPINC' ) || die;

/**
 * Resumable repair of one owner's participant links (#2943).
 *
 * Fair Audience fires RUN_ACTION with its state once pending cleanups were
 * tried; the owner then examines a batch of its own rows in ID order. A
 * link whose participant is missing is cleared and marked; one whose
 * participant exists is marked linked. Copied names, emails and amounts are
 * never changed, and rows without a link are left alone.
 *
 * Nothing runs unless the participants can be read and there is at least
 * one: an empty or missing list says nothing about who was deleted.
 */
class LinkRepair {

	/**
	 * Action that asks every active owner to repair a batch.
	 */
	const RUN_ACTION = 'fair_participant_links_repair';

	/**
	 * Option prefix for an owner's progress, followed by its slug.
	 */
	const STATE_OPTION = 'fair_participant_link_repair_';

	/**
	 * Bumped when every site has to be examined again.
	 */
	const VERSION = 1;

	/**
	 * Rows examined per call.
	 */
	const BATCH_SIZE = 200;

	/**
	 * Examine the next batch.
	 *
	 * @param string $owner   Owner plugin slug.
	 * @param array  $context {
	 *     What Fair Audience knows.
	 *
	 *     @type string $participants_table Participants table.
	 *     @type string $epoch              Changes when Fair Audience is activated again.
	 *     @type int[]  $pending            Participants whose cleanup by this owner is pending, by owner slug.
	 * }
	 * @param int    $limit   Most rows to examine.
	 * @return string 'done', 'more' or 'unavailable'.
	 */
	public static function run( $owner, array $context, $limit = self::BATCH_SIZE ) {
		$participants = (string) ( $context['participants_table'] ?? '' );
		$pending      = $context['pending'][ $owner ] ?? null;
		$steps        = self::steps( $owner );
		if ( '' === $participants || ! is_array( $pending ) || ! $steps ) {
			return 'unavailable';
		}

		$epoch = self::VERSION . ':' . (string) ( $context['epoch'] ?? '' );
		$state = get_option( self::STATE_OPTION . $owner );
		if ( ! is_array( $state ) || ( $state['epoch'] ?? '' ) !== $epoch ) {
			$state = array(
				'epoch'   => $epoch,
				'step'    => 0,
				'cursor'  => 0,
				'done_at' => null,
			);
		}
		if ( ! empty( $state['done_at'] ) ) {
			return 'done';
		}

		if ( ! self::has_participants( $participants ) ) {
			return 'unavailable';
		}

		$left = max( 1, (int) $limit );
		while ( $left > 0 && isset( $steps[ $state['step'] ] ) ) {
			list( $table, $column, $state_column ) = $steps[ $state['step'] ];

			$ids = self::linked_ids( $table, $column, (int) $state['cursor'], $left );
			if ( null === $ids || ( $ids && ! self::repair( $table, $column, $state_column, $participants, $ids, $pending ) ) ) {
				return 'unavailable';
			}

			if ( count( $ids ) < $left ) {
				++$state['step'];
				$state['cursor'] = 0;
			} else {
				$state['cursor'] = (int) end( $ids );
			}
			$left -= count( $ids );

			if ( ! isset( $steps[ $state['step'] ] ) ) {
				$state['done_at'] = gmdate( 'Y-m-d H:i:s' );
			}
			update_option( self::STATE_OPTION . $owner, $state, false );
		}

		return empty( $state['done_at'] ) ? 'more' : 'done';
	}

	/**
	 * Examine an owner's rows again from the start. For the owner's own
	 * activation: profiles may have been deleted while it was inactive.
	 *
	 * @param string $owner Owner plugin slug.
	 * @return void
	 */
	public static function restart( $owner ) {
		delete_option( self::STATE_OPTION . $owner );
	}

	/**
	 * The owner's link columns, in the order they are examined.
	 *
	 * @param string $owner Owner plugin slug.
	 * @return array[] Table, link column and state column.
	 */
	private static function steps( $owner ) {
		global $wpdb;

		$steps = array();
		foreach ( LinkedRecords::tables( $owner ) as $name => $links ) {
			foreach ( $links as $column => $state_column ) {
				$steps[] = array( $wpdb->prefix . $name, $column, $state_column );
			}
		}
		return $steps;
	}

	/**
	 * Whether the participants can be read and there is at least one.
	 *
	 * @param string $participants Participants table.
	 * @return bool
	 */
	private static function has_participants( $participants ) {
		global $wpdb;

		$suppressed       = $wpdb->suppress_errors( true );
		$wpdb->last_error = '';
		$found            = $wpdb->get_var( $wpdb->prepare( 'SELECT id FROM %i LIMIT 1', $participants ) );
		$readable         = '' === (string) $wpdb->last_error;
		$wpdb->suppress_errors( $suppressed );

		return $readable && (int) $found > 0;
	}

	/**
	 * The next rows with a link.
	 *
	 * @param string $table  Table.
	 * @param string $column Link column.
	 * @param int    $cursor Last examined row ID.
	 * @param int    $limit  Most rows.
	 * @return int[]|null Null when the rows can't be read.
	 */
	private static function linked_ids( $table, $column, $cursor, $limit ) {
		global $wpdb;

		$wpdb->last_error = '';
		$ids              = $wpdb->get_col(
			$wpdb->prepare( 'SELECT id FROM %i WHERE id > %d AND %i IS NOT NULL ORDER BY id ASC LIMIT %d', $table, $cursor, $column, $limit )
		);

		return is_array( $ids ) && '' === (string) $wpdb->last_error ? array_map( 'intval', $ids ) : null;
	}

	/**
	 * Repair one batch. Whether a participant is missing, and that others
	 * exist, is decided by the statement that writes.
	 *
	 * @param string $table        Table.
	 * @param string $column       Link column.
	 * @param string $state_column State column.
	 * @param string $participants Participants table.
	 * @param int[]  $ids          Row IDs.
	 * @param int[]  $pending      Participants left to a pending cleanup.
	 * @return bool
	 */
	private static function repair( $table, $column, $state_column, $participants, array $ids, array $pending ) {
		global $wpdb;

		$in      = implode( ', ', array_fill( 0, count( $ids ), '%d' ) );
		$skip    = $pending ? ' AND %i NOT IN (' . implode( ', ', array_fill( 0, count( $pending ), '%d' ) ) . ')' : '';
		$skipped = $pending ? array_merge( array( $column ), array_map( 'intval', $pending ) ) : array();

		// phpcs:disable WordPress.DB.PreparedSQL, WordPress.DB.PreparedSQLPlaceholders -- $in and $skip hold placeholders only.
		$cleared = $wpdb->query(
			$wpdb->prepare(
				"UPDATE %i SET %i = %s, %i = NULL WHERE id IN ($in) AND %i IS NOT NULL
				AND EXISTS ( SELECT 1 FROM %i )
				AND NOT EXISTS ( SELECT 1 FROM %i AS p WHERE p.id = %i.%i )$skip",
				array_merge(
					array( $table, $state_column, LinkState::CLEARED, $column ),
					$ids,
					array( $column, $participants, $participants, $table, $column ),
					$skipped
				)
			)
		);
		if ( false === $cleared ) {
			return false;
		}

		return false !== $wpdb->query(
			$wpdb->prepare(
				"UPDATE %i SET %i = %s WHERE id IN ($in) AND %i IS NOT NULL AND %i = %s",
				array_merge(
					array( $table, $state_column, LinkState::LINKED ),
					$ids,
					array( $column, $state_column, LinkState::UNKNOWN )
				)
			)
		);
		// phpcs:enable WordPress.DB.PreparedSQL, WordPress.DB.PreparedSQLPlaceholders
	}
}
