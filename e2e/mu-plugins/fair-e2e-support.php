<?php
/**
 * Plugin Name: Fair Events E2E Support
 * Description: Test-only helpers loaded ONLY inside the Playwright wp-env
 *              instance (mounted via the `mappings` entry in .wp-env.json).
 *              Never shipped to production and never mounted by the dev
 *              `docker compose` stack.
 *
 * It does seven things, all confined to the test environment:
 *
 *   1. Captures outgoing mail into the `fair_e2e_captured_mail` option instead
 *      of sending it, so specs can assert on subject/recipient/body and no real
 *      mail leaves the host.
 *   2. Forces fair-payments-connector into Mollie "test" mode with a fake OAuth
 *      connection, so the production Mollie code path runs without a real
 *      Mollie account. (API key authentication was retired in #1317 — there
 *      is no key-based fallback left to fake.)
 *   3. Pre-declares a fake Mollie HTTP transport (see lib/mollie-http-double.php)
 *      so every Mollie API call returns canned responses. This keeps ALL of the
 *      real fair-payments-connector / fair-audience purchase code in play while making the
 *      "payment" deterministic and offline.
 *   4. Bypasses GetTicketsController's per-IP rate limit, which a full API/E2E
 *      test run exhausts well before it finishes (every spec run shares one
 *      source IP).
 *   5. Pre-declares a fake Meta Conversions API transport (see
 *      lib/meta-http-double.php) so fair-events-experimental's delivery
 *      outbox always talks to a canned "received" response instead of the
 *      real graph.facebook.com.
 *   6. Intercepts the Telegram Bot API (see lib/telegram-http-double.php) so
 *      fair-events-experimental's weekly notifications never reach
 *      api.telegram.org.
 *   7. Fakes remote connected sites for Fair Payments Connector
 *      Experimental imports (see lib/connected-site-http-double.php) and adds
 *      helper routes for the External Updates specs.
 *   8. Intercepts the WhatsApp Cloud API (see lib/whatsapp-http-double.php)
 *      so fair-events-experimental's WhatsApp validation and test sends never
 *      reach graph.facebook.com.
 *
 * @package FairEventsE2E
 */

defined( 'ABSPATH' ) || exit;

/**
 * Test-only Polylang translation groups. Singleton unless an option maps the
 * post ID to a language => post-ID array.
 *
 * @param int $post_id Post ID.
 * @return array Translation map.
 */
function pll_get_post_translations( $post_id ) {
	$groups = get_option( 'fair_e2e_polylang_groups', array() );
	return isset( $groups[ $post_id ] ) && is_array( $groups[ $post_id ] )
		? $groups[ $post_id ]
		: array( 'current' => (int) $post_id );
}

/**
 * Test-only Polylang term-language stub, backing CategoriesController's
 * multilingual category picker (#1627). Maps a term ID to a language name
 * via the fair_e2e_polylang_term_languages option (set through the
 * fair-e2e/v1/term-languages route below); an unmapped term returns false,
 * matching real Polylang's behaviour for a term with no assigned language.
 *
 * @param int    $term_id Term ID.
 * @param string $field   Language field requested ('name' or 'slug').
 * @return string|false
 */
function pll_get_term_language( $term_id, $field = 'slug' ) {
	$languages = get_option( 'fair_e2e_polylang_term_languages', array() );
	if ( ! isset( $languages[ $term_id ][ $field ] ) ) {
		return false;
	}
	return $languages[ $term_id ][ $field ];
}

/**
 * Test-only Polylang language list, backing the per-language shared signup
 * blocks (#2635). Reads the fair_e2e_polylang_languages option (set through
 * the fair-e2e/v1/polylang-languages route below): a list of
 * { slug, name, locale }. Empty by default, like a site without Polylang
 * languages.
 *
 * @param array $args Polylang arguments; only `fields` is honoured.
 * @return array Language slugs, names or locales, or language objects.
 */
function pll_languages_list( $args = array() ) {
	$languages = get_option( 'fair_e2e_polylang_languages', array() );
	$languages = is_array( $languages ) ? array_values( $languages ) : array();
	$field     = is_array( $args ) ? (string) ( $args['fields'] ?? '' ) : '';
	if ( '' === $field ) {
		return array_map(
			static function ( $language ) {
				return (object) $language;
			},
			$languages
		);
	}
	return array_map(
		static function ( $language ) use ( $field ) {
			return (string) ( $language[ $field ] ?? '' );
		},
		$languages
	);
}

/**
 * Test-only Polylang post language, from the fair_e2e_polylang_post_languages
 * option (post ID => language slug). An unmapped post returns false, like a
 * post Polylang has no language for.
 *
 * @param int    $post_id Post ID.
 * @param string $field   Language field: slug, name or locale.
 * @return string|false
 */
function pll_get_post_language( $post_id, $field = 'slug' ) {
	$map  = get_option( 'fair_e2e_polylang_post_languages', array() );
	$slug = is_array( $map ) && isset( $map[ (int) $post_id ] ) ? (string) $map[ (int) $post_id ] : '';
	if ( '' === $slug ) {
		return false;
	}
	if ( 'slug' === $field ) {
		return $slug;
	}
	foreach ( (array) get_option( 'fair_e2e_polylang_languages', array() ) as $language ) {
		if ( is_array( $language ) && ( $language['slug'] ?? '' ) === $slug ) {
			return isset( $language[ $field ] ) ? (string) $language[ $field ] : false;
		}
	}
	return false;
}

/**
 * Test-only Polylang query languages (#2786), from the
 * fair_e2e_polylang_query option set through the fair-e2e/v1/polylang-query
 * route below: { default, languages, post_types, taxonomies,
 * term_translations }. Without that option
 * these report no language, like a site without Polylang.
 *
 * @return array Configuration, or an empty array.
 */
function fair_e2e_polylang_query() {
	$config = get_option( 'fair_e2e_polylang_query', array() );
	return is_array( $config ) && ! empty( $config['default'] ) ? $config : array();
}

/**
 * Test-only Polylang default language.
 *
 * @param string $field Only 'slug' is supported.
 * @return string|false
 */
function pll_default_language( $field = 'slug' ) { // phpcs:ignore Generic.CodeAnalysis.UnusedFunctionParameter.Found -- Polylang's signature.
	$config = fair_e2e_polylang_query();
	return $config ? (string) $config['default'] : false;
}

/**
 * Test-only Polylang current language: the `fair_e2e_lang` request
 * parameter when it names a configured language, the default otherwise.
 *
 * @param string $field Only 'slug' is supported.
 * @return string|false
 */
function pll_current_language( $field = 'slug' ) { // phpcs:ignore Generic.CodeAnalysis.UnusedFunctionParameter.Found -- Polylang's signature.
	$config = fair_e2e_polylang_query();
	if ( ! $config ) {
		return false;
	}
	// phpcs:ignore WordPress.Security.NonceVerification.Recommended -- Test-only language switch for public pages.
	$requested = isset( $_GET['fair_e2e_lang'] ) ? sanitize_key( wp_unslash( $_GET['fair_e2e_lang'] ) ) : '';
	return in_array( $requested, (array) ( $config['languages'] ?? array() ), true ) ? $requested : (string) $config['default'];
}

/**
 * Test-only Polylang post-type translation setting.
 *
 * @param string|string[] $post_type Post type(s); true when any is managed.
 * @return bool
 */
function pll_is_translated_post_type( $post_type ) {
	$managed = (array) ( fair_e2e_polylang_query()['post_types'] ?? array() );
	return (bool) array_intersect( (array) $post_type, $managed );
}

/**
 * Test-only Polylang taxonomy translation setting (#2796).
 *
 * @param string|string[] $taxonomy Taxonomies; true when any is managed.
 * @return bool
 */
function pll_is_translated_taxonomy( $taxonomy ) {
	$managed = (array) ( fair_e2e_polylang_query()['taxonomies'] ?? array() );
	return (bool) array_intersect( (array) $taxonomy, $managed );
}

/**
 * Test-only Polylang term translation (#2796), from the configured
 * `term_translations` (term ID => language slug => term ID).
 *
 * @param int    $term_id  Term ID.
 * @param string $language Language slug, the current one by default.
 * @return int|false Translated term ID, or false without a translation.
 */
function pll_get_term( $term_id, $language = '' ) {
	$language     = '' === $language ? pll_current_language() : $language;
	$translations = (array) ( fair_e2e_polylang_query()['term_translations'] ?? array() );
	return isset( $translations[ $term_id ][ $language ] ) ? (int) $translations[ $term_id ][ $language ] : false;
}

/**
 * Test-only Polylang term translations (#2877), from the configured
 * `term_translations`.
 *
 * @param int $term_id Term ID.
 * @return int[] Language slug => term ID, empty without translations.
 */
function pll_get_term_translations( $term_id ) {
	$translations = (array) ( fair_e2e_polylang_query()['term_translations'] ?? array() );
	return array_map( 'intval', (array) ( $translations[ $term_id ] ?? array() ) );
}

// Polylang's private language taxonomy, for the query stub below.
add_action(
	'init',
	static function () {
		if ( ! taxonomy_exists( 'language' ) ) {
			register_taxonomy(
				'language',
				array(),
				array(
					'public'    => false,
					'query_var' => false,
					'rewrite'   => false,
				)
			);
		}
	}
);

// Like Polylang's frontend, restrict a public query on a managed post type
// that names no language to the current language. As in real Polylang, a
// filter by a managed taxonomy disables this; specs that isolate fixtures by
// category leave categories unmanaged to keep it.
add_action(
	'parse_query',
	static function ( $query ) {
		$language = pll_current_language();
		if ( ! $language || is_admin() || ( defined( 'REST_REQUEST' ) && REST_REQUEST ) ) {
			return;
		}
		$vars = &$query->query_vars;
		if ( isset( $vars['lang'] ) || empty( $vars['post_type'] ) || ! pll_is_translated_post_type( $vars['post_type'] ) ) {
			return;
		}
		foreach ( (array) ( $vars['tax_query'] ?? array() ) as $clause ) {
			$taxonomy = is_array( $clause ) ? (string) ( $clause['taxonomy'] ?? '' ) : '';
			if ( 'language' === $taxonomy || pll_is_translated_taxonomy( $taxonomy ) ) {
				return;
			}
		}
		$term = get_term_by( 'slug', $language, 'language' );
		if ( ! $term ) {
			return;
		}
		$tax_query         = is_array( $vars['tax_query'] ?? null ) ? $vars['tax_query'] : array();
		$tax_query[]       = array(
			'taxonomy' => 'language',
			'field'    => 'term_taxonomy_id',
			'terms'    => array( (int) $term->term_taxonomy_id ),
			'operator' => 'IN',
		);
		$vars['tax_query'] = $tax_query; // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_tax_query
	},
	6
);

// Reproduce Polylang's set_object_terms cleanup for a configured post.
add_action(
	'set_object_terms',
	static function ( $post_id, $terms, $tt_ids, $taxonomy ) {
		$fixture = get_option( 'fair_e2e_category_assignment', array() );
		if ( 'category' !== $taxonomy || (int) ( $fixture['post_id'] ?? 0 ) !== (int) $post_id ) {
			return;
		}
		$allowed = array_map( 'intval', $fixture['allowed_ids'] ?? array() );
		$remove  = array_diff( array_map( 'intval', (array) $terms ), $allowed );
		if ( $remove ) {
			wp_remove_object_terms( $post_id, $remove, 'category' );
		}
	},
	10,
	4
);

// Reject updates of the post configured through fair-e2e/v1/post-update-failure.
add_filter(
	'wp_insert_post_empty_content',
	static function ( $maybe_empty, $postarr ) {
		$failing_post_id = (int) get_option( 'fair_e2e_fail_post_update', 0 );

		return ( $failing_post_id && (int) ( $postarr['ID'] ?? 0 ) === $failing_post_id ) ? true : $maybe_empty;
	},
	10,
	2
);

add_action(
	'rest_api_init',
	static function () {
		register_rest_route(
			'fair-e2e/v1',
			'/category-assignment',
			array(
				'methods'             => WP_REST_Server::EDITABLE,
				'permission_callback' => static function () {
					return current_user_can( 'manage_options' ); },
				'callback'            => static function ( WP_REST_Request $request ) {
					update_option(
						'fair_e2e_category_assignment',
						array(
							'post_id'     => absint( $request->get_param( 'post_id' ) ),
							'allowed_ids' => array_map( 'absint', (array) $request->get_param( 'allowed_ids' ) ),
						),
						false
					);
					return rest_ensure_response( array( 'updated' => true ) );
				},
			)
		);
		register_rest_route(
			'fair-e2e/v1',
			'/polylang-groups',
			array(
				'methods'             => WP_REST_Server::EDITABLE,
				'permission_callback' => static function () {
					return current_user_can( 'manage_options' );
				},
				'callback'            => static function ( WP_REST_Request $request ) {
					$groups = $request->get_param( 'groups' );
					update_option( 'fair_e2e_polylang_groups', is_array( $groups ) ? $groups : array(), false );
					if ( $request->has_param( 'enabled_post_types' ) ) {
						$enabled_post_types = $request->get_param( 'enabled_post_types' );
						update_option( 'fair_events_enabled_post_types', is_array( $enabled_post_types ) ? $enabled_post_types : array(), false );
					}

					$saved_post_id = absint( $request->get_param( 'saved_post_id' ) );
					if ( $saved_post_id ) {
						do_action( 'pll_save_post', $saved_post_id );
					}

					return rest_ensure_response( array( 'updated' => true ) );
				},
			)
		);

		// Link a post to an event date directly in the junction table, the
		// way legacy or inconsistent data leaves one post linked to two
		// events — a state the regular link routes always repair.
		register_rest_route(
			'fair-e2e/v1',
			'/event-date-post-links',
			array(
				'methods'             => WP_REST_Server::CREATABLE,
				'permission_callback' => static function () {
					return current_user_can( 'manage_options' );
				},
				'callback'            => static function ( WP_REST_Request $request ) {
					$linked = \FairEvents\Models\EventDates::add_linked_post(
						absint( $request->get_param( 'event_date_id' ) ),
						absint( $request->get_param( 'post_id' ) )
					);

					return rest_ensure_response( array( 'linked' => $linked ) );
				},
			)
		);

		// Make every update of one post fail (0 clears it), so specs can
		// exercise a publication change that breaks part-way.
		register_rest_route(
			'fair-e2e/v1',
			'/post-update-failure',
			array(
				'methods'             => WP_REST_Server::EDITABLE,
				'permission_callback' => static function () {
					return current_user_can( 'manage_options' );
				},
				'callback'            => static function ( WP_REST_Request $request ) {
					update_option( 'fair_e2e_fail_post_update', absint( $request->get_param( 'post_id' ) ), false );

					return rest_ensure_response( array( 'updated' => true ) );
				},
			)
		);

		// Configure the test-only Polylang languages and post languages
		// (#2635). An empty `languages` list stands for Polylang being
		// inactive; saved shared-block variants stay untouched.
		register_rest_route(
			'fair-e2e/v1',
			'/polylang-languages',
			array(
				'methods'             => WP_REST_Server::EDITABLE,
				'permission_callback' => static function () {
					return current_user_can( 'manage_options' );
				},
				'callback'            => static function ( WP_REST_Request $request ) {
					$languages = $request->get_param( 'languages' );
					update_option( 'fair_e2e_polylang_languages', is_array( $languages ) ? array_values( $languages ) : array(), false );
					if ( $request->has_param( 'post_languages' ) ) {
						$post_languages = $request->get_param( 'post_languages' );
						update_option( 'fair_e2e_polylang_post_languages', is_array( $post_languages ) ? $post_languages : array(), false );
					}

					return rest_ensure_response( array( 'updated' => true ) );
				},
			)
		);

		// Configure the test-only Polylang query languages (#2786): creates
		// the language terms, assigns `post_languages` (post ID => slug), and
		// returns the term IDs so specs can delete them. An empty `default`
		// stands for Polylang being inactive.
		register_rest_route(
			'fair-e2e/v1',
			'/polylang-query',
			array(
				'methods'             => WP_REST_Server::EDITABLE,
				'permission_callback' => static function () {
					return current_user_can( 'manage_options' );
				},
				'callback'            => static function ( WP_REST_Request $request ) {
					$default   = sanitize_key( (string) $request->get_param( 'default' ) );
					$languages = array_values( array_filter( array_map( 'sanitize_key', (array) $request->get_param( 'languages' ) ) ) );
					$term_ids  = array();
					foreach ( $languages as $slug ) {
						$term = get_term_by( 'slug', $slug, 'language' );
						if ( ! $term ) {
							$created = wp_insert_term( $slug, 'language', array( 'slug' => $slug ) );
							if ( is_wp_error( $created ) ) {
								return $created;
							}
							$term = get_term( $created['term_id'], 'language' );
						}
						$term_ids[ $slug ] = (int) $term->term_id;
					}
					foreach ( (array) $request->get_param( 'post_languages' ) as $post_id => $slug ) {
						wp_set_object_terms( absint( $post_id ), '' === (string) $slug ? array() : array( sanitize_key( (string) $slug ) ), 'language' );
					}
					update_option(
						'fair_e2e_polylang_query',
						'' === $default ? array() : array(
							'default'           => $default,
							'languages'         => $languages,
							'post_types'        => array_values( array_map( 'sanitize_key', (array) $request->get_param( 'post_types' ) ) ),
							'taxonomies'        => array_values( array_map( 'sanitize_key', (array) $request->get_param( 'taxonomies' ) ) ),
							'term_translations' => array_map(
								static function ( $translations ) {
									return array_map( 'absint', (array) $translations );
								},
								(array) $request->get_param( 'term_translations' )
							),
						),
						false
					);

					return rest_ensure_response( array( 'term_ids' => $term_ids ) );
				},
			)
		);

		register_rest_route(
			'fair-e2e/v1',
			'/term-languages',
			array(
				'methods'             => WP_REST_Server::EDITABLE,
				'permission_callback' => static function () {
					return current_user_can( 'manage_options' );
				},
				'callback'            => static function ( WP_REST_Request $request ) {
					$languages = $request->get_param( 'languages' );
					update_option( 'fair_e2e_polylang_term_languages', is_array( $languages ) ? $languages : array(), false );

					return rest_ensure_response( array( 'updated' => true ) );
				},
			)
		);

		register_rest_route(
			'fair-e2e/v1',
			'/repair-recurrence-status',
			array(
				'methods'             => WP_REST_Server::EDITABLE,
				'permission_callback' => static function () {
					return current_user_can( 'manage_options' );
				},
				'callback'            => static function ( WP_REST_Request $request ) {
					global $wpdb;

					$invalid_id   = absint( $request->get_param( 'invalid_id' ) );
					$cancelled_id = absint( $request->get_param( 'cancelled_id' ) );
					$table_name   = $wpdb->prefix . 'fair_event_dates';

					$wpdb->query(
						$wpdb->prepare(
							'UPDATE %i SET status = %s WHERE id = %d AND occurrence_type = %s',
							$table_name,
							'',
							$invalid_id,
							'generated'
						)
					);
					\FairEvents\Database\Schema::update_db_version( '3.30.0' );
					\FairEvents\Database\Installer::maybe_upgrade();

					return rest_ensure_response(
						array(
							'invalid_id'       => $invalid_id,
							'invalid_status'   => $wpdb->get_var( $wpdb->prepare( 'SELECT status FROM %i WHERE id = %d', $table_name, $invalid_id ) ),
							'cancelled_id'     => $cancelled_id,
							'cancelled_status' => $wpdb->get_var( $wpdb->prepare( 'SELECT status FROM %i WHERE id = %d', $table_name, $cancelled_id ) ),
						)
					);
				},
			)
		);

		register_rest_route(
			'fair-e2e/v1',
			'/mark-signup-over-capacity',
			array(
				'methods'             => WP_REST_Server::EDITABLE,
				'permission_callback' => static function () {
					return current_user_can( 'manage_options' );
				},
				'callback'            => static function ( WP_REST_Request $request ) {
					$updated = \FairEvents\Models\EventSignup::mark_over_capacity(
						absint( $request->get_param( 'signup_id' ) )
					);

					return rest_ensure_response( array( 'updated' => $updated ) );
				},
			)
		);

		// Pay a signup with a transaction from /test-transactions, setting the
		// signup's (and its tickets') status the way a payment outcome would
		// (#1866).
		register_rest_route(
			'fair-e2e/v1',
			'/signup-transaction',
			array(
				'methods'             => WP_REST_Server::CREATABLE,
				'permission_callback' => static function () {
					return current_user_can( 'manage_options' );
				},
				'callback'            => static function ( WP_REST_Request $request ) {
					$status  = $request->get_param( 'status' );
					$updated = \FairEvents\Models\EventSignup::update_transaction(
						absint( $request->get_param( 'signup_id' ) ),
						absint( $request->get_param( 'transaction_id' ) ),
						$status ? sanitize_key( $status ) : null
					);

					return rest_ensure_response( array( 'updated' => $updated ) );
				},
			)
		);

		// Insert a fair-payments-connector transaction row directly, with a
		// real local event_date_id in its own column (not just metadata) —
		// the shape a genuine ticket purchase produces once paid, which the
		// import/webhook-driven creation paths in this test environment
		// can't reach (see TESTING.md's manual-check note for the Mollie
		// double being e2e-only). Lets fair-finance's reconciliation specs
		// exercise real budget resolution without a live Mollie payment.
		register_rest_route(
			'fair-e2e/v1',
			'/test-transactions',
			array(
				array(
					'methods'             => WP_REST_Server::CREATABLE,
					'permission_callback' => static function () {
						return current_user_can( 'manage_options' );
					},
					'callback'            => static function ( WP_REST_Request $request ) {
						if ( ! class_exists( '\FairPaymentsConnector\Database\Schema' ) ) {
							return new WP_Error(
								'fair_payments_connector_required',
								'fair-payments-connector must be active.',
								array( 'status' => 503 )
							);
						}

						global $wpdb;
						$table = \FairPaymentsConnector\Database\Schema::get_payments_table_name();

						$event_date_id     = $request->get_param( 'event_date_id' );
						$connected_site_id = $request->get_param( 'connected_site_id' );

						// A Connected Site import writes this to metadata, not
						// a real column (see Transaction::import()); mirror
						// that here so fair-finance's Connected Site budget
						// resolution specs can exercise real reconciliation
						// lookups without a live remote import.
						$metadata = $connected_site_id ? wp_json_encode( array( 'connected_site_id' => absint( $connected_site_id ) ) ) : '';

						$inserted = $wpdb->insert(
							$table,
							array(
								// A spec may pin the Mollie ID, to stand in for a
								// payment a saved settlement refers to (#1694).
								'mollie_payment_id' => $request->get_param( 'mollie_payment_id' )
									? sanitize_text_field( (string) $request->get_param( 'mollie_payment_id' ) )
									: 'tr_e2e_' . wp_generate_password( 20, false ),
								'event_date_id'     => $event_date_id ? absint( $event_date_id ) : null,
								'amount'            => (float) $request->get_param( 'amount' ),
								'application_fee'   => $request->has_param( 'application_fee' ) ? (float) $request->get_param( 'application_fee' ) : null,
								'mollie_fee'        => $request->has_param( 'mollie_fee' ) ? (float) $request->get_param( 'mollie_fee' ) : null,
								'status'            => $request->get_param( 'status' ) ? sanitize_text_field( $request->get_param( 'status' ) ) : 'paid',
								// Live unless a spec asks for a test-mode payment (#1866).
								'testmode'          => rest_sanitize_boolean( $request->get_param( 'testmode' ) ) ? 1 : 0,
								'description'       => sanitize_text_field( (string) $request->get_param( 'description' ) ),
								'metadata'          => $metadata,
							),
							array( '%s', '%d', '%f', '%f', '%f', '%s', '%d', '%s', '%s' )
						);

						if ( ! $inserted ) {
							return new WP_Error( 'insert_failed', 'Could not insert test transaction.', array( 'status' => 500 ) );
						}

						return rest_ensure_response( array( 'id' => $wpdb->insert_id ) );
					},
				),
				array(
					'methods'             => WP_REST_Server::DELETABLE,
					'permission_callback' => static function () {
						return current_user_can( 'manage_options' );
					},
					'callback'            => static function ( WP_REST_Request $request ) {
						global $wpdb;
						$table = \FairPaymentsConnector\Database\Schema::get_payments_table_name();

						$wpdb->delete( $table, array( 'id' => absint( $request->get_param( 'id' ) ) ), array( '%d' ) );

						return rest_ensure_response( array( 'deleted' => true ) );
					},
				),
			)
		);
	}
);

/*
 * API token fixtures for the data sharing API specs (#1747): seed a token row
 * exactly as an older release stored it (any scopes, including the retired
 * `locations:read`), read a row's stored columns, hard-delete it, and report
 * which classes serve the token routes.
 */
add_action(
	'rest_api_init',
	static function () {
		$admin_only = static function () {
			return current_user_can( 'manage_options' );
		};

		register_rest_route(
			'fair-e2e/v1',
			'/api-tokens',
			array(
				array(
					'methods'             => WP_REST_Server::CREATABLE,
					'permission_callback' => $admin_only,
					'callback'            => static function ( WP_REST_Request $request ) {
						global $wpdb;
						$table     = \FairPaymentsConnector\Database\Schema::get_api_tokens_table_name();
						$plaintext = wp_generate_password( 40, false );

						// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- test-only fixture.
						$wpdb->insert(
							$table,
							array(
								'label'      => sanitize_text_field( (string) $request->get_param( 'label' ) ),
								'token_hash' => hash( 'sha256', $plaintext ),
								'scopes'     => wp_json_encode( array_map( 'sanitize_text_field', (array) $request->get_param( 'scopes' ) ) ),
								'created_at' => current_time( 'mysql', true ),
							),
							array( '%s', '%s', '%s', '%s' )
						);

						return rest_ensure_response(
							array(
								'id'    => (int) $wpdb->insert_id,
								'token' => $plaintext,
							)
						);
					},
				),
				array(
					'methods'             => WP_REST_Server::READABLE,
					'permission_callback' => $admin_only,
					'callback'            => static function ( WP_REST_Request $request ) {
						global $wpdb;
						$table = \FairPaymentsConnector\Database\Schema::get_api_tokens_table_name();

						return rest_ensure_response(
							// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- test-only fixture.
							$wpdb->get_row(
								$wpdb->prepare( 'SELECT * FROM %i WHERE id = %d', $table, absint( $request->get_param( 'id' ) ) ),
								ARRAY_A
							)
						);
					},
				),
				array(
					'methods'             => WP_REST_Server::DELETABLE,
					'permission_callback' => $admin_only,
					'callback'            => static function ( WP_REST_Request $request ) {
						global $wpdb;
						$table = \FairPaymentsConnector\Database\Schema::get_api_tokens_table_name();

						// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- test-only fixture.
						$wpdb->delete( $table, array( 'id' => absint( $request->get_param( 'id' ) ) ), array( '%d' ) );

						return rest_ensure_response( array( 'deleted' => true ) );
					},
				),
			)
		);

		register_rest_route(
			'fair-e2e/v1',
			'/api-token-owners',
			array(
				'methods'             => WP_REST_Server::READABLE,
				'permission_callback' => $admin_only,
				'callback'            => static function () {
					$routes = rest_get_server()->get_routes( 'fair-payments-connector/v1' );
					$owners = array();

					foreach ( $routes as $route => $handlers ) {
						if ( false === strpos( $route, '/admin/api-tokens' ) && false === strpos( $route, '/external/' ) ) {
							continue;
						}

						foreach ( $handlers as $handler ) {
							$callback = $handler['callback'];
							$owners[ $route ][] = array(
								'methods' => array_keys( array_filter( $handler['methods'] ) ),
								'class'   => is_array( $callback ) && is_object( $callback[0] ) ? get_class( $callback[0] ) : null,
							);
						}
					}

					return rest_ensure_response( $owners );
				},
			)
		);
	}
);

/*
 * 0. Force fair-form's bundled-translations flag from an option, so specs can
 *    exercise the central Fair Event Plugins settings screen's "locked by a
 *    wp-config constant" behavior without restarting PHP between requests —
 *    each request re-reads the option and (re)defines the constant.
 */
if ( get_option( 'fair_e2e_force_form_bundled_translations' ) ) {
	define( 'FAIR_FORM_FEATURE_BUNDLED_TRANSLATIONS', true );
}

/*
 * 1. Intercept the Mollie HTTP transport.
 *
 * Hooks into plugins_loaded (priority 1) — after fair-payments-connector has
 * registered its Composer autoloader (so SDK traits/interfaces are resolvable)
 * but before any REST request triggers new MollieApiClient() (which is the
 * earliest the adapter picker could instantiate the vendored class). Declaring
 * our double at that point is enough to shadow the final class.
 */
\add_action(
	'plugins_loaded',
	static function () {
		require_once __DIR__ . '/lib/mollie-http-double.php';
	},
	1
);

// Fair Events' own Mollie requests, sent while the Connector is inactive.
require_once __DIR__ . '/lib/mollie-wp-http-double.php';

/*
 * 2. Force fair-payments-connector into test mode with a fake OAuth connection.
 *
 * MolliePaymentHandler::is_configured() and its constructor only ever consult
 * the OAuth option set — there is no API-key fallback since #1317 — so the
 * double needs a connected-looking site: a truthy `_connected` flag, a
 * profile ID (used for the payment/method-allowlist calls), a syntactically
 * plausible access token, and an expiry far enough in the future that
 * get_valid_access_token() never calls the real, un-doubled
 * `https://fair-event-plugins.com/oauth/refresh`.
 */
/**
 * Whether this site uses its stored Mollie grant instead of the forced fake
 * connection: the Fair Events Mollie connection specs (#2741) set
 * `fair_e2e_mollie_real_grant` on their own fresh sites.
 *
 * @return bool
 */
function fair_e2e_mollie_real_grant() {
	return (bool) get_option( 'fair_e2e_mollie_real_grant' );
}

add_filter(
	'pre_option_fair_payment_mollie_connected',
	static function ( $value ) {
		if ( fair_e2e_mollie_real_grant() ) {
			return $value;
		}
		// 0 rather than false: false would fall through to the stored option.
		return get_option( 'fair_e2e_mollie_disconnected' ) ? 0 : true;
	}
);

// Lets a spec disconnect the fake Mollie account, to cover the paths that
// refuse a paid purchase while online payments are not configured:
// POST fair-e2e/v1/mollie-connection { connected: bool }.
add_action(
	'rest_api_init',
	static function () {
		register_rest_route(
			'fair-e2e/v1',
			'/mollie-connection',
			array(
				'methods'             => WP_REST_Server::CREATABLE,
				'permission_callback' => static function () {
					return current_user_can( 'manage_options' );
				},
				'callback'            => static function ( WP_REST_Request $request ) {
					$connected = (bool) $request->get_param( 'connected' );
					if ( $connected ) {
						delete_option( 'fair_e2e_mollie_disconnected' );
					} else {
						update_option( 'fair_e2e_mollie_disconnected', 1, false );
					}
					return rest_ensure_response( array( 'connected' => $connected ) );
				},
			)
		);
	}
);
add_filter(
	'pre_option_fair_payment_mollie_profile_id',
	static function ( $value ) {
		return fair_e2e_mollie_real_grant() ? $value : 'pfl_e2e0000000';
	}
);
// fair-e2e-mollie-credentials.php switches these two off, so the encryption
// specs exercise the stored tokens (false falls through to the option).
add_filter(
	'pre_option_fair_payment_mollie_access_token',
	static function () {
		return get_option( 'fair_e2e_mollie_stored_credentials' ) || fair_e2e_mollie_real_grant() ? false : 'access_e2e_' . str_repeat( 'e', 30 ) . get_option( 'fair_e2e_mollie_token_suffix', '' );
	}
);
add_filter(
	'pre_option_fair_payment_mollie_token_expires',
	static function () {
		return get_option( 'fair_e2e_mollie_stored_credentials' ) || fair_e2e_mollie_real_grant() ? false : time() + YEAR_IN_SECONDS;
	}
);
add_filter(
	'pre_option_fair_payment_mode',
	static function ( $value ) {
		if ( fair_e2e_mollie_real_grant() ) {
			return $value;
		}
		return get_option( 'fair_e2e_payment_mode_live' ) ? 'live' : 'test';
	}
);

// Lets a spec switch the integration to live mode and back, to check that
// past purchases keep the mode they were paid in (#1866):
// POST fair-e2e/v1/payment-mode { mode: 'live' | 'test' }.
add_action(
	'rest_api_init',
	static function () {
		register_rest_route(
			'fair-e2e/v1',
			'/payment-mode',
			array(
				'methods'             => WP_REST_Server::CREATABLE,
				'permission_callback' => static function () {
					return current_user_can( 'manage_options' );
				},
				'callback'            => static function ( WP_REST_Request $request ) {
					if ( 'live' === $request->get_param( 'mode' ) ) {
						update_option( 'fair_e2e_payment_mode_live', 1, false );
					} else {
						delete_option( 'fair_e2e_payment_mode_live' );
					}
					return rest_ensure_response( array( 'mode' => get_option( 'fair_payment_mode' ) ) );
				},
			)
		);
	}
);

/*
 * 3. Bypass GetTicketsController's per-IP rate limit (20 requests/hour in
 *    production). A full test run drives far more than that many real
 *    signups through the public get-tickets endpoint from the CI runner's
 *    single IP, which would otherwise fail later specs with 429s unrelated
 *    to what they're testing. The per-email limit is left untouched — it's
 *    what EventSignupHookBridge.api.spec.js (#1245) exercises directly.
 *    GetTicketsRateLimit.api.spec.js switches the per-IP limit back on for
 *    itself through fair-e2e-rate-limit.php.
 */
add_filter( 'fair_events_get_tickets_rate_limit_bypass_ip', '__return_true' );

/*
 * 4. Capture mail instead of sending it.
 *
 * Returning a non-null value from `pre_wp_mail` short-circuits wp_mail() (so
 * nothing is dispatched) and becomes its return value. We log each message to
 * an option the specs read via WP-CLI.
 */
add_filter(
	'pre_wp_mail',
	static function ( $short_circuit, $atts ) {
		$log   = get_option( 'fair_e2e_captured_mail', array() );
		$log[] = array(
			'to'      => isset( $atts['to'] ) ? $atts['to'] : '',
			'subject' => isset( $atts['subject'] ) ? $atts['subject'] : '',
			'body'    => isset( $atts['message'] ) ? $atts['message'] : '',
			'headers' => isset( $atts['headers'] ) ? $atts['headers'] : '',
			'time'    => time(),
		);
		update_option( 'fair_e2e_captured_mail', $log, false );

		return true;
	},
	10,
	2
);

// Read the mail captured above for one recipient, oldest first, so API
// specs can check what a booking emailed without going through WP-CLI.
add_action(
	'rest_api_init',
	static function () {
		register_rest_route(
			'fair-e2e/v1',
			'/captured-mail',
			array(
				'methods'             => WP_REST_Server::READABLE,
				'permission_callback' => static function () {
					return current_user_can( 'manage_options' );
				},
				'callback'            => static function ( WP_REST_Request $request ) {
					$to    = sanitize_email( (string) $request->get_param( 'to' ) );
					$found = array();
					foreach ( get_option( 'fair_e2e_captured_mail', array() ) as $entry ) {
						if ( in_array( $to, (array) ( $entry['to'] ?? array() ), true ) ) {
							$found[] = array(
								'subject' => (string) ( $entry['subject'] ?? '' ),
								'body'    => (string) ( $entry['body'] ?? '' ),
							);
						}
					}

					return rest_ensure_response( $found );
				},
			)
		);
	}
);

/*
 * 5. Intercept the Meta Conversions API transport.
 *
 * Unlike the Mollie double, this doesn't need an early plugins_loaded hook —
 * `pre_http_request` is a plain filter with no SDK class to shadow, so
 * requiring it directly is enough as long as it happens before any request
 * fires (fair-events-experimental's outbox delivery always runs later, on a
 * scheduled hook).
 */
require_once __DIR__ . '/lib/meta-http-double.php';

/*
 * 6. Intercept the Telegram Bot API used by weekly event notifications.
 */
require_once __DIR__ . '/lib/telegram-http-double.php';

/*
 * 7. Fake connected sites and External Updates helper routes.
 */
require_once __DIR__ . '/lib/connected-site-http-double.php';

/*
 * 8. Intercept the WhatsApp Cloud API. Runs before the Meta double, which
 * leaves requests already answered here alone.
 */
require_once __DIR__ . '/lib/whatsapp-http-double.php';

/*
 * 9. Serve captured Meetup event pages to the URL lookup tests.
 */
require_once __DIR__ . '/lib/meetup-page-http-double.php';
