<?php
/**
 * Polylang and taxonomy stubs for QueryHelperLanguageFallbackTest's
 * separate-process tests. Never loaded in the main PHPUnit process, so
 * Polylang stays absent for every other test.
 *
 * @package FairEvents
 */

$GLOBALS['_fair_query_pll'] = array(
	'default'    => 'en',
	'current'    => 'en',
	'post_types' => array( 'fair_event' ),
	'taxonomies' => array( 'category' ),
	'terms'      => array(
		'en' => 11,
		'fr' => 12,
	),
	// Category ID => language => category ID.
	'categories' => array(
		5 => array(
			'en' => 5,
			'fr' => 6,
		),
		6 => array(
			'en' => 5,
			'fr' => 6,
		),
	),
);

require_once __DIR__ . '/wp-term-double.php';
require_once __DIR__ . '/QueryHelperLanguageTestQuery.php';

/**
 * Stub for get_term_by(): language terms by slug.
 *
 * @param string $field    Only 'slug' is supported.
 * @param string $value    Term slug.
 * @param string $taxonomy Only 'language' is supported.
 * @return WP_Term|false
 */
function get_term_by( $field, $value, $taxonomy ) {
	$terms = $GLOBALS['_fair_query_pll']['terms'];
	if ( 'slug' !== $field || 'language' !== $taxonomy || ! isset( $terms[ $value ] ) ) {
		return false;
	}
	$term                   = new WP_Term();
	$term->term_taxonomy_id = $terms[ $value ];
	return $term;
}

/**
 * Stub for Polylang's default language.
 *
 * @return string|false
 */
function pll_default_language() {
	return $GLOBALS['_fair_query_pll']['default'];
}

/**
 * Stub for Polylang's current language.
 *
 * @return string|false
 */
function pll_current_language() {
	return $GLOBALS['_fair_query_pll']['current'];
}

/**
 * Stub for Polylang's post-type translation setting.
 *
 * @param string $post_type Post type.
 * @return bool
 */
function pll_is_translated_post_type( $post_type ) {
	return in_array( $post_type, $GLOBALS['_fair_query_pll']['post_types'], true );
}

/**
 * Stub for Polylang's taxonomy translation setting.
 *
 * @param string $taxonomy Taxonomy.
 * @return bool
 */
function pll_is_translated_taxonomy( $taxonomy ) {
	return in_array( $taxonomy, $GLOBALS['_fair_query_pll']['taxonomies'], true );
}

/**
 * Stub for Polylang's term translations.
 *
 * @param int    $term_id  Term ID.
 * @param string $language Language slug.
 * @return int|false
 */
function pll_get_term( $term_id, $language ) {
	return $GLOBALS['_fair_query_pll']['categories'][ $term_id ][ $language ] ?? false;
}

/**
 * Stub for a term's Polylang translations.
 *
 * @param int $term_id Term ID.
 * @return int[]
 */
function pll_get_term_translations( $term_id ) {
	return $GLOBALS['_fair_query_pll']['categories'][ $term_id ] ?? array();
}
