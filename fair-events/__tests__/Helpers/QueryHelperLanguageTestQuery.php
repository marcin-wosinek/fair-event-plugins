<?php
/**
 * WP_Query double for QueryHelperLanguageFallbackTest.
 *
 * @package FairEvents
 */

/**
 * WP_Query double with the original args, get() and set().
 */
class QueryHelperLanguageTestQuery {

	/**
	 * Original query args.
	 *
	 * @var array
	 */
	public $query;

	/**
	 * Parsed query vars.
	 *
	 * @var array
	 */
	public $query_vars;

	/**
	 * Construct the double.
	 *
	 * @param array $query      Original args.
	 * @param array $query_vars Query vars after Polylang's parse_query.
	 */
	public function __construct( array $query, array $query_vars ) {
		$this->query      = $query;
		$this->query_vars = $query_vars;
	}

	/**
	 * Mirrors WP_Query::get().
	 *
	 * @param string $key Query var key.
	 * @return mixed Value, or '' if unset.
	 */
	public function get( $key ) {
		return $this->query_vars[ $key ] ?? '';
	}

	/**
	 * Mirrors WP_Query::set().
	 *
	 * @param string $key   Query var key.
	 * @param mixed  $value Value.
	 * @return void
	 */
	public function set( $key, $value ) {
		$this->query_vars[ $key ] = $value;
	}
}
