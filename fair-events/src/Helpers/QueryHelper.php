<?php
/**
 * Query helper for Fair Events
 *
 * @package FairEvents
 */

namespace FairEvents\Helpers;

defined( 'WPINC' ) || die;

/**
 * Helper class for custom table queries
 *
 * These `posts_join`/`posts_where`/`posts_orderby`/`posts_groupby` filters
 * are the one sanctioned non-provider read path: Query Loop patterns
 * (events-list block) drive a real WP_Query, which cannot consume the DTOs
 * that FairEvents\Services\EventFeedProvider produces, so this joins the
 * fair_event_dates table directly into the post query instead.
 *
 * All four filters key off the same `fair_events_date_query` query var, so a
 * caller enables/disables the whole custom-table behavior in one place (see
 * events-list's render.php).
 */
class QueryHelper {

	/**
	 * Join event dates table to query
	 *
	 * A row matches a post either directly (`event_id` points at it) or, for
	 * a generated recurring occurrence that doesn't carry its own `event_id`,
	 * through its master row's `event_id` — otherwise generated occurrences
	 * of a post-linked recurring series never resolve their post at all.
	 *
	 * @param string    $join  JOIN clause.
	 * @param \WP_Query $query Query object.
	 * @return string Modified JOIN clause.
	 */
	public static function join_dates_table( $join, $query ) {
		global $wpdb;

		// Only modify if our custom query parameter is set.
		if ( ! isset( $query->query_vars['fair_events_date_query'] ) ) {
			return $join;
		}

		$dates_table = $wpdb->prefix . 'fair_event_dates';
		$join       .= " LEFT JOIN {$dates_table} ON ( {$wpdb->posts}.ID = {$dates_table}.event_id" .
			" OR ( {$dates_table}.event_id IS NULL AND {$dates_table}.master_id IS NOT NULL" .
			" AND {$wpdb->posts}.ID = ( SELECT fair_ed_master.event_id FROM {$dates_table} AS fair_ed_master WHERE fair_ed_master.id = {$dates_table}.master_id ) ) )";

		return $join;
	}

	/**
	 * Filter posts by date criteria
	 *
	 * Cancelled/inactive rows and events drafted in Fair Events are always
	 * excluded once the custom-table join is engaged, independent of which
	 * time filter (if any) is selected. A drafted event stays out even when
	 * the query itself asks for draft posts; a generated occurrence follows
	 * its master's publication status, a single or master row its own.
	 *
	 * Boundaries follow EventTimingSql: `start_after` keeps upcoming dates
	 * (a date missing a time stays upcoming until its end), and a date
	 * without an end time ends with its end date, so it stays "ongoing"
	 * through that day and is "past" from the next.
	 *
	 * `any` holds a list of such criteria sets, ORed together (the
	 * events-list block's combined time periods); the GROUP BY in
	 * group_by_post() keeps a post matching several sets from repeating.
	 *
	 * @param string    $where WHERE clause.
	 * @param \WP_Query $query Query object.
	 * @return string Modified WHERE clause.
	 */
	public static function filter_by_dates( $where, $query ) {
		global $wpdb;

		$date_query = $query->get( 'fair_events_date_query' );
		if ( ! $date_query ) {
			return $where;
		}

		$dates_table = $wpdb->prefix . 'fair_event_dates';

		// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
		$where .= " AND {$dates_table}.status = 'active'";

		// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
		$where .= " AND COALESCE( ( SELECT fair_ed_publication.publication_status FROM {$dates_table} AS fair_ed_publication WHERE fair_ed_publication.id = COALESCE( {$dates_table}.master_id, {$dates_table}.id ) ), 'publish' ) = 'publish'";

		if ( ! is_array( $date_query ) ) {
			return $where;
		}

		if ( isset( $date_query['any'] ) && is_array( $date_query['any'] ) ) {
			$groups = array();
			foreach ( $date_query['any'] as $group ) {
				$conditions = is_array( $group ) ? self::date_conditions( $dates_table, $group ) : array();
				if ( empty( $conditions ) ) {
					// A group without conditions matches every date row, so
					// the whole OR does too.
					return $where;
				}
				$groups[] = '( ' . implode( ' AND ', $conditions ) . ' )';
			}

			if ( ! empty( $groups ) ) {
				$where .= ' AND ( ' . implode( ' OR ', $groups ) . ' )';
			}

			return $where;
		}

		foreach ( self::date_conditions( $dates_table, $date_query ) as $condition ) {
			$where .= ' AND ' . $condition;
		}

		return $where;
	}

	/**
	 * Prepared SQL conditions for one set of date criteria, to be joined
	 * with AND.
	 *
	 * @param string $dates_table Dates table name.
	 * @param array  $criteria    Any of `start_after`, `end_before`,
	 *                            `start_before`, `end_after` (site-local
	 *                            'Y-m-d H:i:s').
	 * @return string[] Prepared conditions.
	 */
	private static function date_conditions( $dates_table, array $criteria ) {
		global $wpdb;

		$start_key  = EventTimingSql::start_key( $dates_table );
		$end_key    = EventTimingSql::end_key( $dates_table );
		$conditions = array();

		if ( isset( $criteria['start_after'] ) ) {
			list( $upcoming_sql, $upcoming_args ) = EventTimingSql::upcoming( $dates_table, $criteria['start_after'] );
			// phpcs:ignore WordPress.DB.PreparedSQL.NotPrepared, WordPress.DB.PreparedSQLPlaceholders.UnfinishedPrepare -- $upcoming_sql is a static internal template holding the placeholders.
			$conditions[] = $wpdb->prepare( $upcoming_sql, $upcoming_args );
		}

		if ( isset( $criteria['end_before'] ) ) {
			// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
			$conditions[] = $wpdb->prepare( "{$end_key} < %s", $criteria['end_before'] );
		}

		if ( isset( $criteria['start_before'] ) ) {
			// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
			$conditions[] = $wpdb->prepare( "{$start_key} <= %s", $criteria['start_before'] );
		}

		if ( isset( $criteria['end_after'] ) ) {
			// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
			$conditions[] = $wpdb->prepare( "{$end_key} >= %s", $criteria['end_after'] );
		}

		return $conditions;
	}

	/**
	 * Group posts by ID once the custom-table join is engaged.
	 *
	 * The join in join_dates_table() can match a post through more than one
	 * date row (an event with several occurrences in range), which would
	 * otherwise duplicate that post in the results. order_by_dates()
	 * aggregates its ORDER BY expression to stay compatible with this GROUP
	 * BY under `ONLY_FULL_GROUP_BY`.
	 *
	 * @param string    $groupby GROUP BY clause.
	 * @param \WP_Query $query   Query object.
	 * @return string Modified GROUP BY clause.
	 */
	public static function group_by_post( $groupby, $query ) {
		global $wpdb;

		if ( ! isset( $query->query_vars['fair_events_date_query'] ) ) {
			return $groupby;
		}

		return "{$wpdb->posts}.ID";
	}

	/**
	 * Query var marking an events-list query whose automatic Polylang
	 * language clause may fall back to unassigned posts.
	 */
	const LANGUAGE_FALLBACK_VAR = 'fair_events_language_fallback';

	/**
	 * Query var holding the default-language fallback state that
	 * filter_language_fallback_types() reads: the managed post types and the
	 * default language's term_taxonomy_id.
	 */
	const LANGUAGE_FALLBACK_STATE_VAR = 'fair_events_language_fallback_state';

	/**
	 * Treat event posts with no Polylang language as default-language posts
	 * in a marked events-list query (#2786).
	 *
	 * On a default-language page, Polylang restricts a secondary query on a
	 * translated post type to posts assigned that language, so an event post
	 * that never received a language (for example, one created before
	 * translation management was enabled for its post type) silently drops
	 * out of every list. For such a query this replaces Polylang's automatic
	 * clause with "default language OR no language", ANDed with the other
	 * taxonomy filters.
	 *
	 * Left untouched: a query that asked for a language itself, a page in a
	 * secondary language, and post types Polylang does not manage. In a
	 * query mixing managed and unmanaged post types, unmanaged posts keep
	 * Polylang's own default-language condition (see
	 * filter_language_fallback_types()).
	 *
	 * Hooked on `pre_get_posts`, after Polylang's `parse_query` has added its
	 * clause and before WP_Query parses the taxonomy query, orders and
	 * paginates.
	 *
	 * @param \WP_Query $query Query object.
	 * @return void
	 */
	public static function apply_language_fallback( $query ) {
		if ( ! $query->get( self::LANGUAGE_FALLBACK_VAR ) ) {
			return;
		}
		// The state is set below; never trust one passed in by a caller.
		$query->set( self::LANGUAGE_FALLBACK_STATE_VAR, '' );

		if ( ! function_exists( 'pll_default_language' ) || ! function_exists( 'pll_current_language' ) || ! function_exists( 'pll_is_translated_post_type' ) ) {
			return;
		}

		$default_language = pll_default_language();
		if ( ! is_string( $default_language ) || '' === $default_language || pll_current_language() !== $default_language ) {
			return;
		}

		if ( self::has_explicit_language( is_array( $query->query ) ? $query->query : array() ) ) {
			return;
		}

		$post_types    = array_filter( (array) $query->get( 'post_type' ), 'is_string' );
		$managed_types = array_values( array_filter( $post_types, 'pll_is_translated_post_type' ) );
		if ( empty( $managed_types ) ) {
			return;
		}

		$default_term = get_term_by( 'slug', $default_language, 'language' );
		if ( ! $default_term instanceof \WP_Term ) {
			return;
		}
		$default_tt_id = (int) $default_term->term_taxonomy_id;

		$tax_query = $query->get( 'tax_query' );
		if ( ! is_array( $tax_query ) ) {
			return;
		}

		$replaced = false;
		foreach ( $tax_query as $key => $clause ) {
			if ( 'relation' === $key || ! self::is_default_language_clause( $clause, $default_tt_id ) ) {
				continue;
			}
			$tax_query[ $key ] = array(
				'relation' => 'OR',
				$clause,
				array(
					'taxonomy' => 'language',
					'operator' => 'NOT EXISTS',
				),
			);
			$replaced          = true;
		}

		if ( ! $replaced ) {
			return;
		}

		// Polylang ANDs its clause with the others; keep it that way.
		$tax_query['relation'] = 'AND';
		// phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_tax_query
		$query->set( 'tax_query', $tax_query );

		if ( count( $managed_types ) < count( $post_types ) ) {
			$query->set(
				self::LANGUAGE_FALLBACK_STATE_VAR,
				array(
					'managed_types' => $managed_types,
					'default_tt_id' => $default_tt_id,
				)
			);
		}
	}

	/**
	 * Keep unassigned posts of unmanaged post types out of a mixed query.
	 *
	 * The fallback from apply_language_fallback() lets posts with no
	 * language through, but only for post types Polylang manages. A post of an unmanaged type
	 * still needs the default language, as under Polylang's own clause.
	 *
	 * @param string    $where WHERE clause.
	 * @param \WP_Query $query Query object.
	 * @return string Modified WHERE clause.
	 */
	public static function filter_language_fallback_types( $where, $query ) {
		global $wpdb;

		$state = $query->get( self::LANGUAGE_FALLBACK_STATE_VAR );
		if ( ! $query->get( self::LANGUAGE_FALLBACK_VAR ) || ! is_array( $state ) || empty( $state['managed_types'] ) || empty( $state['default_tt_id'] ) ) {
			return $where;
		}

		$types = array_values( array_map( 'strval', (array) $state['managed_types'] ) );

		$where .= $wpdb->prepare(
			// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQLPlaceholders.UnfinishedPrepare -- The IN list placeholders are built from count( $types ).
			" AND ( {$wpdb->posts}.post_type IN (" . implode( ', ', array_fill( 0, count( $types ), '%s' ) ) . ") OR EXISTS ( SELECT 1 FROM {$wpdb->term_relationships} AS fair_language_tr WHERE fair_language_tr.object_id = {$wpdb->posts}.ID AND fair_language_tr.term_taxonomy_id = %d ) )",
			array_merge( $types, array( (int) $state['default_tt_id'] ) )
		);

		return $where;
	}

	/**
	 * Whether query args ask for a language themselves.
	 *
	 * @param array $args Query args as passed to WP_Query.
	 * @return bool
	 */
	private static function has_explicit_language( array $args ) {
		if ( isset( $args['lang'] ) ) {
			return true;
		}

		return isset( $args['tax_query'] ) && is_array( $args['tax_query'] ) && self::has_language_clause( $args['tax_query'] );
	}

	/**
	 * Whether a taxonomy query, at any depth, filters by language.
	 *
	 * @param array $tax_query Taxonomy query.
	 * @return bool
	 */
	private static function has_language_clause( array $tax_query ) {
		foreach ( $tax_query as $clause ) {
			if ( ! is_array( $clause ) ) {
				continue;
			}
			if ( isset( $clause['taxonomy'] ) && 'language' === $clause['taxonomy'] ) {
				return true;
			}
			if ( self::has_language_clause( $clause ) ) {
				return true;
			}
		}

		return false;
	}

	/**
	 * Whether a clause is Polylang's automatic clause for the default
	 * language alone.
	 *
	 * @param mixed $clause        Taxonomy query clause.
	 * @param int   $default_tt_id Default language term_taxonomy_id.
	 * @return bool
	 */
	private static function is_default_language_clause( $clause, $default_tt_id ) {
		if ( ! is_array( $clause ) || 'language' !== ( $clause['taxonomy'] ?? '' ) ) {
			return false;
		}
		if ( 'term_taxonomy_id' !== ( $clause['field'] ?? '' ) || 'IN' !== strtoupper( (string) ( $clause['operator'] ?? 'IN' ) ) ) {
			return false;
		}

		return array( $default_tt_id ) === array_values( array_map( 'intval', (array) ( $clause['terms'] ?? array() ) ) );
	}

	/**
	 * Order posts by date
	 *
	 * Aggregated (MIN for ascending, MAX for descending) so the expression
	 * stays valid alongside group_by_post()'s `GROUP BY {posts}.ID` under
	 * `ONLY_FULL_GROUP_BY` — it picks each post's soonest occurrence for an
	 * ascending (upcoming) order and its most recent one for a descending
	 * (past) order.
	 *
	 * @param string    $orderby ORDERBY clause.
	 * @param \WP_Query $query   Query object.
	 * @return string Modified ORDERBY clause.
	 */
	public static function order_by_dates( $orderby, $query ) {
		global $wpdb;

		$order = $query->get( 'fair_events_order' );
		if ( ! $order ) {
			return $orderby;
		}

		$dates_table = $wpdb->prefix . 'fair_event_dates';
		$aggregate   = ( 'DESC' === strtoupper( $order ) ) ? 'MAX' : 'MIN';

		return "{$aggregate}( " . EventTimingSql::start_key( $dates_table ) . " ) {$order}";
	}
}
