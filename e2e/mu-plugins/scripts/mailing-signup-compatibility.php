<?php
/**
 * Fixtures for the mailing signup compatibility spec (#2761).
 *
 * Run via WP-CLI against the wp-env tests instance:
 *
 *   wp eval-file wp-content/mu-plugins/scripts/mailing-signup-compatibility.php seed
 *     Creates three uniquely named categories and four published pages, each
 *     offering the second and third category with the third preselected:
 *     - `audience`: the Fair Audience mailing signup block;
 *     - `form`: a Fair Form with an email question and its mailing signup;
 *     - `legacy`: the same Fair Form saved under the legacy
 *       `fair-audience/fair-form*` names;
 *     - `public`: a copy of `form` for the public submission tests, which
 *       the editor tests leave alone.
 *     Prints `E2E_MAILING_COMPAT_SEED:{json}`.
 *
 *   … mailing-signup-compatibility.php state <email> <pageId>
 *     Prints `E2E_MAILING_COMPAT_STATE:{json}`: the participant with that
 *     email (or null), its confirmation token, mailing request, pending and confirmed
 *     categories, and the number of form submissions stored for the page.
 *
 *   … mailing-signup-compatibility.php cleanup <pageIds> <categoryIds> <emails>
 *     Comma-separated lists. Deletes the pages with their submissions, the
 *     categories, and the participants with their tokens, categories and
 *     transients. Prints `E2E_MAILING_COMPAT_CLEANUP:{json}`.
 *
 * Tables are named directly so `state` and `cleanup` also work while Fair
 * Audience is inactive.
 *
 * @package FairEventsE2E
 */

defined( 'ABSPATH' ) || exit;

// phpcs:disable WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- test fixture script, no cache to honour.

$mailing_compat_mode = isset( $args[0] ) ? $args[0] : '';

$mailing_compat_tables = array(
	'participants' => $GLOBALS['wpdb']->prefix . 'fair_audience_participants',
	'tokens'       => $GLOBALS['wpdb']->prefix . 'fair_audience_email_confirmation_tokens',
	'requests'     => $GLOBALS['wpdb']->prefix . 'fair_audience_mailing_requests',
	'categories'   => $GLOBALS['wpdb']->prefix . 'fair_audience_participant_categories',
	'submissions'  => $GLOBALS['wpdb']->prefix . 'fair_audience_questionnaire_submissions',
	'answers'      => $GLOBALS['wpdb']->prefix . 'fair_audience_questionnaire_answers',
);

if ( 'seed' === $mailing_compat_mode ) {
	$suffix         = gmdate( 'His' ) . wp_rand( 100, 999 );
	$category_names = array( 'Alpha ' . $suffix, 'Beta ' . $suffix, 'Gamma ' . $suffix );
	$ids            = array();
	foreach ( $category_names as $name ) {
		$category_term = wp_insert_term( $name, 'category' );
		if ( is_wp_error( $category_term ) ) {
			WP_CLI::error( 'Failed to create category: ' . $category_term->get_error_message() );
		}
		$ids[] = (int) $category_term['term_id'];
	}

	$attributes = wp_json_encode(
		array(
			'showCategories'         => true,
			'categoryIds'            => array( $ids[1], $ids[2] ),
			'preselectedCategoryIds' => array( $ids[2] ),
		)
	);

	$form = static function ( $block_namespace ) use ( $attributes ) {
		return '<!-- wp:' . $block_namespace . '/fair-form {"formId":"' . wp_generate_uuid4() . '"} -->'
			. "\n" . '<!-- wp:' . $block_namespace . '/fair-form-email {"questionText":"Email","questionKey":"email","required":true} /-->'
			. "\n\n" . '<!-- wp:' . $block_namespace . '/fair-form-mailing-signup ' . $attributes . ' /-->'
			. "\n" . '<!-- /wp:' . $block_namespace . '/fair-form -->';
	};

	$contents = array(
		'audience' => '<!-- wp:fair-audience/mailing-signup ' . $attributes . ' /-->',
		'form'     => $form( 'fair-form' ),
		'legacy'   => $form( 'fair-audience' ),
		'public'   => $form( 'fair-form' ),
	);

	$seeded_pages = array();
	foreach ( $contents as $key => $content ) {
		$page_id = wp_insert_post(
			array(
				'post_type'    => 'page',
				'post_status'  => 'publish',
				'post_title'   => 'E2E Mailing Compat ' . $key . ' ' . $suffix,
				'post_content' => $content,
			),
			true
		);
		if ( is_wp_error( $page_id ) ) {
			WP_CLI::error( 'Failed to create page: ' . $page_id->get_error_message() );
		}
		$seeded_pages[ $key ] = array(
			'id'  => (int) $page_id,
			'url' => get_permalink( $page_id ),
		);
	}

	echo 'E2E_MAILING_COMPAT_SEED:' . wp_json_encode(
		array(
			'categories' => array_map(
				static function ( $id, $name ) {
					return array(
						'id'   => $id,
						'name' => $name,
					);
				},
				$ids,
				$category_names
			),
			'pages'      => $seeded_pages,
		)
	) . "\n";
	return;
}

if ( 'state' === $mailing_compat_mode ) {
	global $wpdb;

	$email   = isset( $args[1] ) ? sanitize_email( $args[1] ) : '';
	$page_id = isset( $args[2] ) ? (int) $args[2] : 0;
	if ( ! $email || ! $page_id ) {
		WP_CLI::error( 'Usage: mailing-signup-compatibility.php state <email> <pageId>' );
	}

	$participant = $wpdb->get_row(
		$wpdb->prepare( 'SELECT id, status, email_profile FROM %i WHERE email = %s', $mailing_compat_tables['participants'], $email ),
		ARRAY_A
	);

	$state = array(
		'participant' => null,
		'submissions' => (int) $wpdb->get_var(
			$wpdb->prepare( 'SELECT COUNT(*) FROM %i WHERE post_id = %d', $mailing_compat_tables['submissions'], $page_id )
		),
	);

	if ( $participant ) {
		$participant_id       = (int) $participant['id'];
		$pending              = get_transient( 'fair_audience_pending_cats_' . $participant_id );
		$state['participant'] = array(
			'id'           => $participant_id,
			'status'       => $participant['status'],
			'emailProfile' => $participant['email_profile'],
			'token'        => $wpdb->get_var(
				$wpdb->prepare( 'SELECT token FROM %i WHERE participant_id = %d ORDER BY id DESC LIMIT 1', $mailing_compat_tables['tokens'], $participant_id )
			),
			'requested'    => (bool) $wpdb->get_var(
				$wpdb->prepare( 'SELECT COUNT(*) FROM %i WHERE participant_id = %d AND outcome IS NULL', $mailing_compat_tables['requests'], $participant_id )
			),
			'pending'      => is_array( $pending ) ? array_map( 'intval', $pending ) : array(),
			'categories'   => array_map(
				'intval',
				$wpdb->get_col(
					$wpdb->prepare( 'SELECT category_id FROM %i WHERE participant_id = %d ORDER BY category_id', $mailing_compat_tables['categories'], $participant_id )
				)
			),
		);
	}

	echo 'E2E_MAILING_COMPAT_STATE:' . wp_json_encode( $state ) . "\n";
	return;
}

if ( 'cleanup' === $mailing_compat_mode ) {
	global $wpdb;

	$list = static function ( $value ) {
		return array_values( array_filter( array_map( 'trim', explode( ',', (string) $value ) ) ) );
	};

	$page_ids     = array_map( 'intval', $list( $args[1] ?? '' ) );
	$category_ids = array_map( 'intval', $list( $args[2] ?? '' ) );
	$emails       = array_map( 'sanitize_email', $list( $args[3] ?? '' ) );

	$deleted = array(
		'pages'        => 0,
		'submissions'  => 0,
		'categories'   => 0,
		'participants' => 0,
	);

	foreach ( $page_ids as $page_id ) {
		$submission_ids = $wpdb->get_col(
			$wpdb->prepare( 'SELECT id FROM %i WHERE post_id = %d', $mailing_compat_tables['submissions'], $page_id )
		);
		foreach ( $submission_ids as $submission_id ) {
			$wpdb->query( $wpdb->prepare( 'DELETE FROM %i WHERE submission_id = %d', $mailing_compat_tables['answers'], $submission_id ) );
			$deleted['submissions'] += (int) $wpdb->query( $wpdb->prepare( 'DELETE FROM %i WHERE id = %d', $mailing_compat_tables['submissions'], $submission_id ) );
		}
		$deleted['pages'] += wp_delete_post( $page_id, true ) ? 1 : 0;
	}

	foreach ( $category_ids as $category_id ) {
		$deleted['categories'] += true === wp_delete_term( $category_id, 'category' ) ? 1 : 0;
	}

	foreach ( $emails as $email ) {
		$participant_ids = $wpdb->get_col(
			$wpdb->prepare( 'SELECT id FROM %i WHERE email = %s', $mailing_compat_tables['participants'], $email )
		);
		foreach ( $participant_ids as $participant_id ) {
			foreach ( array( 'tokens', 'requests', 'categories' ) as $table ) {
				$wpdb->query( $wpdb->prepare( 'DELETE FROM %i WHERE participant_id = %d', $mailing_compat_tables[ $table ], $participant_id ) );
			}
			delete_transient( 'fair_audience_pending_cats_' . $participant_id );
			$deleted['participants'] += (int) $wpdb->query( $wpdb->prepare( 'DELETE FROM %i WHERE id = %d', $mailing_compat_tables['participants'], $participant_id ) );
		}
		delete_transient( 'fair_form_submit_' . md5( $email ) );
	}

	echo 'E2E_MAILING_COMPAT_CLEANUP:' . wp_json_encode( $deleted ) . "\n";
	return;
}

WP_CLI::error( 'Usage: mailing-signup-compatibility.php seed|state|cleanup …' );
