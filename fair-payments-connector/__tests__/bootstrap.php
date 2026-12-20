<?php
/**
 * PHPUnit bootstrap file
 *
 * @package FairPaymentsConnector
 */

// Load Composer autoloader.
require_once dirname( __DIR__ ) . '/vendor/autoload.php';

// Define WordPress constants if not already defined.
if ( ! defined( 'WPINC' ) ) {
	define( 'WPINC', 'wp-includes' );
}

// Minimal WordPress function stubs so MolliePaymentHandler::create_payment() can be
// driven black-box through its public API without a full WP bootstrap. Tests seed
// option values via $GLOBALS['_fair_test_options'] (raw stored values), and may
// set $GLOBALS['_fair_test_option_filters'] = array( 'read' => …, 'write' => … )
// to run option read/write filters the way WordPress would.
if ( ! function_exists( 'get_option' ) ) {
	/**
	 * Stub of WordPress get_option() backed by $GLOBALS['_fair_test_options'].
	 *
	 * @param string $name          Option name.
	 * @param mixed  $default_value Value returned when the option is unset.
	 * @return mixed Stored value or the default.
	 */
	function get_option( $name, $default_value = false ) {
		$options = isset( $GLOBALS['_fair_test_options'] ) ? $GLOBALS['_fair_test_options'] : array();
		if ( ! array_key_exists( $name, $options ) ) {
			return $default_value;
		}
		// Optional `option_{$name}` stand-in, e.g. ProtectedOptions::filter_read.
		return isset( $GLOBALS['_fair_test_option_filters']['read'] )
			? call_user_func( $GLOBALS['_fair_test_option_filters']['read'], $options[ $name ], $name )
			: $options[ $name ];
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
		// Optional `sanitize_option_{$name}` stand-in, e.g. ProtectedOptions::filter_write.
		if ( isset( $GLOBALS['_fair_test_option_filters']['write'] ) ) {
			$value = call_user_func( $GLOBALS['_fair_test_option_filters']['write'], $value, $name );
		}
		$GLOBALS['_fair_test_options'][ $name ] = $value;
		return true;
	}
}

if ( ! function_exists( 'wp_parse_args' ) ) {
	/**
	 * Stub of WordPress wp_parse_args().
	 *
	 * @param array|object $args     Values to merge with defaults.
	 * @param array        $defaults Defaults.
	 * @return array Merged arguments.
	 */
	function wp_parse_args( $args, $defaults = array() ) {
		$parsed = is_array( $args ) ? $args : (array) $args;
		return array_merge( $defaults, $parsed );
	}
}

if ( ! function_exists( '__' ) ) {
	/**
	 * Stub of WordPress __() — returns the string untranslated and records the
	 * text domain in $GLOBALS['_fair_test_gettext_domains'].
	 *
	 * @param string $text   Text to translate.
	 * @param string $domain Text domain.
	 * @return string
	 */
	function __( $text, $domain = 'default' ) {
		$GLOBALS['_fair_test_gettext_domains'][] = $domain;
		return $text;
	}
}

if ( ! function_exists( '_n' ) ) {
	/**
	 * Stub of WordPress _n() — returns the singular or plural form untranslated.
	 *
	 * @param string $single Singular text.
	 * @param string $plural Plural text.
	 * @param int    $number Number to compare against.
	 * @param string $domain Text domain (unused).
	 * @return string
	 */
	function _n( $single, $plural, $number, $domain = 'default' ) { // phpcs:ignore Generic.CodeAnalysis.UnusedFunctionParameter.FoundAfterLastUsed
		return 1 === (int) $number ? $single : $plural;
	}
}

if ( ! function_exists( 'esc_html__' ) ) {
	/**
	 * Stub of WordPress esc_html__() — returns the string untranslated.
	 *
	 * @param string $text   Text to translate.
	 * @param string $domain Text domain (unused).
	 * @return string
	 */
	function esc_html__( $text, $domain = 'default' ) { // phpcs:ignore Generic.CodeAnalysis.UnusedFunctionParameter.FoundAfterLastUsed
		return $text;
	}
}

if ( ! function_exists( 'esc_html' ) ) {
	/**
	 * Stub of WordPress esc_html() — returns the string unescaped.
	 *
	 * @param string $text Text to escape.
	 * @return string
	 */
	function esc_html( $text ) {
		return $text;
	}
}

if ( ! function_exists( 'home_url' ) ) {
	/**
	 * Stub of WordPress home_url().
	 *
	 * @param string $path Path appended to the home URL.
	 * @return string
	 */
	function home_url( $path = '' ) {
		return 'https://example.test' . $path;
	}
}

if ( ! function_exists( 'wp_json_encode' ) ) {
	/**
	 * Stub of WordPress wp_json_encode().
	 *
	 * @param mixed $data Data to encode.
	 * @return string|false
	 */
	function wp_json_encode( $data ) {
		// phpcs:ignore WordPress.WP.AlternativeFunctions.json_encode_json_encode
		return json_encode( $data );
	}
}

if ( ! function_exists( 'current_user_can' ) ) {
	/**
	 * Stub of WordPress current_user_can() backed by $GLOBALS['_fair_test_current_user_can'].
	 *
	 * Tests toggle this global to simulate an anonymous visitor (false, the
	 * default) vs. a capability-checked admin (true).
	 *
	 * @param string $capability Capability to check (ignored — tests set a single bool).
	 * @return bool
	 */
	function current_user_can( $capability ) { // phpcs:ignore Generic.CodeAnalysis.UnusedFunctionParameter.Found
		return ! empty( $GLOBALS['_fair_test_current_user_can'] );
	}
}

if ( ! function_exists( 'admin_url' ) ) {
	/**
	 * Stub of WordPress admin_url().
	 *
	 * @param string $path Path appended to the admin URL.
	 * @return string
	 */
	function admin_url( $path = '' ) {
		return 'https://example.test/wp-admin/' . ltrim( $path, '/' );
	}
}

if ( ! function_exists( 'wp_timezone' ) ) {
	/**
	 * Stub of WordPress wp_timezone() backed by $GLOBALS['_fair_test_timezone']
	 * (a timezone identifier), defaulting to UTC like a fresh WordPress site.
	 *
	 * @return DateTimeZone
	 */
	function wp_timezone() {
		return new DateTimeZone( isset( $GLOBALS['_fair_test_timezone'] ) ? $GLOBALS['_fair_test_timezone'] : 'UTC' );
	}
}

if ( ! function_exists( 'wp_date' ) ) {
	/**
	 * Stub of WordPress wp_date(): formats a timestamp in the site timezone
	 * (wp_timezone()), without translating month or day names.
	 *
	 * @param string   $format    PHP date format.
	 * @param int|null $timestamp Unix timestamp; defaults to now.
	 * @return string
	 */
	function wp_date( $format, $timestamp = null ) {
		$date = new DateTimeImmutable( '@' . ( null === $timestamp ? time() : (int) $timestamp ) );
		return $date->setTimezone( wp_timezone() )->format( $format );
	}
}

if ( ! function_exists( 'wp_salt' ) ) {
	/**
	 * Stub of WordPress wp_salt() backed by $GLOBALS['_fair_test_salt'], so a
	 * test can change the site's security keys.
	 *
	 * @param string $scheme Salt scheme.
	 * @return string
	 */
	function wp_salt( $scheme = 'auth' ) {
		return ( isset( $GLOBALS['_fair_test_salt'] ) ? $GLOBALS['_fair_test_salt'] : 'test-security-keys' ) . '|' . $scheme;
	}
}

if ( ! function_exists( 'wp_cache_delete' ) ) {
	/**
	 * Stub of WordPress wp_cache_delete() — there is no object cache in tests.
	 *
	 * @return bool
	 */
	function wp_cache_delete() {
		return true;
	}
}

require_once __DIR__ . '/Fair_Test_WP_Error.php';
require_once __DIR__ . '/Fair_Test_WP_REST.php';

if ( ! function_exists( 'get_current_user_id' ) ) {
	/**
	 * Stub of WordPress get_current_user_id() — no logged-in user in tests.
	 *
	 * @return int
	 */
	function get_current_user_id() {
		return 0;
	}
}

if ( ! function_exists( 'get_userdata' ) ) {
	/**
	 * Stub of WordPress get_userdata() backed by $GLOBALS['_fair_test_users'],
	 * a map of user ID => object with display_name/user_login.
	 *
	 * @param int $user_id User ID.
	 * @return object|false
	 */
	function get_userdata( $user_id ) {
		$users = isset( $GLOBALS['_fair_test_users'] ) ? $GLOBALS['_fair_test_users'] : array();
		return isset( $users[ $user_id ] ) ? $users[ $user_id ] : false;
	}
}

if ( ! function_exists( 'wp_generate_uuid4' ) ) {
	/**
	 * Stub of WordPress wp_generate_uuid4().
	 *
	 * @return string
	 */
	function wp_generate_uuid4() {
		return 'test-uuid-0000-0000-000000000000';
	}
}

if ( ! function_exists( 'sanitize_text_field' ) ) {
	/**
	 * Stub of WordPress sanitize_text_field() — returns the string trimmed.
	 *
	 * @param string $str String to sanitize.
	 * @return string
	 */
	function sanitize_text_field( $str ) {
		return trim( (string) $str );
	}
}

if ( ! function_exists( 'wp_unslash' ) ) {
	/**
	 * Stub of WordPress wp_unslash() — no-op (no magic quotes in tests).
	 *
	 * @param mixed $value Value to unslash.
	 * @return mixed
	 */
	function wp_unslash( $value ) {
		return $value;
	}
}

if ( ! defined( 'MINUTE_IN_SECONDS' ) ) {
	define( 'MINUTE_IN_SECONDS', 60 );
}

if ( ! function_exists( 'get_transient' ) ) {
	/**
	 * Stub of WordPress get_transient() backed by $GLOBALS['_fair_test_transients'].
	 *
	 * @param string $key Transient key.
	 * @return mixed Stored value, or false when unset.
	 */
	function get_transient( $key ) {
		$transients = isset( $GLOBALS['_fair_test_transients'] ) ? $GLOBALS['_fair_test_transients'] : array();
		return array_key_exists( $key, $transients ) ? $transients[ $key ] : false;
	}
}

if ( ! function_exists( 'set_transient' ) ) {
	/**
	 * Stub of WordPress set_transient() backed by $GLOBALS['_fair_test_transients'].
	 *
	 * @param string $key        Transient key.
	 * @param mixed  $value      Value to store.
	 * @param int    $expiration Expiration in seconds. Recorded in
	 *                           $GLOBALS['_fair_test_transient_ttls'];
	 *                           test transients never expire on their own.
	 * @return true
	 */
	function set_transient( $key, $value, $expiration = 0 ) {
		$GLOBALS['_fair_test_transients'][ $key ]     = $value;
		$GLOBALS['_fair_test_transient_ttls'][ $key ] = $expiration;
		return true;
	}
}

if ( ! function_exists( 'number_format_i18n' ) ) {
	/**
	 * Stub of WordPress number_format_i18n() — delegates to number_format()
	 * since tests run under the default (no locale-specific separators) case.
	 *
	 * @param float $number   Number to format.
	 * @param int   $decimals Number of decimal places.
	 * @return string
	 */
	function number_format_i18n( $number, $decimals = 0 ) {
		return number_format( (float) $number, $decimals );
	}
}

if ( ! function_exists( 'is_admin' ) ) {
	/**
	 * Stub of WordPress is_admin() backed by $GLOBALS['_fair_test_is_admin'].
	 * Defaults to true since these tests exercise admin-only code.
	 *
	 * @return bool
	 */
	function is_admin() {
		return ! isset( $GLOBALS['_fair_test_is_admin'] ) || ! empty( $GLOBALS['_fair_test_is_admin'] );
	}
}

if ( ! function_exists( 'add_query_arg' ) ) {
	/**
	 * Stub of WordPress add_query_arg() for the single key/value/url form.
	 *
	 * @param string $key   Query arg name.
	 * @param string $value Query arg value.
	 * @param string $url   Base URL.
	 * @return string
	 */
	function add_query_arg( $key, $value, $url ) {
		$separator = false === strpos( $url, '?' ) ? '?' : '&';
		return $url . $separator . rawurlencode( $key ) . '=' . rawurlencode( $value );
	}
}

if ( ! function_exists( 'esc_url' ) ) {
	/**
	 * Stub of WordPress esc_url().
	 *
	 * @param string $url Raw URL.
	 * @return string Escaped URL.
	 */
	function esc_url( $url ) {
		return htmlspecialchars( (string) $url, ENT_QUOTES );
	}
}

if ( ! function_exists( 'wp_kses' ) ) {
	/**
	 * Stub of WordPress wp_kses() — no-op, since tests only need the
	 * translatable string with its placeholder intact, not real sanitization.
	 *
	 * @param string       $content           Content to filter.
	 * @param array        $allowed_html      Allowed HTML elements (unused).
	 * @param array|string $allowed_protocols Allowed URL protocols (unused); matches core's signature.
	 * @return string
	 */
	function wp_kses( $content, $allowed_html, $allowed_protocols = array() ) { // phpcs:ignore Generic.CodeAnalysis.UnusedFunctionParameter.FoundAfterLastUsed
		return $content;
	}
}

if ( ! function_exists( 'wp_admin_notice' ) ) {
	/**
	 * Stub of WordPress wp_admin_notice() backed by
	 * $GLOBALS['_fair_test_admin_notices'], so tests can assert on the
	 * rendered message and args instead of parsing echoed markup.
	 *
	 * @param string $message Notice message (already escaped by the caller).
	 * @param array  $args    Notice args (type, dismissible, etc.).
	 * @return void
	 */
	function wp_admin_notice( $message, $args = array() ) {
		$GLOBALS['_fair_test_admin_notices'][] = array(
			'message' => $message,
			'args'    => $args,
		);
	}
}

if ( ! function_exists( 'get_current_screen' ) ) {
	/**
	 * Stub of WordPress get_current_screen() backed by
	 * $GLOBALS['_fair_test_current_screen'] (an object with a `post_type`
	 * property, or null when no screen is set).
	 *
	 * @return object|null
	 */
	function get_current_screen() {
		return isset( $GLOBALS['_fair_test_current_screen'] ) ? $GLOBALS['_fair_test_current_screen'] : null;
	}
}

// Notification and digest stubs: hooks are recorded, never run.
if ( ! function_exists( 'sanitize_email' ) ) {
	/**
	 * Stub of WordPress sanitize_email() — the address when it looks valid,
	 * otherwise an empty string.
	 *
	 * @param string $email Email address.
	 * @return string
	 */
	function sanitize_email( $email ) {
		$email = trim( (string) $email );
		return false === filter_var( $email, FILTER_VALIDATE_EMAIL ) ? '' : $email;
	}
}

// Time constants WordPress defines before plugins load.
foreach (
	array(
		'HOUR_IN_SECONDS' => 3600,
		'DAY_IN_SECONDS'  => 86400,
		'WEEK_IN_SECONDS' => 604800,
	) as $fair_test_constant => $fair_test_seconds
) {
	if ( ! defined( $fair_test_constant ) ) {
		define( $fair_test_constant, $fair_test_seconds );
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

if ( ! function_exists( 'add_action' ) ) {
	/**
	 * Stub of WordPress add_action() — hooks are not run in unit tests.
	 *
	 * @return bool
	 */
	function add_action() {
		return true;
	}
}

if ( ! function_exists( 'add_filter' ) ) {
	/**
	 * Stub of WordPress add_filter() — hooks are not run in unit tests.
	 *
	 * @return bool
	 */
	function add_filter() {
		return true;
	}
}

if ( ! function_exists( 'apply_filters' ) ) {
	/**
	 * Stub of WordPress apply_filters() — returns the value unfiltered, unless
	 * a test put a callback for the hook in $GLOBALS['_fair_test_filters'].
	 *
	 * @param string $hook_name Filter name.
	 * @param mixed  $value     Value to filter.
	 * @param mixed  ...$args   Further arguments passed to the callback.
	 * @return mixed
	 */
	function apply_filters( $hook_name, $value, ...$args ) {
		$filters = isset( $GLOBALS['_fair_test_filters'] ) ? $GLOBALS['_fair_test_filters'] : array();
		return isset( $filters[ $hook_name ] ) ? $filters[ $hook_name ]( $value, ...$args ) : $value;
	}
}

if ( ! function_exists( 'do_action' ) ) {
	/**
	 * Stub of WordPress do_action() with optional test listeners.
	 *
	 * @param string $hook_name Hook name.
	 * @param mixed  ...$args   Hook arguments.
	 * @return void
	 */
	function do_action( $hook_name, ...$args ) {
		if ( isset( $GLOBALS['_fair_test_actions'][ $hook_name ] ) ) {
			$GLOBALS['_fair_test_actions'][ $hook_name ]( ...$args );
		}
	}
}

if ( ! function_exists( 'absint' ) ) {
	/**
	 * Stub of WordPress absint().
	 *
	 * @param mixed $maybeint Value to convert.
	 * @return int
	 */
	function absint( $maybeint ) {
		return abs( (int) $maybeint );
	}
}

if ( ! function_exists( 'wp_generate_password' ) ) {
	/**
	 * Stub of WordPress wp_generate_password() — a fixed-character string of
	 * the requested length. Tests that need distinct values queue one
	 * character per call in $GLOBALS['_fair_test_password_chars'].
	 *
	 * @param int $length Password length.
	 * @return string
	 */
	function wp_generate_password( $length = 12 ) {
		$char = empty( $GLOBALS['_fair_test_password_chars'] ) ? 'a' : array_shift( $GLOBALS['_fair_test_password_chars'] );
		return str_repeat( $char, $length );
	}
}

if ( ! function_exists( 'home_url' ) ) {
	/**
	 * Stub of WordPress home_url().
	 *
	 * @return string
	 */
	function home_url() {
		return 'https://example.test';
	}
}

if ( ! function_exists( 'wp_parse_url' ) ) {
	/**
	 * Stub of WordPress wp_parse_url().
	 *
	 * @param string $url       URL to parse.
	 * @param int    $component Component to return.
	 * @return mixed
	 */
	function wp_parse_url( $url, $component = -1 ) {
		return parse_url( $url, $component ); // phpcs:ignore WordPress.WP.AlternativeFunctions.parse_url_parse_url -- this stub is the wrapper.
	}
}

if ( ! function_exists( 'current_time' ) ) {
	/**
	 * Stub of WordPress current_time() — always a GMT MySQL datetime.
	 *
	 * @return string
	 */
	function current_time() {
		return gmdate( 'Y-m-d H:i:s' );
	}
}

if ( ! function_exists( 'wp_schedule_single_event' ) ) {
	/**
	 * Stub of WordPress wp_schedule_single_event() — records the event.
	 *
	 * @param int    $timestamp Run time.
	 * @param string $hook      Hook name.
	 * @param array  $args      Hook arguments.
	 * @return bool
	 */
	function wp_schedule_single_event( $timestamp, $hook, $args = array() ) {
		$GLOBALS['_fair_test_single_events'][] = array(
			'timestamp' => $timestamp,
			'hook'      => $hook,
			'args'      => $args,
		);
		return true;
	}
}

if ( ! function_exists( 'wp_next_scheduled' ) ) {
	/**
	 * Stub of WordPress wp_next_scheduled() over $GLOBALS['_fair_test_cron'].
	 *
	 * @param string $hook Hook name.
	 * @param array  $args Hook arguments.
	 * @return int|false
	 */
	function wp_next_scheduled( $hook, $args = array() ) {
		foreach ( $GLOBALS['_fair_test_cron'] ?? array() as $event ) {
			if ( $event['hook'] === $hook && $event['args'] === $args ) {
				return $event['timestamp'];
			}
		}
		return false;
	}
}

if ( ! function_exists( 'wp_schedule_event' ) ) {
	/**
	 * Stub of WordPress wp_schedule_event() — records the recurring event.
	 *
	 * @param int    $timestamp  First run time.
	 * @param string $recurrence Schedule name.
	 * @param string $hook       Hook name.
	 * @param array  $args       Hook arguments.
	 * @param bool   $wp_error   Whether to return a WP_Error on failure.
	 * @return bool|WP_Error False, or a WP_Error when asked for one, for a
	 *                       hook listed in $GLOBALS['_fair_test_cron_fail'].
	 */
	function wp_schedule_event( $timestamp, $recurrence, $hook, $args = array(), $wp_error = false ) {
		if ( ! empty( $GLOBALS['_fair_test_cron_fail'][ $hook ] ) ) {
			return $wp_error ? new WP_Error( 'could_not_set', 'The cron event list could not be saved.' ) : false;
		}
		$GLOBALS['_fair_test_cron'][] = array(
			'timestamp'  => $timestamp,
			'recurrence' => $recurrence,
			'hook'       => $hook,
			'args'       => $args,
		);
		return true;
	}
}

if ( ! function_exists( 'wp_unschedule_hook' ) ) {
	/**
	 * Stub of WordPress wp_unschedule_hook() — removes every event of a hook,
	 * whatever its arguments.
	 *
	 * @param string $hook Hook name.
	 * @return int
	 */
	function wp_unschedule_hook( $hook ) {
		$before                     = count( $GLOBALS['_fair_test_cron'] ?? array() );
		$GLOBALS['_fair_test_cron'] = array_values(
			array_filter(
				$GLOBALS['_fair_test_cron'] ?? array(),
				function ( $event ) use ( $hook ) {
					return $event['hook'] !== $hook;
				}
			)
		);
		return $before - count( $GLOBALS['_fair_test_cron'] );
	}
}

if ( ! function_exists( 'sanitize_key' ) ) {
	/**
	 * Stub of WordPress sanitize_key().
	 *
	 * @param string $key Key to sanitize.
	 * @return string
	 */
	function sanitize_key( $key ) {
		return preg_replace( '/[^a-z0-9_\-]/', '', strtolower( (string) $key ) );
	}
}

if ( ! function_exists( 'wp_clear_scheduled_hook' ) ) {
	/**
	 * Stub of WordPress wp_clear_scheduled_hook() — removes events whose hook
	 * and arguments match exactly.
	 *
	 * @param string $hook Hook name.
	 * @param array  $args Hook arguments.
	 * @return int
	 */
	function wp_clear_scheduled_hook( $hook, $args = array() ) {
		$before                     = count( $GLOBALS['_fair_test_cron'] ?? array() );
		$GLOBALS['_fair_test_cron'] = array_values(
			array_filter(
				$GLOBALS['_fair_test_cron'] ?? array(),
				function ( $event ) use ( $hook, $args ) {
					return ! ( $event['hook'] === $hook && $event['args'] === $args );
				}
			)
		);
		return $before - count( $GLOBALS['_fair_test_cron'] );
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

if ( ! function_exists( 'wp_remote_post' ) ) {
	/**
	 * Stub of WordPress wp_remote_post() — returns the response a test put in
	 * $GLOBALS['_fair_test_remote_post'] and records the request.
	 *
	 * @param string $url  Request URL.
	 * @param array  $args Request arguments.
	 * @return array|WP_Error
	 */
	function wp_remote_post( $url, $args = array() ) {
		$GLOBALS['_fair_test_remote_requests'][] = array(
			'url'  => $url,
			'args' => $args,
		);
		return $GLOBALS['_fair_test_remote_post'] ?? new WP_Error( 'http_request_failed', 'No response configured.' );
	}
}

if ( ! function_exists( 'wp_remote_retrieve_body' ) ) {
	/**
	 * Stub of WordPress wp_remote_retrieve_body().
	 *
	 * @param array $response HTTP response.
	 * @return string
	 */
	function wp_remote_retrieve_body( $response ) {
		return is_array( $response ) && isset( $response['body'] ) ? $response['body'] : '';
	}
}

if ( ! function_exists( 'wp_remote_retrieve_response_code' ) ) {
	/**
	 * Stub of WordPress wp_remote_retrieve_response_code(). A queued response
	 * without a status code counts as 200, so tests only need its body.
	 *
	 * @param array|WP_Error $response HTTP response.
	 * @return int|string
	 */
	function wp_remote_retrieve_response_code( $response ) {
		if ( ! is_array( $response ) ) {
			return '';
		}
		return isset( $response['response']['code'] ) ? (int) $response['response']['code'] : 200;
	}
}

if ( ! function_exists( 'add_option' ) ) {
	/**
	 * Stub of WordPress add_option() backed by $GLOBALS['_fair_test_options'].
	 * Like core, it never replaces an option that already exists.
	 *
	 * @param string $name  Option name.
	 * @param mixed  $value Value to store.
	 * @return bool
	 */
	function add_option( $name, $value = '' ) {
		if ( array_key_exists( $name, $GLOBALS['_fair_test_options'] ?? array() ) ) {
			return false;
		}
		$GLOBALS['_fair_test_options'][ $name ] = $value;
		return true;
	}
}

if ( ! function_exists( 'rest_sanitize_boolean' ) ) {
	/**
	 * Stub of WordPress rest_sanitize_boolean(), with core's behavior.
	 *
	 * @param bool|string|int $value Value to sanitize.
	 * @return bool
	 */
	function rest_sanitize_boolean( $value ) {
		if ( is_string( $value ) ) {
			$value = strtolower( $value );
			if ( in_array( $value, array( 'false', '0' ), true ) ) {
				$value = false;
			}
		}
		return (bool) $value;
	}
}

if ( ! function_exists( 'remove_filter' ) ) {
	/**
	 * Stub of WordPress remove_filter() — hooks are not run in unit tests.
	 *
	 * @return bool
	 */
	function remove_filter() {
		return true;
	}
}

if ( ! function_exists( 'wp_specialchars_decode' ) ) {
	/**
	 * Stub of WordPress wp_specialchars_decode().
	 *
	 * @param string $text Text to decode.
	 * @return string
	 */
	function wp_specialchars_decode( $text ) {
		return htmlspecialchars_decode( (string) $text, ENT_QUOTES );
	}
}

if ( ! function_exists( 'wp_kses_post' ) ) {
	/**
	 * Stub of WordPress wp_kses_post() that drops script elements.
	 *
	 * @param string $html HTML.
	 * @return string
	 */
	function wp_kses_post( $html ) {
		return (string) preg_replace( '@<script[^>]*?>.*?</script>@si', '', (string) $html );
	}
}

if ( ! defined( 'ARRAY_A' ) ) {
	define( 'ARRAY_A', 'ARRAY_A' );
}

if ( ! function_exists( 'remove_action' ) ) {
	/**
	 * Stub of WordPress remove_action().
	 *
	 * @param string   $hook_name Hook name.
	 * @param callable $callback  Callback to remove.
	 * @param int      $priority  Hook priority.
	 * @return true
	 */
	function remove_action( $hook_name, $callback, $priority = 10 ) { // phpcs:ignore Generic.CodeAnalysis.UnusedFunctionParameter.FoundAfterLastUsed -- no-op stub, kept param-compatible with the real signature.
		return true;
	}
}

if ( ! function_exists( 'wp_mail' ) ) {
	/**
	 * Stub of WordPress wp_mail() that records each call in
	 * $GLOBALS['_fair_test_sent_emails'].
	 *
	 * @param string $to      Recipient email address.
	 * @param string $subject Email subject.
	 * @param string $message Email body.
	 * @return bool Always true.
	 */
	function wp_mail( $to, $subject, $message ) {
		$GLOBALS['_fair_test_sent_emails'][] = array(
			'to'      => $to,
			'subject' => $subject,
			'message' => $message,
		);
		return true;
	}
}

require_once __DIR__ . '/Fair_Test_WPDB.php';

// phpcs:ignore WordPress.WP.GlobalVariablesOverride.Prohibited -- test-only fake, no real $wpdb exists here.
$GLOBALS['wpdb'] = new Fair_Test_WPDB();
