<?php
/**
 * PHPUnit bootstrap file
 *
 * @package FairEventsExperimental
 */

// Load Composer autoloader.
require_once dirname( __DIR__ ) . '/vendor/autoload.php';

// Define WordPress constants if not already defined.
if ( ! defined( 'WPINC' ) ) {
	define( 'WPINC', 'wp-includes' );
}

if ( ! defined( 'HOUR_IN_SECONDS' ) ) {
	define( 'HOUR_IN_SECONDS', 3600 );
}

if ( ! function_exists( 'home_url' ) ) {
	/**
	 * Return a stable test site URL.
	 *
	 * @param string $path Path relative to the home URL.
	 * @return string
	 */
	function home_url( $path = '' ) {
		return 'https://example.test/' . ltrim( (string) $path, '/' );
	}
}

if ( ! function_exists( 'sanitize_title' ) ) {
	/**
	 * Simplified stub of WordPress sanitize_title(): lowercase, spaces to
	 * hyphens, anything else outside [a-z0-9_-] dropped.
	 *
	 * @param string $title Title to sanitize.
	 * @return string
	 */
	function sanitize_title( $title ) {
		$title = strtolower( trim( (string) $title ) );
		$title = preg_replace( '/\\s+/', '-', $title );
		return preg_replace( '/[^a-z0-9_\\-]/', '', $title );
	}
}

if ( ! function_exists( 'user_trailingslashit' ) ) {
	/**
	 * Stub of WordPress user_trailingslashit() for a structure ending in `/`.
	 *
	 * @param string $url URL or path.
	 * @return string
	 */
	function user_trailingslashit( $url ) {
		return rtrim( $url, '/' ) . '/';
	}
}

if ( ! function_exists( 'add_query_arg' ) ) {
	/**
	 * Stub of WordPress add_query_arg() for its ( $key, $value, $url ) form.
	 *
	 * @param string $key   Query key.
	 * @param string $value Query value, used as given.
	 * @param string $url   URL to add it to.
	 * @return string
	 */
	function add_query_arg( $key, $value, $url ) {
		return $url . ( false === strpos( $url, '?' ) ? '?' : '&' ) . $key . '=' . $value;
	}
}

if ( ! function_exists( '__' ) ) {
	/**
	 * Stub for WordPress' translation function — returns the text unchanged.
	 *
	 * @param string $text   Text to translate.
	 * @param string $domain Text domain (unused in the stub).
	 * @return string Untranslated text.
	 */
	function __( $text, $domain = 'default' ) {
		unset( $domain );
		return $text;
	}
}

if ( ! function_exists( '_n' ) ) {
	/**
	 * Stub of WordPress _n(): the singular for one, the plural otherwise.
	 *
	 * @param string $single Singular.
	 * @param string $plural Plural.
	 * @param int    $number Number.
	 * @param string $domain Text domain, unused.
	 * @return string
	 */
	function _n( $single, $plural, $number, $domain = 'default' ) {
		unset( $domain );
		return 1 === (int) $number ? $single : $plural;
	}
}

if ( ! function_exists( 'esc_url_raw' ) ) {
	/**
	 * Stub of WordPress esc_url_raw() — a no-op pass-through for test input.
	 *
	 * @param string $url URL to sanitize.
	 * @return string Unmodified URL.
	 */
	function esc_url_raw( $url ) {
		return (string) $url;
	}
}

if ( ! function_exists( 'wp_json_encode' ) ) {
	/**
	 * Stub of WordPress wp_json_encode() — delegates to json_encode().
	 *
	 * @param mixed $data Data to encode.
	 * @return string|false Encoded JSON.
	 */
	function wp_json_encode( $data ) {
		return json_encode( $data ); // phpcs:ignore WordPress.WP.AlternativeFunctions.json_encode_json_encode -- test-only stub.
	}
}

if ( ! function_exists( 'sanitize_key' ) ) {
	/**
	 * Stub of WordPress sanitize_key().
	 *
	 * @param string $key Key to sanitize.
	 * @return string Lowercased key stripped to [a-z0-9_-].
	 */
	function sanitize_key( $key ) {
		$key = strtolower( (string) $key );
		return preg_replace( '/[^a-z0-9_\-]/', '', $key );
	}
}

// Minimal stubs so Conversions::send_payload()/send_test() can be driven
// black-box, asserting on the outgoing wp_remote_post() request — the
// third-party HTTP boundary where a stray test_event_code would actually
// leak into (or be missing from) a request. Tests seed option values via
// $GLOBALS['_fair_test_options'] and control the simulated Meta response via
// $GLOBALS['_fair_test_remote_post_response']; every call is recorded in
// $GLOBALS['_fair_test_remote_post_requests'].
if ( ! function_exists( 'get_option' ) ) {
	/**
	 * Stub of WordPress get_option() backed by $GLOBALS['_fair_test_options'].
	 *
	 * @param string $name          Option name.
	 * @param mixed  $default_value Value returned when the option is unset.
	 * @return mixed Stored value or the default.
	 */
	function get_option( $name, $default_value = false ) {
		$GLOBALS['_fair_test_option_reads'][] = $name;
		$options                              = isset( $GLOBALS['_fair_test_options'] ) ? $GLOBALS['_fair_test_options'] : array();
		return array_key_exists( $name, $options ) ? $options[ $name ] : $default_value;
	}
}

if ( ! function_exists( 'update_option' ) ) {
	/**
	 * Stub of WordPress update_option() backed by $GLOBALS['_fair_test_options'].
	 *
	 * @param string $name  Option name.
	 * @param mixed  $value Value to store.
	 * @return true
	 */
	function update_option( $name, $value ) {
		$GLOBALS['_fair_test_options'][ $name ] = $value;
		return true;
	}
}

if ( ! function_exists( 'wp_remote_post' ) ) {
	/**
	 * Stub of WordPress wp_remote_post(). Records every call and returns the
	 * response the test queued, defaulting to an accepted 200.
	 *
	 * @param string $url  Request URL.
	 * @param array  $args Request args.
	 * @return array|WP_Error
	 */
	function wp_remote_post( $url, $args = array() ) {
		$GLOBALS['_fair_test_remote_post_requests'][] = array(
			'url'  => $url,
			'args' => $args,
			// The WP-Cron schedule as it stood when the request went out.
			'cron' => $GLOBALS['_fair_test_cron'] ?? array(),
		);
		return isset( $GLOBALS['_fair_test_remote_post_response'] )
			? $GLOBALS['_fair_test_remote_post_response']
			: array(
				'response' => array( 'code' => 200 ),
				'body'     => '{}',
			);
	}
}

if ( ! function_exists( 'wp_remote_get' ) ) {
	/**
	 * Stub of WordPress wp_remote_get(). Records every call and answers with
	 * the next response queued in $GLOBALS['_fair_test_remote_get_responses'],
	 * defaulting to an empty 200.
	 *
	 * @param string $url  Request URL.
	 * @param array  $args Request args.
	 * @return array|WP_Error
	 */
	function wp_remote_get( $url, $args = array() ) {
		$GLOBALS['_fair_test_remote_get_requests'][] = array(
			'url'  => $url,
			'args' => $args,
		);
		return ! empty( $GLOBALS['_fair_test_remote_get_responses'] )
			? array_shift( $GLOBALS['_fair_test_remote_get_responses'] )
			: array(
				'response' => array( 'code' => 200 ),
				'body'     => '{}',
			);
	}
}

if ( ! function_exists( 'delete_option' ) ) {
	/**
	 * Stub of WordPress delete_option() backed by $GLOBALS['_fair_test_options'].
	 *
	 * @param string $name Option name.
	 * @return true
	 */
	function delete_option( $name ) {
		unset( $GLOBALS['_fair_test_options'][ $name ] );
		return true;
	}
}

if ( ! function_exists( 'wp_hash' ) ) {
	/**
	 * Stub of WordPress wp_hash() with a fixed test salt.
	 *
	 * @param string $data   Data to hash.
	 * @param string $scheme Salt scheme, unused.
	 * @return string
	 */
	function wp_hash( $data, $scheme = 'auth' ) {
		unset( $scheme );
		return hash_hmac( 'md5', (string) $data, 'fair-test-salt' );
	}
}

if ( ! function_exists( 'is_wp_error' ) ) {
	/**
	 * Stub of WordPress is_wp_error().
	 *
	 * @param mixed $thing Value to check.
	 * @return bool
	 */
	function is_wp_error( $thing ) {
		return $thing instanceof WP_Error;
	}
}

if ( ! function_exists( 'wp_remote_retrieve_response_code' ) ) {
	/**
	 * Stub of WordPress wp_remote_retrieve_response_code().
	 *
	 * @param array $response Response array.
	 * @return int
	 */
	function wp_remote_retrieve_response_code( $response ) {
		return (int) ( $response['response']['code'] ?? 0 );
	}
}

if ( ! function_exists( 'wp_remote_retrieve_body' ) ) {
	/**
	 * Stub of WordPress wp_remote_retrieve_body().
	 *
	 * @param array $response Response array.
	 * @return string
	 */
	function wp_remote_retrieve_body( $response ) {
		return (string) ( $response['body'] ?? '' );
	}
}

if ( ! function_exists( 'current_time' ) ) {
	/**
	 * Stub of WordPress current_time() — returns a fixed UTC timestamp so
	 * test history assertions are deterministic.
	 *
	 * @param string $type Format type ('mysql' or anything else for a Unix timestamp).
	 * @param bool   $gmt  Unused; the stub always returns UTC.
	 * @return string|int
	 */
	function current_time( $type, $gmt = false ) {
		unset( $gmt );
		return 'mysql' === $type ? '2026-01-01 00:00:00' : strtotime( '2026-01-01 00:00:00 UTC' );
	}
}

if ( ! function_exists( 'wp_generate_uuid4' ) ) {
	/**
	 * Stub of WordPress wp_generate_uuid4() — a random version 4 UUID, as
	 * core returns, so activation-ID validation accepts it.
	 *
	 * @return string
	 */
	function wp_generate_uuid4() {
		$bytes    = random_bytes( 16 );
		$bytes[6] = chr( ( ord( $bytes[6] ) & 0x0f ) | 0x40 );
		$bytes[8] = chr( ( ord( $bytes[8] ) & 0x3f ) | 0x80 );
		return vsprintf( '%s%s-%s-%s-%s-%s%s%s', str_split( bin2hex( $bytes ), 4 ) );
	}
}

if ( ! function_exists( 'wp_timezone' ) ) {
	/**
	 * Stub of WordPress wp_timezone() — UTC unless a test sets
	 * $GLOBALS['_fair_test_timezone'].
	 *
	 * @return DateTimeZone
	 */
	function wp_timezone() {
		return new DateTimeZone( $GLOBALS['_fair_test_timezone'] ?? 'UTC' );
	}
}

if ( ! function_exists( 'sanitize_text_field' ) ) {
	/**
	 * Stub of WordPress sanitize_text_field() — strips tags and trims.
	 *
	 * @param string $text Text.
	 * @return string
	 */
	function sanitize_text_field( $text ) {
		return trim( wp_strip_all_tags_stub( (string) $text ) );
	}

	/**
	 * Strip tags for the sanitize_text_field() stub.
	 *
	 * @param string $text Text.
	 * @return string
	 */
	function wp_strip_all_tags_stub( $text ) {
		return (string) preg_replace( '/<[^>]*>/', '', $text );
	}
}

if ( ! function_exists( 'wp_parse_url' ) ) {
	/**
	 * Stub of WordPress wp_parse_url() — delegates to parse_url().
	 *
	 * @param string $url       URL.
	 * @param int    $component Component, or -1 for all.
	 * @return mixed
	 */
	function wp_parse_url( $url, $component = -1 ) {
		return parse_url( $url, $component ); // phpcs:ignore WordPress.WP.AlternativeFunctions.parse_url_parse_url -- test-only stub.
	}
}

if ( ! function_exists( 'get_transient' ) ) {
	/**
	 * Stub of WordPress get_transient() backed by $GLOBALS['_fair_test_transients'].
	 *
	 * @param string $name Transient name.
	 * @return mixed Stored value or false.
	 */
	function get_transient( $name ) {
		return $GLOBALS['_fair_test_transients'][ $name ]['value'] ?? false;
	}
}

if ( ! function_exists( 'set_transient' ) ) {
	/**
	 * Stub of WordPress set_transient() that records the value and expiry.
	 *
	 * @param string $name       Transient name.
	 * @param mixed  $value      Value.
	 * @param int    $expiration Seconds until expiry.
	 * @return true
	 */
	function set_transient( $name, $value, $expiration = 0 ) {
		$GLOBALS['_fair_test_transients'][ $name ] = array(
			'value'      => $value,
			'expiration' => $expiration,
		);
		return true;
	}
}

// Hook registration stubs: every add_action()/add_filter() call is recorded
// in $GLOBALS['_fair_test_hooks'] as hook name => callbacks.
if ( ! function_exists( 'add_filter' ) ) {
	/**
	 * Stub of WordPress add_filter() that records the registration.
	 *
	 * @param string   $hook          Hook name.
	 * @param callable $callback      Callback.
	 * @param int      $priority      Priority (unused).
	 * @param int      $accepted_args Accepted args (unused).
	 * @return true
	 */
	function add_filter( $hook, $callback, $priority = 10, $accepted_args = 1 ) {
		unset( $priority, $accepted_args );
		$GLOBALS['_fair_test_hooks'][ $hook ][] = $callback;
		return true;
	}
}

if ( ! function_exists( 'add_action' ) ) {
	/**
	 * Stub of WordPress add_action() that records the registration.
	 *
	 * @param string   $hook          Hook name.
	 * @param callable $callback      Callback.
	 * @param int      $priority      Priority.
	 * @param int      $accepted_args Accepted args.
	 * @return true
	 */
	function add_action( $hook, $callback, $priority = 10, $accepted_args = 1 ) {
		return add_filter( $hook, $callback, $priority, $accepted_args );
	}
}

if ( ! defined( 'DAY_IN_SECONDS' ) ) {
	define( 'DAY_IN_SECONDS', 86400 );
}

if ( ! defined( 'MINUTE_IN_SECONDS' ) ) {
	define( 'MINUTE_IN_SECONDS', 60 );
}

if ( ! defined( 'ARRAY_A' ) ) {
	define( 'ARRAY_A', 'ARRAY_A' );
}

if ( ! function_exists( 'wp_date' ) ) {
	/**
	 * Stub of WordPress wp_date() — formats in UTC.
	 *
	 * @param string $format    Date format.
	 * @param int    $timestamp Unix timestamp.
	 * @return string
	 */
	function wp_date( $format, $timestamp = null ) {
		return gmdate( $format, null === $timestamp ? time() : $timestamp );
	}
}

// Cron stubs backed by a WP-Cron-shaped array in $GLOBALS['_fair_test_cron']
// (timestamp => hook => key => event). Like WP-Cron, a single event is
// refused as a duplicate within ten minutes of one with the same hook and
// arguments. Setting $GLOBALS['_fair_test_cron_fails'] makes scheduling fail.
if ( ! function_exists( '_get_cron_array' ) ) {
	/**
	 * Stub of WordPress _get_cron_array().
	 *
	 * @return array
	 */
	function _get_cron_array() {
		return $GLOBALS['_fair_test_cron'] ?? array();
	}
}

if ( ! function_exists( 'wp_next_scheduled' ) ) {
	/**
	 * Stub of WordPress wp_next_scheduled().
	 *
	 * @param string $hook Hook name.
	 * @param array  $args Event arguments.
	 * @return int|false
	 */
	function wp_next_scheduled( $hook, $args = array() ) {
		foreach ( _get_cron_array() as $timestamp => $hooks ) {
			if ( isset( $hooks[ $hook ][ md5( serialize( $args ) ) ] ) ) { // phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.serialize_serialize -- WP-Cron's own key.
				return $timestamp;
			}
		}
		return false;
	}
}

if ( ! function_exists( 'wp_schedule_single_event' ) ) {
	/**
	 * Stub of WordPress wp_schedule_single_event().
	 *
	 * @param int    $timestamp Run time.
	 * @param string $hook      Hook name.
	 * @param array  $args      Event arguments.
	 * @param bool   $wp_error  Whether to return a WP_Error on failure.
	 * @return bool|WP_Error
	 */
	function wp_schedule_single_event( $timestamp, $hook, $args = array(), $wp_error = false ) {
		if ( ! empty( $GLOBALS['_fair_test_cron_fails'] ) ) {
			return $wp_error ? new WP_Error( 'could_not_set', 'The cron event list could not be saved.' ) : false;
		}
		$key = md5( serialize( $args ) ); // phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.serialize_serialize -- WP-Cron's own key.
		foreach ( _get_cron_array() as $existing => $hooks ) {
			if ( abs( $existing - $timestamp ) <= 600 && isset( $hooks[ $hook ][ $key ] ) ) {
				return $wp_error ? new WP_Error( 'duplicate_event', 'A duplicate event already exists.' ) : false;
			}
		}
		$GLOBALS['_fair_test_cron'][ $timestamp ][ $hook ][ $key ] = array(
			'schedule' => false,
			'args'     => $args,
		);
		ksort( $GLOBALS['_fair_test_cron'] );
		return true;
	}
}

if ( ! function_exists( 'wp_unschedule_event' ) ) {
	/**
	 * Stub of WordPress wp_unschedule_event().
	 *
	 * @param int    $timestamp Run time.
	 * @param string $hook      Hook name.
	 * @param array  $args      Event arguments.
	 * @return bool
	 */
	function wp_unschedule_event( $timestamp, $hook, $args = array() ) {
		$key = md5( serialize( $args ) ); // phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.serialize_serialize -- WP-Cron's own key.
		if ( ! isset( $GLOBALS['_fair_test_cron'][ $timestamp ][ $hook ][ $key ] ) ) {
			return false;
		}
		unset( $GLOBALS['_fair_test_cron'][ $timestamp ][ $hook ][ $key ] );
		$GLOBALS['_fair_test_cron'][ $timestamp ] = array_filter( $GLOBALS['_fair_test_cron'][ $timestamp ] );
		$GLOBALS['_fair_test_cron']               = array_filter( $GLOBALS['_fair_test_cron'] );
		return true;
	}
}

if ( ! function_exists( 'wp_schedule_event' ) ) {
	/**
	 * Stub of WordPress wp_schedule_event(); fails like wp_schedule_single_event().
	 *
	 * @param int    $timestamp  First run.
	 * @param string $recurrence Recurrence name.
	 * @param string $hook       Hook name.
	 * @param array  $args       Event arguments.
	 * @param bool   $wp_error   Whether to return a WP_Error on failure.
	 * @return bool|WP_Error
	 */
	function wp_schedule_event( $timestamp, $recurrence, $hook, $args = array(), $wp_error = false ) {
		if ( ! empty( $GLOBALS['_fair_test_cron_fails'] ) ) {
			return $wp_error ? new WP_Error( 'could_not_set', 'The cron event list could not be saved.' ) : false;
		}
		$GLOBALS['_fair_test_cron'][ $timestamp ][ $hook ][ md5( serialize( $args ) ) ] = array( // phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.serialize_serialize -- WP-Cron's own key.
			'schedule' => $recurrence,
			'args'     => $args,
		);
		ksort( $GLOBALS['_fair_test_cron'] );
		return true;
	}
}

if ( ! function_exists( 'wp_unschedule_hook' ) ) {
	/**
	 * Stub of WordPress wp_unschedule_hook(): every event of a hook, whatever its arguments.
	 *
	 * @param string $hook Hook name.
	 * @return int Number of events removed.
	 */
	function wp_unschedule_hook( $hook ) {
		$count = 0;
		foreach ( _get_cron_array() as $timestamp => $hooks ) {
			$count += count( $hooks[ $hook ] ?? array() );
			unset( $GLOBALS['_fair_test_cron'][ $timestamp ][ $hook ] );
		}
		$GLOBALS['_fair_test_cron'] = array_filter( $GLOBALS['_fair_test_cron'] ?? array() );
		return $count;
	}
}

if ( ! function_exists( 'apply_filters' ) ) {
	/**
	 * Stub of WordPress apply_filters(): runs the callback registered in
	 * $GLOBALS['_fair_test_filters'][ $hook_name ], if any.
	 *
	 * @param string $hook_name Filter name.
	 * @param mixed  $value     Value to filter.
	 * @param mixed  ...$args   Extra arguments.
	 * @return mixed
	 */
	function apply_filters( $hook_name, $value, ...$args ) {
		$filters = isset( $GLOBALS['_fair_test_filters'] ) ? $GLOBALS['_fair_test_filters'] : array();
		return isset( $filters[ $hook_name ] ) ? $filters[ $hook_name ]( $value, ...$args ) : $value;
	}
}

if ( ! function_exists( 'absint' ) ) {
	/**
	 * Stub of WordPress absint().
	 *
	 * @param mixed $value Value.
	 * @return int
	 */
	function absint( $value ) {
		return abs( (int) $value );
	}
}

if ( ! function_exists( 'wp_check_invalid_utf8' ) ) {
	/**
	 * Stub of WordPress wp_check_invalid_utf8(): '' for invalid UTF-8, or
	 * the text with its invalid bytes replaced when stripping.
	 *
	 * @param string $text  Text.
	 * @param bool   $strip Strip invalid bytes instead.
	 * @return string
	 */
	function wp_check_invalid_utf8( $text, $strip = false ) {
		if ( mb_check_encoding( (string) $text, 'UTF-8' ) ) {
			return (string) $text;
		}
		return $strip ? mb_scrub( (string) $text, 'UTF-8' ) : '';
	}
}

if ( ! function_exists( 'add_option' ) ) {
	/**
	 * Stub of WordPress add_option() backed by $GLOBALS['_fair_test_options'],
	 * recording whether each option is autoloaded.
	 *
	 * @param string $name     Option name.
	 * @param mixed  $value    Value to store.
	 * @param string $unused   Deprecated argument.
	 * @param mixed  $autoload Whether to autoload.
	 * @return bool
	 */
	function add_option( $name, $value, $unused = '', $autoload = null ) {
		unset( $unused );
		if ( array_key_exists( $name, $GLOBALS['_fair_test_options'] ?? array() ) ) {
			return false;
		}
		$GLOBALS['_fair_test_options'][ $name ]  = $value;
		$GLOBALS['_fair_test_autoload'][ $name ] = $autoload;
		return true;
	}
}

if ( ! function_exists( 'wp_cache_delete' ) ) {
	/**
	 * Stub of WordPress wp_cache_delete(); the test options have no cache.
	 *
	 * @return bool
	 */
	function wp_cache_delete() {
		return true;
	}
}

require_once __DIR__ . '/Fair_Test_WP_Error.php';

if ( ! function_exists( 'delete_transient' ) ) {
	/**
	 * Stub of WordPress delete_transient().
	 *
	 * @param string $name Transient name.
	 * @return bool
	 */
	function delete_transient( $name ) {
		unset( $GLOBALS['_fair_test_transients'][ $name ] );
		return true;
	}
}

if ( ! function_exists( 'site_url' ) ) {
	/**
	 * Stub of WordPress site_url().
	 *
	 * @param string $path Path.
	 * @return string
	 */
	function site_url( $path = '' ) {
		return 'https://example.test' . ( '' !== $path ? '/' . ltrim( (string) $path, '/' ) : '' );
	}
}

if ( ! function_exists( 'admin_url' ) ) {
	/**
	 * Stub of WordPress admin_url().
	 *
	 * @param string $path Path.
	 * @return string
	 */
	function admin_url( $path = '' ) {
		return 'https://example.test/wp-admin/' . ltrim( (string) $path, '/' );
	}
}

if ( ! function_exists( 'get_bloginfo' ) ) {
	/**
	 * Stub of WordPress get_bloginfo().
	 *
	 * @param string $show Field.
	 * @return string
	 */
	function get_bloginfo( $show = '' ) {
		unset( $show );
		return 'Example &amp; Events';
	}
}

if ( ! function_exists( 'wp_specialchars_decode' ) ) {
	/**
	 * Stub of WordPress wp_specialchars_decode().
	 *
	 * @param string $text  Text.
	 * @param int    $quote Quote style.
	 * @return string
	 */
	function wp_specialchars_decode( $text, $quote = ENT_NOQUOTES ) {
		return htmlspecialchars_decode( (string) $text, $quote );
	}
}

if ( ! function_exists( 'untrailingslashit' ) ) {
	/**
	 * Stub of WordPress untrailingslashit().
	 *
	 * @param string $value Value.
	 * @return string
	 */
	function untrailingslashit( $value ) {
		return rtrim( (string) $value, '/\\' );
	}
}

if ( ! function_exists( 'wp_salt' ) ) {
	/**
	 * Stub of WordPress wp_salt().
	 *
	 * @param string $scheme Scheme.
	 * @return string
	 */
	function wp_salt( $scheme = 'auth' ) {
		return 'fee-test-salt-' . $scheme;
	}
}
