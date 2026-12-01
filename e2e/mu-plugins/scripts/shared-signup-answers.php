<?php
/**
 * Report the Fair Form answers stored for an event date's signups.
 *
 * Run via WP-CLI against the wp-env tests instance:
 *   wp eval-file wp-content/mu-plugins/scripts/shared-signup-answers.php <event_date_id>
 *
 * Prints a single `E2E_SHARED_ANSWERS:{json}` line: one entry per
 * submission, in creation order, with its answers as
 * { question_key, question_type, answer_value }.
 *
 * @package FairEventsE2E
 */

defined( 'ABSPATH' ) || exit;

global $wpdb;

$event_date_id = isset( $args[0] ) ? (int) $args[0] : 0;
if ( ! $event_date_id ) {
	WP_CLI::error( 'Usage: shared-signup-answers.php <event_date_id>' );
}

$submissions_table = $wpdb->prefix . 'fair_audience_questionnaire_submissions';
$answers_table     = $wpdb->prefix . 'fair_audience_questionnaire_answers';

// phpcs:disable WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- one-off state dump for the spec, no cache to honour.
$submission_ids = $wpdb->get_col(
	$wpdb->prepare( 'SELECT id FROM %i WHERE event_date_id = %d ORDER BY id ASC', $submissions_table, $event_date_id )
);

$submissions = array();
foreach ( $submission_ids as $submission_id ) {
	$rows          = $wpdb->get_results(
		$wpdb->prepare( 'SELECT question_key, question_type, answer_value FROM %i WHERE submission_id = %d ORDER BY id ASC', $answers_table, (int) $submission_id ),
		ARRAY_A
	);
	$submissions[] = array(
		'id'      => (int) $submission_id,
		'answers' => $rows,
	);
}
// phpcs:enable

echo 'E2E_SHARED_ANSWERS:' . wp_json_encode( array( 'submissions' => $submissions ) ) . "\n";
