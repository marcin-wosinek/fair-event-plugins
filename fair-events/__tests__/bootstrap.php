<?php
/**
 * PHPUnit bootstrap file
 *
 * @package FairEvents
 */

// Load Composer autoloader.
require_once dirname( __DIR__ ) . '/vendor/autoload.php';

// Define WordPress constants if not already defined.
if ( ! defined( 'WPINC' ) ) {
	define( 'WPINC', 'wp-includes' );
}

if ( ! defined( 'MINUTE_IN_SECONDS' ) ) {
	define( 'MINUTE_IN_SECONDS', 60 );
}

if ( ! defined( 'HOUR_IN_SECONDS' ) ) {
	define( 'HOUR_IN_SECONDS', 60 * MINUTE_IN_SECONDS );
}

if ( ! defined( 'DAY_IN_SECONDS' ) ) {
	define( 'DAY_IN_SECONDS', 24 * HOUR_IN_SECONDS );
}

if ( ! defined( 'YEAR_IN_SECONDS' ) ) {
	define( 'YEAR_IN_SECONDS', 365 * DAY_IN_SECONDS );
}

if ( ! defined( 'MB_IN_BYTES' ) ) {
	define( 'MB_IN_BYTES', 1048576 );
}

if ( ! defined( 'DB_NAME' ) ) {
	define( 'DB_NAME', 'fair_test' );
}

// Minimal WordPress function stubs so pure settings logic can be unit tested
// without a full WP bootstrap. Tests seed values via $GLOBALS['_fair_test_options'].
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

if ( ! function_exists( 'get_option' ) ) {
	/**
	 * Stub of WordPress get_option() backed by $GLOBALS['_fair_test_options'].
	 *
	 * @param string $name          Option name.
	 * @param mixed  $default_value  Value returned when the option is unset.
	 * @return mixed Stored value or the default.
	 */
	function get_option( $name, $default_value = false ) {
		$options = isset( $GLOBALS['_fair_test_options'] ) ? $GLOBALS['_fair_test_options'] : array();
		return array_key_exists( $name, $options ) ? $options[ $name ] : $default_value;
	}
}

if ( ! function_exists( 'update_option' ) ) {
	/**
	 * Stub of WordPress update_option() backed by $GLOBALS['_fair_test_options'].
	 * Also records each call in $GLOBALS['_fair_test_update_option_calls'] so
	 * tests can assert how many times (and with what option names) it ran.
	 *
	 * @param string $name     Option name.
	 * @param mixed  $value    Value to store.
	 * @param mixed  $autoload Recorded when a boolean ({@see fair_test_record_autoload()}).
	 * @return bool Always true.
	 */
	function update_option( $name, $value, $autoload = null ) {
		if ( ! isset( $GLOBALS['_fair_test_options'] ) ) {
			$GLOBALS['_fair_test_options'] = array();
		}
		$GLOBALS['_fair_test_options'][ $name ] = $value;
		fair_test_record_autoload( $name, $autoload );

		if ( ! isset( $GLOBALS['_fair_test_update_option_calls'] ) ) {
			$GLOBALS['_fair_test_update_option_calls'] = array();
		}
		$GLOBALS['_fair_test_update_option_calls'][] = $name;

		return true;
	}
}

if ( ! function_exists( 'delete_option' ) ) {
	/**
	 * Stub of WordPress delete_option() backed by $GLOBALS['_fair_test_options'].
	 *
	 * @param string $name Option name.
	 * @return bool Whether the option existed.
	 */
	function delete_option( $name ) {
		$existed = isset( $GLOBALS['_fair_test_options'] ) && array_key_exists( $name, $GLOBALS['_fair_test_options'] );
		unset( $GLOBALS['_fair_test_options'][ $name ], $GLOBALS['_fair_test_autoloaded'][ $name ] );
		return $existed;
	}
}

if ( ! function_exists( 'fair_test_record_autoload' ) ) {
	/**
	 * Record an explicit autoload choice in $GLOBALS['_fair_test_autoloaded'];
	 * null leaves it as it was.
	 *
	 * @param string    $name     Option name.
	 * @param bool|null $autoload Whether the option is preloaded.
	 * @return void
	 */
	function fair_test_record_autoload( $name, $autoload ) {
		if ( true === $autoload ) {
			$GLOBALS['_fair_test_autoloaded'][ $name ] = true;
		} elseif ( false === $autoload ) {
			unset( $GLOBALS['_fair_test_autoloaded'][ $name ] );
		}
	}
}

if ( ! function_exists( 'wp_load_alloptions' ) ) {
	/**
	 * Stub of WordPress wp_load_alloptions(): the stored options recorded as
	 * autoloaded.
	 *
	 * @return array
	 */
	function wp_load_alloptions() {
		$options = isset( $GLOBALS['_fair_test_options'] ) ? $GLOBALS['_fair_test_options'] : array();
		return array_intersect_key( $options, isset( $GLOBALS['_fair_test_autoloaded'] ) ? $GLOBALS['_fair_test_autoloaded'] : array() );
	}
}

if ( ! function_exists( 'wp_set_option_autoload' ) ) {
	/**
	 * Stub of WordPress wp_set_option_autoload().
	 *
	 * @param string $name     Option name.
	 * @param bool   $autoload Whether the option is preloaded.
	 * @return bool Whether the option exists.
	 */
	function wp_set_option_autoload( $name, $autoload ) {
		if ( ! isset( $GLOBALS['_fair_test_options'] ) || ! array_key_exists( $name, $GLOBALS['_fair_test_options'] ) ) {
			return false;
		}
		fair_test_record_autoload( $name, (bool) $autoload );
		return true;
	}
}

if ( ! function_exists( 'get_userdata' ) ) {
	/**
	 * Stub of WordPress get_userdata(): users from $GLOBALS['_fair_test_users'],
	 * keyed by ID.
	 *
	 * @param int $user_id User ID.
	 * @return object|false
	 */
	function get_userdata( $user_id ) {
		$users = isset( $GLOBALS['_fair_test_users'] ) ? $GLOBALS['_fair_test_users'] : array();
		return isset( $users[ (int) $user_id ] ) ? $users[ (int) $user_id ] : false;
	}
}

if ( ! function_exists( 'add_option' ) ) {
	/**
	 * Stub of WordPress add_option(): stores only an option that is not set yet.
	 *
	 * @param string $name     Option name.
	 * @param mixed  $value    Value to store.
	 * @param string $unused   Deprecated argument.
	 * @param mixed  $autoload Recorded when a boolean ({@see fair_test_record_autoload()}).
	 * @return bool Whether the option was added.
	 */
	function add_option( $name, $value = '', $unused = '', $autoload = null ) { // phpcs:ignore Generic.CodeAnalysis.UnusedFunctionParameter.Found -- signature matches WordPress.
		if ( isset( $GLOBALS['_fair_test_options'] ) && array_key_exists( $name, $GLOBALS['_fair_test_options'] ) ) {
			return false;
		}
		$GLOBALS['_fair_test_options'][ $name ] = $value;
		fair_test_record_autoload( $name, $autoload );
		return true;
	}
}

if ( ! function_exists( 'wp_cache_delete' ) ) {
	/**
	 * Stub of WordPress wp_cache_delete() — there is no object cache here.
	 *
	 * @param string $key   Cache key.
	 * @param string $group Cache group.
	 * @return bool
	 */
	function wp_cache_delete( $key, $group = '' ) { // phpcs:ignore Generic.CodeAnalysis.UnusedFunctionParameter -- signature matches WordPress.
		return true;
	}
}

if ( ! function_exists( 'wp_generate_uuid4' ) ) {
	/**
	 * Stub of WordPress wp_generate_uuid4().
	 *
	 * @return string
	 */
	function wp_generate_uuid4() {
		$hex = bin2hex( random_bytes( 16 ) );
		return sprintf( '%s-%s-4%s-a%s-%s', substr( $hex, 0, 8 ), substr( $hex, 8, 4 ), substr( $hex, 13, 3 ), substr( $hex, 17, 3 ), substr( $hex, 20, 12 ) );
	}
}

if ( ! function_exists( 'delete_metadata' ) ) {
	/**
	 * Stub of WordPress delete_metadata(), recording each call in
	 * $GLOBALS['_fair_test_deleted_metadata'].
	 *
	 * @param string $meta_type  Object type.
	 * @param int    $object_id  Object ID.
	 * @param string $meta_key   Meta key.
	 * @param mixed  $meta_value Meta value.
	 * @param bool   $delete_all Whether to delete for every object.
	 * @return bool Always true.
	 */
	function delete_metadata( $meta_type, $object_id, $meta_key, $meta_value = '', $delete_all = false ) {
		$GLOBALS['_fair_test_deleted_metadata'][] = array( $meta_type, $object_id, $meta_key, $meta_value, $delete_all );
		return true;
	}
}

if ( ! function_exists( 'do_action' ) ) {
	/**
	 * Stub of WordPress do_action(), recording dispatched hook arguments.
	 *
	 * @param string $hook_name Hook name.
	 * @param mixed  ...$args   Hook arguments.
	 * @return void
	 */
	function do_action( $hook_name, ...$args ) {
		$GLOBALS['_fair_test_actions'][ $hook_name ][] = $args;
	}
}

if ( ! function_exists( 'get_permalink' ) ) {
	/**
	 * Stub of WordPress get_permalink() — deterministic URL from a post ID.
	 *
	 * @param int $post_id Post ID.
	 * @return string Fake permalink.
	 */
	function get_permalink( $post_id ) {
		return 'https://example.com/?p=' . (int) $post_id;
	}
}

if ( ! function_exists( 'get_the_title' ) ) {
	/**
	 * Stub of WordPress get_the_title() — deterministic title from a post ID.
	 *
	 * @param int $post_id Post ID.
	 * @return string Fake title.
	 */
	function get_the_title( $post_id ) {
		return 'Post ' . (int) $post_id;
	}
}

if ( ! function_exists( 'get_post_status' ) ) {
	/**
	 * Stub of WordPress get_post_status() backed by
	 * $GLOBALS['_fair_test_post_status'][ $post_id ]. Defaults to 'publish'
	 * when the post id isn't seeded.
	 *
	 * @param int $post_id Post ID.
	 * @return string Post status.
	 */
	function get_post_status( $post_id ) {
		$statuses = isset( $GLOBALS['_fair_test_post_status'] ) ? $GLOBALS['_fair_test_post_status'] : array();
		return $statuses[ (int) $post_id ] ?? 'publish';
	}
}

if ( ! function_exists( 'wp_http_validate_url' ) ) {
	/**
	 * Stub of WordPress wp_http_validate_url() — delegates to PHP's
	 * filter_var(), sufficient for the http(s)-scheme validation this
	 * bootstrap's controllers perform (real WP additionally rejects
	 * private/reserved IPs, which is out of scope for these unit tests).
	 *
	 * @param string $url URL to validate.
	 * @return string|false The URL when it looks valid, false otherwise.
	 */
	function wp_http_validate_url( $url ) {
		if ( ! is_string( $url ) || '' === $url ) {
			return false;
		}
		return filter_var( $url, FILTER_VALIDATE_URL ) ? $url : false;
	}
}

if ( ! function_exists( 'wp_parse_str' ) ) {
	/**
	 * Stub of WordPress wp_parse_str().
	 *
	 * @param string $input  Query string.
	 * @param array  $result Parsed values.
	 * @return void
	 */
	function wp_parse_str( $input, &$result ) {
		parse_str( $input, $result );
	}
}

if ( ! function_exists( 'wp_parse_url' ) ) {
	/**
	 * Stub of WordPress wp_parse_url() — delegates to PHP's parse_url().
	 *
	 * @param string $url       URL to parse.
	 * @param int    $component PHP_URL_* component constant, or -1 for all.
	 * @return mixed Parsed component value, or array/false per parse_url().
	 */
	function wp_parse_url( $url, $component = -1 ) {
		return parse_url( $url, $component ); // phpcs:ignore WordPress.WP.AlternativeFunctions.parse_url_parse_url -- stub implements wp_parse_url() itself.
	}
}

if ( ! function_exists( 'wp_timezone' ) ) {
	/**
	 * Stub of WordPress wp_timezone() — UTC by default, overridable via
	 * $GLOBALS['_fair_test_timezone'] for timezone-sensitive tests.
	 *
	 * @return \DateTimeZone Site timezone.
	 */
	function wp_timezone() {
		$timezone = isset( $GLOBALS['_fair_test_timezone'] ) ? $GLOBALS['_fair_test_timezone'] : 'UTC';

		return new \DateTimeZone( $timezone );
	}
}

if ( ! function_exists( 'wp_timezone_string' ) ) {
	/**
	 * Stub of WordPress wp_timezone_string() — UTC by default, overridable via
	 * $GLOBALS['_fair_test_timezone'] (same backing global as wp_timezone()).
	 *
	 * @return string Site timezone string, e.g. 'America/New_York'.
	 */
	function wp_timezone_string() {
		return isset( $GLOBALS['_fair_test_timezone'] ) ? $GLOBALS['_fair_test_timezone'] : 'UTC';
	}
}

if ( ! function_exists( 'wp_date' ) ) {
	/**
	 * Stub of WordPress wp_date() — formats a timestamp in the site timezone
	 * (via wp_timezone(), overridable through $GLOBALS['_fair_test_timezone']).
	 * No locale/i18n handling — always formats in the default PHP locale.
	 *
	 * @param string             $format    date() format string.
	 * @param int|null           $timestamp Unix timestamp; defaults to now.
	 * @param \DateTimeZone|null $timezone  Timezone to format in; defaults to the site timezone.
	 * @return string Formatted date.
	 */
	function wp_date( $format, $timestamp = null, $timezone = null ) {
		if ( null === $timestamp ) {
			$timestamp = time();
		}

		if ( ! $timezone instanceof \DateTimeZone ) {
			$timezone = wp_timezone();
		}

		$datetime = new \DateTime( '@' . $timestamp );
		$datetime->setTimezone( $timezone );

		return $datetime->format( $format );
	}
}

if ( ! function_exists( 'absint' ) ) {
	/**
	 * Stub of WordPress absint().
	 *
	 * @param mixed $value Value to cast.
	 * @return int Non-negative integer.
	 */
	function absint( $value ) {
		return abs( (int) $value );
	}
}

if ( ! function_exists( 'wp_unslash' ) ) {
	/**
	 * Stub of WordPress wp_unslash() — a no-op for test input (no magic quotes).
	 *
	 * @param mixed $value Value to unslash.
	 * @return mixed Unmodified value.
	 */
	function wp_unslash( $value ) {
		return $value;
	}
}

if ( ! function_exists( 'sanitize_text_field' ) ) {
	/**
	 * Stub of WordPress sanitize_text_field() — trims whitespace only.
	 *
	 * @param string $value Value to sanitize.
	 * @return string Trimmed value.
	 */
	function sanitize_text_field( $value ) {
		return trim( (string) $value );
	}
}

if ( ! function_exists( 'sanitize_textarea_field' ) ) {
	/**
	 * Stub of WordPress sanitize_textarea_field() — trims, keeps line breaks.
	 *
	 * @param string $value Value to sanitize.
	 * @return string Trimmed value.
	 */
	function sanitize_textarea_field( $value ) {
		return trim( (string) $value );
	}
}

if ( ! function_exists( 'current_time' ) ) {
	/**
	 * Stub of WordPress current_time() — tests override via $GLOBALS['_fair_test_now'].
	 *
	 * @param string $type Format type, e.g. 'mysql' or a date() format string.
	 * @return string Formatted current (or overridden) time.
	 */
	function current_time( $type ) {
		$now = isset( $GLOBALS['_fair_test_now'] ) ? $GLOBALS['_fair_test_now'] : time();

		if ( 'mysql' === $type ) {
			return gmdate( 'Y-m-d H:i:s', $now );
		}

		return gmdate( $type, $now );
	}
}

if ( ! function_exists( 'esc_url' ) ) {
	/**
	 * Stub of WordPress esc_url() — a no-op pass-through for test input.
	 *
	 * @param string $url URL to sanitize.
	 * @return string Unmodified URL.
	 */
	function esc_url( $url ) {
		return (string) $url;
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

if ( ! function_exists( 'home_url' ) ) {
	/**
	 * Stub of WordPress home_url() — overridable via $GLOBALS['_fair_test_home_url'].
	 *
	 * @param string $path Path to append.
	 * @return string Fake home URL.
	 */
	function home_url( $path = '' ) {
		$base = isset( $GLOBALS['_fair_test_home_url'] ) ? $GLOBALS['_fair_test_home_url'] : 'https://example.com';
		return $base . $path;
	}
}

if ( ! function_exists( 'get_site_url' ) ) {
	/**
	 * Stub of WordPress get_site_url() — the same address as home_url().
	 *
	 * @return string Fake site URL.
	 */
	function get_site_url() {
		return home_url();
	}
}

if ( ! function_exists( 'get_bloginfo' ) ) {
	/**
	 * Stub of WordPress get_bloginfo() — overridable via $GLOBALS['_fair_test_bloginfo'].
	 *
	 * @param string $show Which value to retrieve.
	 * @return string Fake site info.
	 */
	function get_bloginfo( $show = '' ) {
		$values = isset( $GLOBALS['_fair_test_bloginfo'] ) ? $GLOBALS['_fair_test_bloginfo'] : array();
		return isset( $values[ $show ] ) ? $values[ $show ] : 'Test Site';
	}
}

if ( ! function_exists( 'get_theme_mod' ) ) {
	/**
	 * Stub of WordPress get_theme_mod() backed by $GLOBALS['_fair_test_theme_mods'].
	 *
	 * @param string $name          Theme mod name.
	 * @param mixed  $default_value Value returned when the mod is unset.
	 * @return mixed Stored value or the default.
	 */
	function get_theme_mod( $name, $default_value = false ) {
		$mods = isset( $GLOBALS['_fair_test_theme_mods'] ) ? $GLOBALS['_fair_test_theme_mods'] : array();
		return array_key_exists( $name, $mods ) ? $mods[ $name ] : $default_value;
	}
}

if ( ! function_exists( 'wp_get_attachment_image_url' ) ) {
	/**
	 * Stub of WordPress wp_get_attachment_image_url() backed by
	 * $GLOBALS['_fair_test_attachment_urls'].
	 *
	 * @param int    $attachment_id Attachment ID.
	 * @param string $size          Image size.
	 * @return string|false Stored URL, or false when the attachment is "gone".
	 */
	function wp_get_attachment_image_url( $attachment_id, $size = 'thumbnail' ) { // phpcs:ignore Generic.CodeAnalysis.UnusedFunctionParameter.FoundAfterLastUsed -- signature matches WordPress.
		$urls = isset( $GLOBALS['_fair_test_attachment_urls'] ) ? $GLOBALS['_fair_test_attachment_urls'] : array();
		return array_key_exists( $attachment_id, $urls ) ? $urls[ $attachment_id ] : false;
	}
}

if ( ! function_exists( 'sanitize_email' ) ) {
	/**
	 * Stub of WordPress sanitize_email() — trims whitespace only.
	 *
	 * @param string $email Email to sanitize.
	 * @return string Trimmed value.
	 */
	function sanitize_email( $email ) {
		return trim( (string) $email );
	}
}

if ( ! function_exists( 'is_email' ) ) {
	/**
	 * Stub of WordPress is_email() — delegates to PHP's filter_var().
	 *
	 * @param string $email Email to validate.
	 * @return string|false The email when valid, false otherwise.
	 */
	function is_email( $email ) {
		return filter_var( $email, FILTER_VALIDATE_EMAIL ) ? $email : false;
	}
}

if ( ! function_exists( 'wp_attachment_is_image' ) ) {
	/**
	 * Stub of WordPress wp_attachment_is_image() backed by
	 * $GLOBALS['_fair_test_image_attachments'] (a list of "valid image" IDs).
	 *
	 * @param int $attachment_id Attachment ID.
	 * @return bool Whether the attachment ID is a registered test image.
	 */
	function wp_attachment_is_image( $attachment_id ) {
		$ids = isset( $GLOBALS['_fair_test_image_attachments'] ) ? $GLOBALS['_fair_test_image_attachments'] : array();
		return in_array( (int) $attachment_id, $ids, true );
	}
}

if ( ! function_exists( 'apply_filters' ) ) {
	/**
	 * Stub of WordPress apply_filters(). Passes through unmodified unless a
	 * test registered a callback for this tag in
	 * $GLOBALS['_fair_test_filters'][ $tag ], in which case that callback runs.
	 *
	 * @param string $tag   Filter name.
	 * @param mixed  $value Value to filter.
	 * @param mixed  ...$args Further arguments handed to the callback.
	 * @return mixed Filtered (or unmodified) value.
	 */
	function apply_filters( $tag, $value, ...$args ) {
		if ( isset( $GLOBALS['_fair_test_filters'][ $tag ] ) ) {
			return call_user_func( $GLOBALS['_fair_test_filters'][ $tag ], $value, ...$args );
		}
		return $value;
	}
}

if ( ! function_exists( 'wp_parse_args' ) ) {
	/**
	 * Stub of WordPress wp_parse_args() — array-only merge (test inputs never
	 * pass an object or query string here).
	 *
	 * @param array $args     Values to parse.
	 * @param array $defaults Defaults to merge under.
	 * @return array Merged arguments.
	 */
	function wp_parse_args( $args, $defaults = array() ) {
		return array_merge( $defaults, (array) $args );
	}
}

if ( ! function_exists( 'add_query_arg' ) ) {
	/**
	 * Minimal stub of WordPress add_query_arg() for a single key/value pair.
	 *
	 * @param string $key   Query arg name.
	 * @param mixed  $value Query arg value.
	 * @param string $url   URL to append to.
	 * @return string Decorated URL.
	 */
	function add_query_arg( $key, $value, $url ) {
		$separator = ( false === strpos( $url, '?' ) ) ? '?' : '&';
		return $url . $separator . rawurlencode( $key ) . '=' . rawurlencode( $value );
	}
}

if ( ! function_exists( 'wp_remote_get' ) ) {
	/**
	 * Stub of WordPress wp_remote_get() backed by
	 * $GLOBALS['_fair_test_remote_responses'][ $url ] (a raw response array
	 * with 'response' => [ 'code' => int ] and 'body' => string). Defaults to
	 * an HTTP 200 with an empty body when the URL is not seeded.
	 *
	 * @param string $url  URL to fetch.
	 * @param array  $args Request args (ignored by this stub).
	 * @return array Raw response array, matching the shape wp_remote_* readers expect.
	 */
	function wp_remote_get( $url, $args = array() ) { // phpcs:ignore Generic.CodeAnalysis.UnusedFunctionParameter.FoundAfterLastUsed -- signature matches WordPress.
		$responses = isset( $GLOBALS['_fair_test_remote_responses'] ) ? $GLOBALS['_fair_test_remote_responses'] : array();

		return array_key_exists( $url, $responses )
			? $responses[ $url ]
			: array(
				'response' => array( 'code' => 200 ),
				'body'     => '',
			);
	}
}

if ( ! function_exists( 'wp_safe_remote_get' ) ) {
	/**
	 * Stub of WordPress wp_safe_remote_get() — delegates to the wp_remote_get()
	 * stub above (this bootstrap has no notion of "unsafe" URL rejection;
	 * seed $GLOBALS['_fair_test_remote_responses'][ $url ] with a WP_Error to
	 * simulate that outcome). Each call is recorded in
	 * $GLOBALS['_fair_test_remote_requests'] so tests can assert its args.
	 *
	 * @param string $url  URL to fetch.
	 * @param array  $args Request args (recorded, otherwise ignored).
	 * @return array|WP_Error Raw response array, or a seeded WP_Error.
	 */
	function wp_safe_remote_get( $url, $args = array() ) {
		$GLOBALS['_fair_test_remote_requests'][] = array(
			'url'  => $url,
			'args' => $args,
		);

		return wp_remote_get( $url, $args );
	}
}

if ( ! function_exists( 'wp_remote_retrieve_header' ) ) {
	/**
	 * Stub of WordPress wp_remote_retrieve_header() backed by a response
	 * array's 'headers' key (a plain associative array in test fixtures).
	 *
	 * @param array  $response Raw response array from wp_remote_get().
	 * @param string $header   Header name to read.
	 * @return string Header value, or empty string if absent.
	 */
	function wp_remote_retrieve_header( $response, $header ) {
		return isset( $response['headers'][ $header ] ) ? $response['headers'][ $header ] : '';
	}
}

if ( ! function_exists( 'is_wp_error' ) ) {
	/**
	 * Stub of WordPress is_wp_error() — no WP_Error stub class exists here, so
	 * this always returns false (the "instanceof" check against a class that
	 * doesn't exist is valid PHP and simply never matches).
	 *
	 * @param mixed $thing Value to check.
	 * @return bool Always false.
	 */
	function is_wp_error( $thing ) {
		return $thing instanceof \WP_Error;
	}
}

if ( ! function_exists( 'wp_remote_retrieve_response_code' ) ) {
	/**
	 * Stub of WordPress wp_remote_retrieve_response_code().
	 *
	 * @param array $response Raw response array from wp_remote_get().
	 * @return int HTTP status code, or 0 if absent.
	 */
	function wp_remote_retrieve_response_code( $response ) {
		return isset( $response['response']['code'] ) ? (int) $response['response']['code'] : 0;
	}
}

if ( ! function_exists( 'wp_remote_retrieve_body' ) ) {
	/**
	 * Stub of WordPress wp_remote_retrieve_body().
	 *
	 * @param array $response Raw response array from wp_remote_get().
	 * @return string Response body, or empty string if absent.
	 */
	function wp_remote_retrieve_body( $response ) {
		return isset( $response['body'] ) ? $response['body'] : '';
	}
}

if ( ! function_exists( '__' ) ) {
	/**
	 * Stub of WordPress __() — returns the string untranslated.
	 *
	 * @param string $text   Text to translate.
	 * @param string $domain Text domain (unused).
	 * @return string
	 */
	function __( $text, $domain = 'default' ) { // phpcs:ignore Generic.CodeAnalysis.UnusedFunctionParameter.FoundAfterLastUsed
		return $text;
	}
}

if ( ! function_exists( '_n' ) ) {
	/**
	 * Stub of WordPress _n() — English singular/plural selection, untranslated.
	 *
	 * @param string $single Singular form.
	 * @param string $plural Plural form.
	 * @param int    $number Count deciding the form.
	 * @param string $domain Text domain (unused).
	 * @return string
	 */
	function _n( $single, $plural, $number, $domain = 'default' ) { // phpcs:ignore Generic.CodeAnalysis.UnusedFunctionParameter.FoundAfterLastUsed
		return 1 === (int) $number ? $single : $plural;
	}
}

if ( ! function_exists( '_x' ) ) {
	/**
	 * Stub of WordPress _x() — returns the string untranslated.
	 *
	 * @param string $text    Text to translate.
	 * @param string $context Translator context (unused).
	 * @param string $domain  Text domain (unused).
	 * @return string
	 */
	function _x( $text, $context, $domain = 'default' ) { // phpcs:ignore Generic.CodeAnalysis.UnusedFunctionParameter.FoundAfterLastUsed
		return $text;
	}
}

if ( ! function_exists( 'esc_html__' ) ) {
	/**
	 * Stub of WordPress esc_html__().
	 *
	 * @param string $text   Text to translate/escape.
	 * @param string $domain Text domain (unused).
	 * @return string HTML-escaped text.
	 */
	function esc_html__( $text, $domain = 'default' ) { // phpcs:ignore Generic.CodeAnalysis.UnusedFunctionParameter.FoundAfterLastUsed
		return esc_html( $text );
	}
}

if ( ! function_exists( 'esc_html' ) ) {
	/**
	 * Stub of WordPress esc_html().
	 *
	 * @param string $text Text to escape.
	 * @return string HTML-escaped text.
	 */
	function esc_html( $text ) {
		return htmlspecialchars( (string) $text, ENT_QUOTES );
	}
}

if ( ! function_exists( 'esc_html_e' ) ) {
	/**
	 * Stub of WordPress esc_html_e().
	 *
	 * @param string $text   Text to translate/escape.
	 * @param string $domain Text domain (unused).
	 * @return void
	 */
	function esc_html_e( $text, $domain = 'default' ) { // phpcs:ignore Generic.CodeAnalysis.UnusedFunctionParameter.FoundAfterLastUsed
		echo esc_html( $text );
	}
}

if ( ! function_exists( 'esc_attr' ) ) {
	/**
	 * Stub of WordPress esc_attr().
	 *
	 * @param string $text Attribute value to escape.
	 * @return string HTML-escaped attribute value.
	 */
	function esc_attr( $text ) {
		return htmlspecialchars( (string) $text, ENT_QUOTES );
	}
}

if ( ! function_exists( 'wp_specialchars_decode' ) ) {
	/**
	 * Stub of WordPress wp_specialchars_decode() — delegates to htmlspecialchars_decode().
	 *
	 * @param string $text        Text to decode.
	 * @param mixed  $quote_style Quote style (ignored by the stub).
	 * @return string Decoded text.
	 */
	function wp_specialchars_decode( $text, $quote_style = ENT_NOQUOTES ) { // phpcs:ignore Generic.CodeAnalysis.UnusedFunctionParameter.FoundAfterLastUsed -- stub always decodes with ENT_QUOTES.
		return htmlspecialchars_decode( (string) $text, ENT_QUOTES );
	}
}

if ( ! function_exists( 'add_filter' ) ) {
	/**
	 * Stub of WordPress add_filter() — nothing in this bootstrap calls a real
	 * apply_filters() against registered filters. Callbacks are only counted
	 * per hook in $GLOBALS['_fair_test_filters'], so a test can check that a
	 * temporary filter was removed again.
	 *
	 * @param string   $hook_name     Hook name.
	 * @param callable $callback      Callback.
	 * @param int      $priority      Priority (unused by the stub).
	 * @param int      $accepted_args Number of accepted args (unused by the stub).
	 * @return true
	 */
	function add_filter( $hook_name, $callback, $priority = 10, $accepted_args = 1 ) { // phpcs:ignore Generic.CodeAnalysis.UnusedFunctionParameter.FoundAfterLastUsed -- counting stub.
		$GLOBALS['_fair_test_filters'][ $hook_name ] = ( $GLOBALS['_fair_test_filters'][ $hook_name ] ?? 0 ) + 1;
		return true;
	}
}

if ( ! function_exists( 'remove_filter' ) ) {
	/**
	 * Stub of WordPress remove_filter() — lowers the hook's count in
	 * $GLOBALS['_fair_test_filters'].
	 *
	 * @param string   $hook_name Hook name.
	 * @param callable $callback  Callback.
	 * @param int      $priority  Priority (unused by the stub).
	 * @return true
	 */
	function remove_filter( $hook_name, $callback, $priority = 10 ) { // phpcs:ignore Generic.CodeAnalysis.UnusedFunctionParameter.FoundAfterLastUsed -- counting stub.
		$GLOBALS['_fair_test_filters'][ $hook_name ] = ( $GLOBALS['_fair_test_filters'][ $hook_name ] ?? 0 ) - 1;
		return true;
	}
}

if ( ! function_exists( 'number_format_i18n' ) ) {
	/**
	 * Stub of WordPress number_format_i18n() — delegates to PHP's number_format()
	 * without locale-specific separators, sufficient for deterministic tests.
	 *
	 * @param float $number   Number to format.
	 * @param int   $decimals Number of decimal points.
	 * @return string Formatted number.
	 */
	function number_format_i18n( $number, $decimals = 0 ) {
		return number_format( (float) $number, $decimals );
	}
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

if ( ! function_exists( 'delete_transient' ) ) {
	/**
	 * Stub of WordPress delete_transient() backed by $GLOBALS['_fair_test_transients'].
	 *
	 * @param string $key Transient name.
	 * @return bool Whether the transient existed.
	 */
	function delete_transient( $key ) {
		$existed = isset( $GLOBALS['_fair_test_transients'] ) && array_key_exists( $key, $GLOBALS['_fair_test_transients'] );
		unset( $GLOBALS['_fair_test_transients'][ $key ] );
		return $existed;
	}
}

if ( ! function_exists( 'set_transient' ) ) {
	/**
	 * Stub of WordPress set_transient() backed by $GLOBALS['_fair_test_transients'].
	 * Expiration is ignored — tests that need expiry semantics unset the key
	 * directly on $GLOBALS['_fair_test_transients'].
	 *
	 * @param string $key        Transient key.
	 * @param mixed  $value      Value to store.
	 * @param int    $expiration Expiration in seconds (ignored by the stub).
	 * @return bool Always true.
	 */
	function set_transient( $key, $value, $expiration = 0 ) { // phpcs:ignore Generic.CodeAnalysis.UnusedFunctionParameter.FoundAfterLastUsed -- stub ignores expiry.
		if ( ! isset( $GLOBALS['_fair_test_transients'] ) ) {
			$GLOBALS['_fair_test_transients'] = array();
		}
		$GLOBALS['_fair_test_transients'][ $key ] = $value;
		return true;
	}
}

if ( ! function_exists( 'wp_json_encode' ) ) {
	/**
	 * Stub of WordPress wp_json_encode() — delegates to PHP's json_encode().
	 *
	 * @param mixed $data Data to encode.
	 * @return string|false JSON-encoded string, or false on failure.
	 */
	function wp_json_encode( $data ) {
		return json_encode( $data ); // phpcs:ignore WordPress.WP.AlternativeFunctions.json_encode_json_encode -- stub implements wp_json_encode() itself.
	}
}

if ( ! function_exists( 'wp_mail' ) ) {
	/**
	 * Stub of WordPress wp_mail() recording each send into
	 * $GLOBALS['_fair_test_sent_emails'] so tests can assert on subject/message.
	 * Throws instead while $GLOBALS['_fair_test_mail_throws'] is set.
	 *
	 * @param string $to      Recipient email address.
	 * @param string $subject Email subject.
	 * @param string $message Email body.
	 * @return bool Always true.
	 * @throws \RuntimeException When told to.
	 */
	function wp_mail( $to, $subject, $message ) {
		if ( ! empty( $GLOBALS['_fair_test_mail_throws'] ) ) {
			throw new \RuntimeException( 'mail transport down' );
		}
		if ( ! empty( $GLOBALS['_fair_test_mail_fails'] ) ) {
			return false;
		}
		if ( ! isset( $GLOBALS['_fair_test_sent_emails'] ) ) {
			$GLOBALS['_fair_test_sent_emails'] = array();
		}
		$GLOBALS['_fair_test_sent_emails'][] = array(
			'to'      => $to,
			'subject' => $subject,
			'message' => $message,
		);
		return true;
	}
}

require_once __DIR__ . '/wp-class-stubs.php';
require_once __DIR__ . '/wp-rest-response-stub.php';
require_once __DIR__ . '/wp-error-stub.php';
require_once __DIR__ . '/Fair_Test_WPDB.php';

// Global $wpdb double so model calls with a "not found" id (e.g. 0) resolve
// safely instead of fataling on a null global. See Fair_Test_WPDB's docblock.
// phpcs:ignore WordPress.WP.GlobalVariablesOverride.Prohibited -- test-only fake, no real $wpdb exists here.
$GLOBALS['wpdb'] = new Fair_Test_WPDB();

if ( ! function_exists( 'wp_remote_request' ) ) {
	/**
	 * Record an HTTP request and answer with $GLOBALS['_fair_test_remote_request_response'].
	 *
	 * @param string $url  URL.
	 * @param array  $args Request arguments.
	 * @return array|WP_Error
	 */
	function wp_remote_request( $url, $args = array() ) {
		$GLOBALS['_fair_test_remote_requests'][] = array(
			'url'  => $url,
			'args' => $args,
		);
		return $GLOBALS['_fair_test_remote_request_response'];
	}
}

// Stubs for the event notification classes: the Telegram HTTP boundary and
// WP-Cron. Tests control the simulated response through
// $GLOBALS['_fair_test_remote_post_response']; every request is recorded in
// $GLOBALS['_fair_test_remote_post_requests'], and scheduled events live in
// $GLOBALS['_fair_test_cron'] as [ hook => [ [ timestamp, args ], ... ] ].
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
		);
		return isset( $GLOBALS['_fair_test_remote_post_response'] )
			? $GLOBALS['_fair_test_remote_post_response']
			: array(
				'response' => array( 'code' => 200 ),
				'body'     => '{}',
			);
	}
}

if ( ! function_exists( 'wp_schedule_single_event' ) ) {
	/**
	 * Stub of WordPress wp_schedule_single_event().
	 *
	 * A hook listed in $GLOBALS['_fair_test_cron_fail'] is refused the way
	 * WordPress refuses an event: a WP_Error when asked for one, else false.
	 * A callable in $GLOBALS['_fair_test_cron_on_schedule'] runs just before
	 * the event is stored, standing in for another request that acted between
	 * the caller's last read and its scheduling.
	 *
	 * @param int    $timestamp When the event runs.
	 * @param string $hook      Hook name.
	 * @param array  $args      Hook arguments.
	 * @param bool   $wp_error  Whether to return a WP_Error on failure.
	 * @return true|false|WP_Error
	 */
	function wp_schedule_single_event( $timestamp, $hook, $args = array(), $wp_error = false ) {
		if ( ! empty( $GLOBALS['_fair_test_cron_fail'][ $hook ] ) ) {
			return $wp_error ? new WP_Error( 'could_not_set', 'The cron event list could not be saved.' ) : false;
		}
		if ( isset( $GLOBALS['_fair_test_cron_on_schedule'] ) ) {
			call_user_func( $GLOBALS['_fair_test_cron_on_schedule'], $hook, $args );
		}
		$GLOBALS['_fair_test_cron'][ $hook ][] = array( $timestamp, $args );
		return true;
	}
}

if ( ! function_exists( 'wp_schedule_event' ) ) {
	/**
	 * Stub of WordPress wp_schedule_event(), stored like a single event with
	 * its recurrence as a third element. Refused like wp_schedule_single_event().
	 *
	 * @param int    $timestamp  First run.
	 * @param string $recurrence Recurrence name.
	 * @param string $hook       Hook name.
	 * @param array  $args       Hook arguments.
	 * @param bool   $wp_error   Whether to return a WP_Error on failure.
	 * @return true|false|WP_Error
	 */
	function wp_schedule_event( $timestamp, $recurrence, $hook, $args = array(), $wp_error = false ) {
		if ( ! empty( $GLOBALS['_fair_test_cron_fail'][ $hook ] ) ) {
			return $wp_error ? new WP_Error( 'could_not_set', 'The cron event list could not be saved.' ) : false;
		}
		$GLOBALS['_fair_test_cron'][ $hook ][] = array( $timestamp, $args, $recurrence );
		return true;
	}
}

if ( ! function_exists( 'wp_next_scheduled' ) ) {
	/**
	 * Stub of WordPress wp_next_scheduled().
	 *
	 * @param string $hook Hook name.
	 * @param array  $args Hook arguments.
	 * @return int|false
	 */
	function wp_next_scheduled( $hook, $args = array() ) {
		foreach ( $GLOBALS['_fair_test_cron'][ $hook ] ?? array() as $event ) {
			if ( $event[1] === $args ) {
				return $event[0];
			}
		}
		return false;
	}
}

if ( ! function_exists( 'wp_unschedule_hook' ) ) {
	/**
	 * Stub of WordPress wp_unschedule_hook().
	 *
	 * @param string $hook Hook name.
	 * @return int Number of events removed.
	 */
	function wp_unschedule_hook( $hook ) {
		$count = count( $GLOBALS['_fair_test_cron'][ $hook ] ?? array() );
		unset( $GLOBALS['_fair_test_cron'][ $hook ] );
		return $count;
	}
}

if ( ! function_exists( 'wp_clear_scheduled_hook' ) ) {
	/**
	 * Stub of WordPress wp_clear_scheduled_hook().
	 *
	 * @param string $hook Hook name.
	 * @return int Number of events removed.
	 */
	function wp_clear_scheduled_hook( $hook ) {
		return wp_unschedule_hook( $hook );
	}
}

if ( ! function_exists( '_get_cron_array' ) ) {
	/**
	 * Stub of WordPress _get_cron_array(), built from $GLOBALS['_fair_test_cron'].
	 *
	 * @return array Timestamp => hook => key => event.
	 */
	function _get_cron_array() {
		$crons = array();
		foreach ( $GLOBALS['_fair_test_cron'] ?? array() as $hook => $events ) {
			foreach ( $events as $event ) {
				$crons[ $event[0] ][ $hook ][ md5( serialize( $event[1] ) ) ] = array( 'args' => $event[1] ); // phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.serialize_serialize -- mirrors WordPress's cron keys.
			}
		}
		return $crons;
	}
}

if ( ! function_exists( 'wp_unschedule_event' ) ) {
	/**
	 * Stub of WordPress wp_unschedule_event().
	 *
	 * @param int    $timestamp When the event runs.
	 * @param string $hook      Hook name.
	 * @param array  $args      Hook arguments.
	 * @return bool
	 */
	function wp_unschedule_event( $timestamp, $hook, $args = array() ) {
		foreach ( $GLOBALS['_fair_test_cron'][ $hook ] ?? array() as $index => $event ) {
			if ( (int) $event[0] === (int) $timestamp && $event[1] === $args ) {
				unset( $GLOBALS['_fair_test_cron'][ $hook ][ $index ] );
				$GLOBALS['_fair_test_cron'][ $hook ] = array_values( $GLOBALS['_fair_test_cron'][ $hook ] );
				return true;
			}
		}
		return false;
	}
}

if ( ! function_exists( 'add_action' ) ) {
	/**
	 * Stub of WordPress add_action() — registration only, never dispatched.
	 *
	 * @param string   $hook_name Hook name.
	 * @param callable $callback  Callback.
	 * @return true
	 */
	function add_action( $hook_name, $callback ) {
		$GLOBALS['_fair_test_added_actions'][ $hook_name ][] = $callback;
		return true;
	}
}

if ( ! function_exists( 'sanitize_title' ) ) {
	/**
	 * Stub of WordPress sanitize_title() — lowercase, dashes for anything else.
	 *
	 * @param string $title Title.
	 * @return string
	 */
	function sanitize_title( $title ) {
		return trim( (string) preg_replace( '/[^a-z0-9_\-]+/', '-', strtolower( (string) $title ) ), '-' );
	}
}

if ( ! function_exists( 'wpautop' ) ) {
	/**
	 * Stub of WordPress wpautop() — wraps the text in one paragraph.
	 *
	 * @param string $text Text.
	 * @return string
	 */
	function wpautop( $text ) {
		return '<p>' . trim( (string) $text ) . '</p>';
	}
}

if ( ! function_exists( 'wp_kses_post' ) ) {
	/**
	 * Stub of WordPress wp_kses_post() — drops script elements only.
	 *
	 * @param string $content Content.
	 * @return string
	 */
	function wp_kses_post( $content ) {
		return (string) preg_replace( '#<script\b[^>]*>.*?</script>#is', '', (string) $content );
	}
}

if ( ! function_exists( 'get_posts' ) ) {
	/**
	 * Stub of WordPress get_posts() — the test database holds no posts.
	 *
	 * @param array $args Query arguments.
	 * @return array Always empty.
	 */
	function get_posts( $args = array() ) { // phpcs:ignore Generic.CodeAnalysis.UnusedFunctionParameter.Found -- signature matches WordPress.
		return array();
	}
}

if ( ! function_exists( 'wp_list_pluck' ) ) {
	/**
	 * Stub of WordPress wp_list_pluck() for objects and arrays.
	 *
	 * @param array  $input_list List of objects or arrays.
	 * @param string $field      Field to pluck.
	 * @return array Plucked values, keys preserved.
	 */
	function wp_list_pluck( $input_list, $field ) {
		$values = array();
		foreach ( $input_list as $key => $item ) {
			$values[ $key ] = is_object( $item ) ? $item->$field : $item[ $field ];
		}
		return $values;
	}
}

if ( ! function_exists( 'get_the_terms' ) ) {
	/**
	 * Stub of WordPress get_the_terms() backed by
	 * $GLOBALS['_fair_test_post_terms'][ $post_id ][ $taxonomy ] (term IDs),
	 * recording each lookup in $GLOBALS['_fair_test_get_the_terms_calls'].
	 *
	 * @param int    $post_id  Post ID.
	 * @param string $taxonomy Taxonomy.
	 * @return object[]|false Term objects, or false when the post has none.
	 */
	function get_the_terms( $post_id, $taxonomy ) {
		$GLOBALS['_fair_test_get_the_terms_calls'][] = (int) $post_id;

		$term_ids = $GLOBALS['_fair_test_post_terms'][ (int) $post_id ][ $taxonomy ] ?? array();
		if ( empty( $term_ids ) ) {
			return false;
		}

		return array_map(
			static function ( $term_id ) {
				return (object) array( 'term_id' => $term_id );
			},
			$term_ids
		);
	}
}

if ( ! function_exists( 'is_ssl' ) ) {
	/**
	 * Stub of WordPress is_ssl().
	 *
	 * @return bool
	 */
	function is_ssl() {
		return ! empty( $GLOBALS['_fair_test_is_ssl'] );
	}
}

if ( ! function_exists( 'wp_salt' ) ) {
	/**
	 * Stub of WordPress wp_salt() returning a fixed value.
	 *
	 * @param string $scheme Salt scheme (ignored).
	 * @return string
	 */
	function wp_salt( $scheme = 'auth' ) { // phpcs:ignore Generic.CodeAnalysis.UnusedFunctionParameter.Found -- signature matches WordPress.
		return 'test-salt';
	}
}

if ( ! function_exists( 'did_action' ) ) {
	/**
	 * Stub of WordPress did_action(), backed by $GLOBALS['_fair_test_did_action'].
	 *
	 * @param string $hook_name Action name.
	 * @return int Times the action ran.
	 */
	function did_action( $hook_name ) {
		return (int) ( $GLOBALS['_fair_test_did_action'][ $hook_name ] ?? 0 );
	}
}

if ( ! function_exists( 'doing_action' ) ) {
	/**
	 * Stub of WordPress doing_action() — no action is running in unit tests.
	 *
	 * @param string|null $hook_name Action name.
	 * @return bool Always false.
	 */
	function doing_action( $hook_name = null ) { // phpcs:ignore Generic.CodeAnalysis.UnusedFunctionParameter.Found -- signature matches WordPress.
		return false;
	}
}

if ( ! function_exists( 'is_admin' ) ) {
	/**
	 * Stub of WordPress is_admin(), backed by $GLOBALS['_fair_test_is_admin'].
	 *
	 * @return bool
	 */
	function is_admin() {
		return ! empty( $GLOBALS['_fair_test_is_admin'] );
	}
}

if ( ! function_exists( 'admin_url' ) ) {
	/**
	 * Stub of WordPress admin_url().
	 *
	 * @param string $path Path relative to the admin URL.
	 * @return string
	 */
	function admin_url( $path = '' ) {
		return home_url( '/wp-admin/' . ltrim( $path, '/' ) );
	}
}

if ( ! function_exists( 'wp_strip_all_tags' ) ) {
	/**
	 * Stub of WordPress wp_strip_all_tags(): tags removed, script and style
	 * with their content.
	 *
	 * @param string $text          Text.
	 * @param bool   $remove_breaks Whether to collapse whitespace too.
	 * @return string
	 */
	function wp_strip_all_tags( $text, $remove_breaks = false ) {
		$text = preg_replace( '@<(script|style)[^>]*?>.*?</\\1>@si', '', (string) $text );
		$text = strip_tags( $text ); // phpcs:ignore WordPress.WP.AlternativeFunctions.strip_tags_strip_tags -- the stub of the alternative itself.
		if ( $remove_breaks ) {
			$text = preg_replace( '/[\r\n\t ]+/', ' ', $text );
		}
		return trim( $text );
	}
}
