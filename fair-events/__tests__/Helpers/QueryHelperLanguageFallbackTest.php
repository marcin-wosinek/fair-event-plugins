<?php
/**
 * QueryHelper default-language fallback tests (#2786).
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
 * Tests for QueryHelper::apply_language_fallback() and
 * QueryHelper::filter_language_fallback_types().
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
}
