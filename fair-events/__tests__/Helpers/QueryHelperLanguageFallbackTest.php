<?php
/**
 * QueryHelper page-language tests: the default-language fallback (#2786),
 * linked translations and translated categories (#2796).
 *
 * Each test runs in its own process with Polylang stubs, so Polylang stays
 * absent for the rest of the suite.
 *
 * @package FairEvents
 */

namespace FairEvents\Tests\Helpers;

use FairEvents\Helpers\QueryHelper;
use PHPUnit\Framework\Attributes\PreserveGlobalState;
use PHPUnit\Framework\Attributes\RunInSeparateProcess;
use PHPUnit\Framework\TestCase;

/**
 * Tests for QueryHelper::apply_language_fallback(),
 * QueryHelper::filter_language_fallback_types(),
 * QueryHelper::apply_translation_links() and
 * QueryHelper::resolve_categories().
 */
class QueryHelperLanguageFallbackTest extends TestCase {

	/**
	 * Polylang's automatic clause for a language term_taxonomy_id.
	 *
	 * @param int $tt_id Language term_taxonomy_id.
	 * @return array Taxonomy query clause.
	 */
	private static function language_clause( $tt_id ) {
		return array(
			'taxonomy' => 'language',
			'field'    => 'term_taxonomy_id',
			'terms'    => array( $tt_id ),
			'operator' => 'IN',
		);
	}

	/**
	 * A marked events-list query after Polylang's parse_query.
	 *
	 * @param array $args      Original args, merged over the defaults.
	 * @param array $tax_query Taxonomy query after Polylang.
	 * @return \QueryHelperLanguageTestQuery
	 */
	private static function query( array $args = array(), array $tax_query = array() ) {
		require_once __DIR__ . '/query-language-stubs.php';
		require_once __DIR__ . '/QueryHelperTestWPDB.php';
		// phpcs:ignore WordPress.WP.GlobalVariablesOverride.Prohibited -- test-only double.
		$GLOBALS['wpdb'] = new \QueryHelperTestWPDB();

		$args = array_merge(
			array(
				'post_type'                        => array( 'fair_event' ),
				'fair_events_date_query'           => true,
				QueryHelper::LANGUAGE_FALLBACK_VAR => true,
			),
			$args
		);

		return new \QueryHelperLanguageTestQuery(
			$args,
			array_merge( $args, array( 'tax_query' => $tax_query ) ) // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_tax_query -- test double.
		);
	}

	/**
	 * On a default-language page, Polylang's clause also accepts posts with
	 * no language, ANDed with the other taxonomy filters.
	 */
	#[RunInSeparateProcess]
	#[PreserveGlobalState( false )]
	public function test_default_language_accepts_unassigned_posts() {
		$category = array(
			'taxonomy' => 'category',
			'field'    => 'term_id',
			'terms'    => array( 5 ),
		);
		$query    = self::query( array(), array( $category, self::language_clause( 11 ) ) );

		QueryHelper::apply_language_fallback( $query );

		$this->assertSame(
			array(
				$category,
				array(
					'relation' => 'OR',
					self::language_clause( 11 ),
					array(
						'taxonomy' => 'language',
						'operator' => 'NOT EXISTS',
					),
				),
				'relation' => 'AND',
			),
			$query->get( 'tax_query' )
		);
		$this->assertSame( '', $query->get( QueryHelper::LANGUAGE_FALLBACK_STATE_VAR ) );
	}

	/**
	 * A secondary-language page keeps Polylang's clause.
	 */
	#[RunInSeparateProcess]
	#[PreserveGlobalState( false )]
	public function test_secondary_language_is_unchanged() {
		$query                                 = self::query( array(), array( self::language_clause( 12 ) ) );
		$GLOBALS['_fair_query_pll']['current'] = 'fr';

		QueryHelper::apply_language_fallback( $query );

		$this->assertSame( array( self::language_clause( 12 ) ), $query->get( 'tax_query' ) );
	}

	/**
	 * A language the caller asked for is left alone.
	 */
	#[RunInSeparateProcess]
	#[PreserveGlobalState( false )]
	public function test_explicit_language_is_unchanged() {
		$query = self::query( array( 'lang' => 'en' ), array( self::language_clause( 11 ) ) );

		QueryHelper::apply_language_fallback( $query );

		$this->assertSame( array( self::language_clause( 11 ) ), $query->get( 'tax_query' ) );
	}

	/**
	 * Queries outside the events list, and post types Polylang does not
	 * manage, are left alone.
	 */
	#[RunInSeparateProcess]
	#[PreserveGlobalState( false )]
	public function test_unmarked_or_unmanaged_queries_are_unchanged() {
		$unmarked = self::query( array( QueryHelper::LANGUAGE_FALLBACK_VAR => false ), array( self::language_clause( 11 ) ) );
		QueryHelper::apply_language_fallback( $unmarked );
		$this->assertSame( array( self::language_clause( 11 ) ), $unmarked->get( 'tax_query' ) );

		$unmanaged = self::query( array( 'post_type' => array( 'page' ) ), array( self::language_clause( 11 ) ) );
		QueryHelper::apply_language_fallback( $unmanaged );
		$this->assertSame( array( self::language_clause( 11 ) ), $unmanaged->get( 'tax_query' ) );
	}

	/**
	 * In a mixed query, posts of an unmanaged type still need the default
	 * language.
	 */
	#[RunInSeparateProcess]
	#[PreserveGlobalState( false )]
	public function test_mixed_query_keeps_unmanaged_types_in_default_language() {
		$query = self::query( array( 'post_type' => array( 'fair_event', 'page' ) ), array( self::language_clause( 11 ) ) );

		QueryHelper::apply_language_fallback( $query );

		$this->assertSame(
			array(
				'managed_types' => array( 'fair_event' ),
				'default_tt_id' => 11,
			),
			$query->get( QueryHelper::LANGUAGE_FALLBACK_STATE_VAR )
		);
		$this->assertSame(
			"WHERE 1=1 AND ( wp_posts.post_type IN ('fair_event') OR EXISTS ( SELECT 1 FROM wp_term_relationships AS fair_language_tr WHERE fair_language_tr.object_id = wp_posts.ID AND fair_language_tr.term_taxonomy_id = 11 ) )",
			QueryHelper::filter_language_fallback_types( 'WHERE 1=1', $query )
		);
	}

	/**
	 * A state passed in by a caller is discarded.
	 */
	#[RunInSeparateProcess]
	#[PreserveGlobalState( false )]
	public function test_caller_state_is_ignored() {
		$query = self::query(
			array(
				QueryHelper::LANGUAGE_FALLBACK_STATE_VAR => array(
					'managed_types' => array( 'fair_event' ),
					'default_tt_id' => 11,
				),
			)
		);

		QueryHelper::apply_language_fallback( $query );

		$this->assertSame( 'WHERE 1=1', QueryHelper::filter_language_fallback_types( 'WHERE 1=1', $query ) );
	}

	/**
	 * In a secondary language, the join displays only published posts
	 * assigned that language, linked through either link record.
	 */
	#[RunInSeparateProcess]
	#[PreserveGlobalState( false )]
	public function test_secondary_language_joins_linked_translations() {
		$query                                 = self::query();
		$GLOBALS['_fair_query_pll']['current'] = 'fr';

		QueryHelper::apply_translation_links( $query );
		$join = QueryHelper::join_dates_table( '', $query );

		$this->assertTrue( QueryHelper::uses_translation_links( $query ) );
		$this->assertStringContainsString( 'FROM `wp_fair_event_date_posts` edp INNER JOIN `wp_fair_event_dates` ed', $join );
		$this->assertStringContainsString( 'fair_lang.term_taxonomy_id = 12', $join );
		$this->assertStringContainsString( "fair_post.post_status = 'publish' AND fair_post.post_type IN ( 'fair_event' ) AND fair_lang.object_id IS NOT NULL", $join );
		$this->assertStringNotContainsString( 'NOT EXISTS', $join );
		$this->assertStringContainsString( 'fair_ed_displayed.post_id = wp_posts.ID', $join );
		$this->assertStringContainsString( 'COALESCE( wp_fair_event_dates.master_id, wp_fair_event_dates.id ) = fair_ed_displayed.event_date_id', $join );
	}

	/**
	 * In the default language, posts of managed types with no language are
	 * eligible too.
	 */
	#[RunInSeparateProcess]
	#[PreserveGlobalState( false )]
	public function test_default_language_joins_unassigned_posts_of_managed_types() {
		$query = self::query( array( 'post_type' => array( 'fair_event', 'page' ) ) );

		QueryHelper::apply_translation_links( $query );
		$join = QueryHelper::join_dates_table( '', $query );

		$this->assertStringContainsString( 'fair_lang.term_taxonomy_id = 11', $join );
		$this->assertStringContainsString( "fair_post.post_type IN ( 'fair_event', 'page' )", $join );
		$this->assertStringContainsString( "( fair_lang.object_id IS NOT NULL OR ( fair_post.post_type IN ( 'fair_event' ) AND NOT EXISTS (", $join );
	}

	/**
	 * Showing untranslated events drops Polylang's clause, widens categories
	 * to their translations, and falls back to published primary posts.
	 */
	#[RunInSeparateProcess]
	#[PreserveGlobalState( false )]
	public function test_untranslated_events_fall_back_to_primary_posts() {
		$category                              = array(
			'taxonomy' => 'category',
			'field'    => 'term_id',
			'terms'    => array( 6, 9 ),
		);
		$query                                 = self::query( array( QueryHelper::SHOW_UNTRANSLATED_VAR => true ), array( $category, self::language_clause( 12 ) ) );
		$GLOBALS['_fair_query_pll']['current'] = 'fr';

		QueryHelper::apply_translation_links( $query );
		QueryHelper::apply_language_fallback( $query );
		$join = QueryHelper::join_dates_table( '', $query );

		$this->assertSame(
			array( array_merge( $category, array( 'terms' => array( 6, 9, 5 ) ) ) ),
			$query->get( 'tax_query' )
		);
		$this->assertStringContainsString( "fair_post.post_status = 'publish' AND fair_post.post_type IN ( 'fair_event' ) AND ( fair_lang.object_id IS NOT NULL OR fair_link.is_primary = 1 )", $join );
	}

	/**
	 * In the default language, an unassigned post still comes before a
	 * primary post in another language.
	 */
	#[RunInSeparateProcess]
	#[PreserveGlobalState( false )]
	public function test_untranslated_fallback_ranks_unassigned_posts_first() {
		$query = self::query( array( QueryHelper::SHOW_UNTRANSLATED_VAR => true ) );

		QueryHelper::apply_translation_links( $query );
		$join = QueryHelper::join_dates_table( '', $query );

		$this->assertDoesNotMatchRegularExpression( '/%[sdi]/', $join );
		$unassigned = strrpos( substr( $join, 0, strpos( $join, 'AS post_id' ) ), 'NOT EXISTS' );
		$primary    = strrpos( $join, 'MIN( CASE WHEN fair_link.is_primary = 1' );
		$this->assertNotFalse( $unassigned );
		$this->assertGreaterThan( $unassigned, $primary );
	}

	/**
	 * A language the query asked for is kept with untranslated events shown.
	 */
	#[RunInSeparateProcess]
	#[PreserveGlobalState( false )]
	public function test_untranslated_events_respect_an_explicit_language() {
		$query = self::query(
			array(
				'lang'                             => 'en',
				QueryHelper::SHOW_UNTRANSLATED_VAR => true,
			),
			array( self::language_clause( 11 ) )
		);

		QueryHelper::apply_translation_links( $query );
		QueryHelper::apply_language_fallback( $query );

		$this->assertSame( array( self::language_clause( 11 ) ), $query->get( 'tax_query' ) );
		$this->assertFalse( QueryHelper::uses_translation_links( $query ) );
	}

	/**
	 * Queries that do not follow the page language keep the primary-post
	 * join, even with a state passed in by the caller.
	 */
	#[RunInSeparateProcess]
	#[PreserveGlobalState( false )]
	public function test_other_queries_keep_primary_posts() {
		$state = array(
			QueryHelper::TRANSLATION_STATE_VAR => array(
				'managed_types' => array( 'fair_event' ),
			),
		);

		$queries = array(
			self::query( $state + array( 'lang' => 'fr' ) ),
			self::query( $state + array( 'post_type' => array( 'page' ) ) ),
			self::query( $state + array( QueryHelper::LANGUAGE_FALLBACK_VAR => false ) ),
		);
		foreach ( $queries as $query ) {
			QueryHelper::apply_translation_links( $query );

			$this->assertFalse( QueryHelper::uses_translation_links( $query ) );
			$this->assertStringStartsWith( ' LEFT JOIN wp_fair_event_dates ON ( wp_posts.ID = wp_fair_event_dates.event_id', QueryHelper::join_dates_table( '', $query ) );
		}

		$GLOBALS['_fair_query_pll']['current'] = false;
		$no_language                           = self::query();
		QueryHelper::apply_translation_links( $no_language );
		$this->assertFalse( QueryHelper::uses_translation_links( $no_language ) );
	}

	/**
	 * The links of given posts are read from both link records.
	 */
	#[RunInSeparateProcess]
	#[PreserveGlobalState( false )]
	public function test_event_links_sql_for_posts() {
		self::query();

		$this->assertSame(
			'SELECT COALESCE( ed.master_id, ed.id ) AS event_date_id, ed.event_id AS post_id, ed.master_id IS NULL AS is_primary FROM `wp_fair_event_dates` ed WHERE ed.event_id IN ( 3, 4 ) UNION ALL SELECT COALESCE( ed.master_id, ed.id ), edp.post_id, 0 FROM `wp_fair_event_date_posts` edp INNER JOIN `wp_fair_event_dates` ed ON ed.id = edp.event_date_id WHERE edp.post_id IN ( 3, 4 )',
			QueryHelper::event_links_sql( array( 3, 4 ) )
		);
	}

	/**
	 * Selected categories resolve to the page language once each; one
	 * without an equivalent keeps its own ID.
	 */
	#[RunInSeparateProcess]
	#[PreserveGlobalState( false )]
	public function test_categories_resolve_to_the_page_language() {
		self::query();

		$this->assertSame( array( 5, 9 ), QueryHelper::resolve_categories( array( '6', 5, 9 ) ) );

		$GLOBALS['_fair_query_pll']['current'] = 'fr';
		$this->assertSame( array( 6, 9 ), QueryHelper::resolve_categories( array( 5, 9 ) ) );

		$GLOBALS['_fair_query_pll']['taxonomies'] = array();
		$this->assertSame( array( 5, 9 ), QueryHelper::resolve_categories( array( 5, 9 ) ) );
	}

	/**
	 * Without Polylang, selected categories are used as they are.
	 */
	public function test_categories_are_unchanged_without_polylang() {
		$this->assertSame( array( 5, 9 ), QueryHelper::resolve_categories( array( 5, 9 ) ) );
		$this->assertSame( array( 5, 9 ), QueryHelper::expand_categories( array( '5', 9 ) ) );
		$this->assertNull( QueryHelper::displayed_post_ids( array( 'fair_event' ), true ) );
	}
}
