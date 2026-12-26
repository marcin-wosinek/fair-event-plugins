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
 * When Polylang manages the queried event post type, the join resolves each
 * event to the one linked post displayed in the page's language instead of
 * its primary post (see apply_translation_links()).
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
	 * A query resolved by apply_translation_links() joins each event's
	 * displayed translation instead, so every later clause (taxonomy filters,
	 * ordering, pagination) applies to that post.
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

		$state = self::translation_state( $query );
		if ( $state ) {
			$join .= ' INNER JOIN ( ' . self::displayed_posts_sql( $state ) . " ) AS fair_ed_displayed ON fair_ed_displayed.post_id = {$wpdb->posts}.ID" .
				" INNER JOIN {$dates_table} ON COALESCE( {$dates_table}.master_id, {$dates_table}.id ) = fair_ed_displayed.event_date_id";

			return $join;
		}

		$join .= " LEFT JOIN {$dates_table} ON ( {$wpdb->posts}.ID = {$dates_table}.event_id" .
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
	 * Query var marking an events-list query that follows the page's Polylang
	 * language: its automatic language clause may fall back to unassigned
	 * posts, and its events resolve to their linked translations.
	 */
	const LANGUAGE_FALLBACK_VAR = 'fair_events_language_fallback';

	/**
	 * Query var, read only alongside LANGUAGE_FALLBACK_VAR: also list an event
	 * without a post in the page's language, through its published primary
	 * post (#2877).
	 */
	const SHOW_UNTRANSLATED_VAR = 'fair_events_show_untranslated';

	/**
	 * Query var holding the default-language fallback state that
	 * filter_language_fallback_types() reads: the managed post types and the
	 * default language's term_taxonomy_id.
	 */
	const LANGUAGE_FALLBACK_STATE_VAR = 'fair_events_language_fallback_state';

	/**
	 * Query var holding the state that join_dates_table() reads to resolve
	 * linked translations (see apply_translation_links()).
	 */
	const TRANSLATION_STATE_VAR = 'fair_events_translation_state';

	/**
	 * Resolve events to their linked post in the page's language in a marked
	 * events-list query (#2796).
	 *
	 * Polylang only filters posts by language, so an event whose primary post
	 * is in another language would drop out of the list even when a published
	 * translation is linked to it. It also adds no language clause at all to
	 * a query filtered by a translated category, so the resolved posts are
	 * restricted to the page's language here.
	 *
	 * With SHOW_UNTRANSLATED_VAR, an event without such a post resolves to
	 * its published primary post instead. Polylang has already mapped the
	 * queried categories to the page's language by now, so they are widened
	 * to their translations for that post to match its own (#2877).
	 *
	 * Left untouched, joining primary posts only: a query that asked for a
	 * language itself, a request without a current language, and post types
	 * Polylang does not manage.
	 *
	 * Hooked on `pre_get_posts`.
	 *
	 * @param \WP_Query $query Query object.
	 * @return void
	 */
	public static function apply_translation_links( $query ) {
		if ( ! $query->get( self::LANGUAGE_FALLBACK_VAR ) ) {
			return;
		}

		// Always overwritten; never trust a state passed in by a caller.
		$state = self::language_context( $query );
		if ( $state ) {
			$state['show_untranslated'] = (bool) $query->get( self::SHOW_UNTRANSLATED_VAR );
		}
		$query->set( self::TRANSLATION_STATE_VAR, $state ? $state : '' );

		$tax_query = $query->get( 'tax_query' );
		if ( self::shows_untranslated( $query ) && is_array( $tax_query ) ) {
			// phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_tax_query
			$query->set( 'tax_query', self::expand_category_clauses( $tax_query ) );
		}
	}

	/**
	 * Whether a query lists untranslated events through their primary post.
	 * Requires the event join, which then picks each event's one post.
	 *
	 * @param \WP_Query $query Query object.
	 * @return bool
	 */
	private static function shows_untranslated( $query ) {
		$state = self::translation_state( $query );

		return $state && ! empty( $state['show_untranslated'] ) && isset( $query->query_vars['fair_events_date_query'] );
	}

	/**
	 * Whether a query resolves events to their linked translations.
	 *
	 * @param \WP_Query $query Query object.
	 * @return bool
	 */
	public static function uses_translation_links( $query ) {
		return null !== self::translation_state( $query );
	}

	/**
	 * The state apply_translation_links() stored on a query.
	 *
	 * @param \WP_Query $query Query object.
	 * @return array|null State (see language_context()), or null.
	 */
	private static function translation_state( $query ) {
		$state = $query->get( self::TRANSLATION_STATE_VAR );

		return $query->get( self::LANGUAGE_FALLBACK_VAR ) && is_array( $state ) && ! empty( $state['managed_types'] ) ? $state : null;
	}

	/**
	 * The page language an events-list query follows.
	 *
	 * @param \WP_Query $query Query object.
	 * @return array|null `language_tt_id` (the current language's
	 *                    term_taxonomy_id), `is_default`, `post_types` and
	 *                    `managed_types` (those Polylang translates), or null
	 *                    when the query does not follow a page language.
	 */
	private static function language_context( $query ) {
		if ( self::has_explicit_language( is_array( $query->query ) ? $query->query : array() ) ) {
			return null;
		}

		return self::page_language( (array) $query->get( 'post_type' ) );
	}

	/**
	 * The page's Polylang language, for listing posts of the given types.
	 *
	 * @param array $post_types Queried post types.
	 * @return array|null See language_context().
	 */
	private static function page_language( array $post_types ) {
		if ( ! function_exists( 'pll_default_language' ) || ! function_exists( 'pll_current_language' ) || ! function_exists( 'pll_is_translated_post_type' ) ) {
			return null;
		}

		$language = pll_current_language();
		if ( ! is_string( $language ) || '' === $language ) {
			return null;
		}

		$post_types    = array_values( array_filter( $post_types, 'is_string' ) );
		$managed_types = array_values( array_filter( $post_types, 'pll_is_translated_post_type' ) );
		if ( empty( $managed_types ) ) {
			return null;
		}

		$term = get_term_by( 'slug', $language, 'language' );
		if ( ! $term instanceof \WP_Term ) {
			return null;
		}

		return array(
			'language_tt_id' => (int) $term->term_taxonomy_id,
			'is_default'     => pll_default_language() === $language,
			'post_types'     => $post_types,
			'managed_types'  => $managed_types,
		);
	}

	/**
	 * SQL for every link between an event and a post: `event_date_id` (the
	 * single or master row owning the link), `post_id` and `is_primary`.
	 *
	 * Reads both link records, the primary `event_id` column and the junction
	 * table. A link may be listed more than once.
	 *
	 * @param int[] $post_ids Only the links of these posts; all when empty.
	 * @return string Prepared SQL.
	 */
	public static function event_links_sql( array $post_ids = array() ) {
		global $wpdb;

		$dates_table = $wpdb->prefix . 'fair_event_dates';
		$posts_table = $wpdb->prefix . 'fair_event_date_posts';
		$post_ids    = array_values( array_map( 'intval', $post_ids ) );
		$id_list     = implode( ', ', array_fill( 0, count( $post_ids ), '%d' ) );
		$primary_in  = $post_ids ? "ed.event_id IN ( {$id_list} )" : 'ed.event_id IS NOT NULL';
		$linked_in   = $post_ids ? "WHERE edp.post_id IN ( {$id_list} )" : '';

		// phpcs:disable WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber, WordPress.DB.PreparedSQLPlaceholders.UnfinishedPrepare -- $primary_in and $linked_in are static templates with one %d per post ID.
		return $wpdb->prepare(
			"SELECT COALESCE( ed.master_id, ed.id ) AS event_date_id, ed.event_id AS post_id, ed.master_id IS NULL AS is_primary FROM %i ed WHERE {$primary_in} UNION ALL SELECT COALESCE( ed.master_id, ed.id ), edp.post_id, 0 FROM %i edp INNER JOIN %i ed ON ed.id = edp.event_date_id {$linked_in}",
			array_merge( array( $dates_table ), $post_ids, array( $posts_table, $dates_table ), $post_ids )
		);
		// phpcs:enable
	}

	/**
	 * SQL resolving each event to the one post displayed for it: a published
	 * linked post in the current language, or, in the default language only,
	 * one with no language. The primary post wins among equals, then the
	 * lowest post ID. An event without such a post is absent, unless
	 * `show_untranslated` is set and its primary post is published.
	 *
	 * @param array $state State from language_context(), optionally with
	 *                     `show_untranslated`.
	 * @return string Prepared SQL yielding `event_date_id` and `post_id`.
	 */
	private static function displayed_posts_sql( array $state ) {
		global $wpdb;

		$post_types    = array_map( 'strval', $state['post_types'] );
		$managed_types = array_map( 'strval', $state['managed_types'] );
		$type_list     = implode( ', ', array_fill( 0, count( $post_types ), '%s' ) );
		$eligible      = 'fair_lang.object_id IS NOT NULL';
		$eligible_args = array();

		if ( $state['is_default'] ) {
			$managed_list  = implode( ', ', array_fill( 0, count( $managed_types ), '%s' ) );
			$eligible      = "( {$eligible} OR ( fair_post.post_type IN ( {$managed_list} ) AND NOT EXISTS ( SELECT 1 FROM %i fair_any_tr INNER JOIN %i fair_any_tt ON fair_any_tt.term_taxonomy_id = fair_any_tr.term_taxonomy_id WHERE fair_any_tr.object_id = fair_post.ID AND fair_any_tt.taxonomy = 'language' ) ) )";
			$eligible_args = array_merge( $managed_types, array( $wpdb->term_relationships, $wpdb->term_taxonomy ) );
		}

		$join_args = array_merge( array( $wpdb->posts, $wpdb->term_relationships, (int) $state['language_tt_id'] ), $post_types );
		if ( empty( $state['show_untranslated'] ) ) {
			$other_posts = 'MIN( CASE WHEN fair_link.is_primary = 1 THEN fair_post.ID END ), MIN( fair_post.ID )';
			$listed      = $eligible;
			$args        = array_merge( $join_args, $eligible_args );
		} else {
			$other_posts = "MIN( CASE WHEN {$eligible} AND fair_link.is_primary = 1 THEN fair_post.ID END ), MIN( CASE WHEN {$eligible} THEN fair_post.ID END ), MIN( CASE WHEN fair_link.is_primary = 1 THEN fair_post.ID END )";
			$listed      = "( {$eligible} OR fair_link.is_primary = 1 )";
			$args        = array_merge( $eligible_args, $eligible_args, $join_args, $eligible_args );
		}

		$links_sql = self::event_links_sql();

		// phpcs:disable WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber, WordPress.DB.PreparedSQLPlaceholders.UnfinishedPrepare -- $links_sql is prepared without string values; $type_list, $other_posts and $listed are static templates whose values are in $args.
		return $wpdb->prepare(
			"SELECT fair_link.event_date_id, COALESCE(
				MIN( CASE WHEN fair_lang.object_id IS NOT NULL AND fair_link.is_primary = 1 THEN fair_post.ID END ),
				MIN( CASE WHEN fair_lang.object_id IS NOT NULL THEN fair_post.ID END ),
				{$other_posts}
			) AS post_id
			FROM ( {$links_sql} ) AS fair_link
			INNER JOIN %i fair_post ON fair_post.ID = fair_link.post_id
			LEFT JOIN %i fair_lang ON fair_lang.object_id = fair_post.ID AND fair_lang.term_taxonomy_id = %d
			WHERE fair_post.post_status = 'publish' AND fair_post.post_type IN ( {$type_list} ) AND {$listed}
			GROUP BY fair_link.event_date_id",
			$args
		);
		// phpcs:enable
	}

	/**
	 * The one post displayed for each event on a page in the current
	 * language, for lists that don't go through WP_Query. Follows the same
	 * rules as apply_translation_links().
	 *
	 * @param string[] $post_types        Listed post types.
	 * @param bool     $show_untranslated Whether an event without a post in the
	 *                                    page's language uses its primary post.
	 * @return array<int, int>|null Post IDs keyed by the single or master event
	 *                              date ID; events without a displayed post are
	 *                              absent. Null when no page language applies.
	 */
	public static function displayed_post_ids( array $post_types, $show_untranslated ) {
		global $wpdb;

		$state = self::page_language( $post_types );
		if ( ! $state ) {
			return null;
		}
		$state['show_untranslated'] = (bool) $show_untranslated;

		// phpcs:ignore WordPress.DB.PreparedSQL.NotPrepared, WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- displayed_posts_sql() returns prepared SQL; per-render lookup on the plugin's own tables.
		$rows = $wpdb->get_results( self::displayed_posts_sql( $state ) );

		$post_ids = array();
		foreach ( (array) $rows as $row ) {
			$post_ids[ (int) $row->event_date_id ] = (int) $row->post_id;
		}

		return $post_ids;
	}

	/**
	 * Add every translation of the given categories, so posts in any language
	 * match. Unchanged when Polylang does not manage categories.
	 *
	 * @param int[] $category_ids Category term IDs.
	 * @return int[] Unique term IDs.
	 */
	public static function expand_categories( array $category_ids ) {
		$category_ids = array_map( 'intval', $category_ids );

		if ( function_exists( 'pll_is_translated_taxonomy' ) && function_exists( 'pll_get_term_translations' ) && pll_is_translated_taxonomy( 'category' ) ) {
			foreach ( $category_ids as $category_id ) {
				$category_ids = array_merge( $category_ids, array_map( 'intval', array_values( (array) pll_get_term_translations( $category_id ) ) ) );
			}
		}

		return array_values( array_unique( $category_ids ) );
	}

	/**
	 * Apply expand_categories() to a taxonomy query's clauses, at any depth,
	 * that match or exclude any of the given category IDs.
	 *
	 * @param array $tax_query Taxonomy query.
	 * @return array Taxonomy query.
	 */
	private static function expand_category_clauses( array $tax_query ) {
		foreach ( $tax_query as $key => $clause ) {
			if ( ! is_array( $clause ) ) {
				continue;
			}
			if ( ! isset( $clause['taxonomy'] ) ) {
				$tax_query[ $key ] = self::expand_category_clauses( $clause );
				continue;
			}
			if (
				'category' === $clause['taxonomy']
				&& 'term_id' === ( $clause['field'] ?? 'term_id' )
				&& in_array( strtoupper( (string) ( $clause['operator'] ?? 'IN' ) ), array( 'IN', 'NOT IN' ), true )
			) {
				$tax_query[ $key ]['terms'] = self::expand_categories( (array) ( $clause['terms'] ?? array() ) );
			}
		}

		return $tax_query;
	}

	/**
	 * Resolve selected categories to their equivalents in the page's
	 * language. A category without one keeps its own ID, as do all of them
	 * when Polylang does not manage categories.
	 *
	 * @param int[] $category_ids Selected category term IDs.
	 * @return int[] Unique term IDs.
	 */
	public static function resolve_categories( array $category_ids ) {
		$category_ids = array_values( array_unique( array_map( 'intval', $category_ids ) ) );

		if ( ! function_exists( 'pll_is_translated_taxonomy' ) || ! function_exists( 'pll_current_language' ) || ! function_exists( 'pll_get_term' ) || ! pll_is_translated_taxonomy( 'category' ) ) {
			return $category_ids;
		}

		$language = pll_current_language();
		if ( ! is_string( $language ) || '' === $language ) {
			return $category_ids;
		}

		$resolved = array();
		foreach ( $category_ids as $category_id ) {
			$translated = (int) pll_get_term( $category_id, $language );
			$resolved[] = $translated > 0 ? $translated : $category_id;
		}

		return array_values( array_unique( $resolved ) );
	}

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
	 * A query that shows untranslated events drops Polylang's clause in any
	 * page language instead: the event join already picks each event's one
	 * displayed post, which may be in another language (#2877).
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

		$context   = self::language_context( $query );
		$tax_query = $query->get( 'tax_query' );
		if ( ! $context || ! is_array( $tax_query ) ) {
			return;
		}

		if ( self::shows_untranslated( $query ) ) {
			foreach ( $tax_query as $key => $clause ) {
				if ( self::is_automatic_language_clause( $clause, $context['language_tt_id'] ) ) {
					unset( $tax_query[ $key ] );
				}
			}
			// phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_tax_query
			$query->set( 'tax_query', $tax_query );
			return;
		}

		if ( ! $context['is_default'] ) {
			return;
		}
		$managed_types = $context['managed_types'];
		$default_tt_id = $context['language_tt_id'];

		$replaced = false;
		foreach ( $tax_query as $key => $clause ) {
			if ( 'relation' === $key || ! self::is_automatic_language_clause( $clause, $default_tt_id ) ) {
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

		if ( count( $managed_types ) < count( $context['post_types'] ) ) {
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
	 * Whether a clause is Polylang's automatic clause for one language alone.
	 *
	 * @param mixed $clause         Taxonomy query clause.
	 * @param int   $language_tt_id Language term_taxonomy_id.
	 * @return bool
	 */
	private static function is_automatic_language_clause( $clause, $language_tt_id ) {
		if ( ! is_array( $clause ) || 'language' !== ( $clause['taxonomy'] ?? '' ) ) {
			return false;
		}
		if ( 'term_taxonomy_id' !== ( $clause['field'] ?? '' ) || 'IN' !== strtoupper( (string) ( $clause['operator'] ?? 'IN' ) ) ) {
			return false;
		}

		return array( $language_tt_id ) === array_values( array_map( 'intval', (array) ( $clause['terms'] ?? array() ) ) );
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
