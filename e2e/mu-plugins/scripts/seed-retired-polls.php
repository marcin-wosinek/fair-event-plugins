<?php
/**
 * Recreate poll records as an older installation had them.
 *
 * Run via WP-CLI against the wp-env tests instance:
 *   wp eval-file wp-content/mu-plugins/scripts/seed-retired-polls.php
 *
 * Creates the four legacy poll tables when they are missing, an active poll
 * with two options, and two participants who each answered it and hold a
 * valid access key, plus a third with an unanswered key.
 *
 * Prints a single `E2E_SEED:{json}` line with the created ids and tokens.
 *
 * @package FairEventsE2E
 */

defined( 'ABSPATH' ) || exit;

global $wpdb;

// phpcs:disable WordPress.DB.DirectDatabaseQuery, WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- legacy tables no plugin code creates any more.
$charset = $wpdb->get_charset_collate();
$prefix  = $wpdb->prefix . 'fair_audience_poll';
$created = array();

$definitions = array(
	's'            => "event_id BIGINT UNSIGNED NOT NULL, event_date_id BIGINT UNSIGNED NOT NULL, title VARCHAR(255) NOT NULL, question TEXT NOT NULL, status ENUM('draft', 'active', 'closed') NOT NULL DEFAULT 'draft', created_at DATETIME DEFAULT CURRENT_TIMESTAMP, updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP, PRIMARY KEY (id)",
	'_options'     => 'poll_id BIGINT UNSIGNED NOT NULL, option_text VARCHAR(255) NOT NULL, display_order INT NOT NULL DEFAULT 0, created_at DATETIME DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY (id)',
	'_access_keys' => "poll_id BIGINT UNSIGNED NOT NULL, participant_id BIGINT UNSIGNED NOT NULL, access_key CHAR(64) NOT NULL, token CHAR(32) NOT NULL, status ENUM('pending', 'responded', 'expired') NOT NULL DEFAULT 'pending', sent_at DATETIME DEFAULT NULL, responded_at DATETIME DEFAULT NULL, created_at DATETIME DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY (id), UNIQUE KEY idx_access_key (access_key), UNIQUE KEY idx_poll_participant (poll_id, participant_id)",
	'_responses'   => 'poll_id BIGINT UNSIGNED NOT NULL, participant_id BIGINT UNSIGNED NOT NULL, option_id BIGINT UNSIGNED NOT NULL, created_at DATETIME DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY (id), UNIQUE KEY idx_poll_participant_option (poll_id, participant_id, option_id)',
);
foreach ( $definitions as $suffix => $columns ) {
	if ( ! $wpdb->get_var( $wpdb->prepare( 'SHOW TABLES LIKE %s', $wpdb->esc_like( $prefix . $suffix ) ) ) ) {
		$wpdb->query( "CREATE TABLE {$prefix}{$suffix} (id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT, {$columns}) {$charset}" );
		$created[] = $suffix;
	}
}

$stamp    = gmdate( 'YmdHis' ) . wp_rand( 1000, 9999 );
$question = "Retired poll question {$stamp}";
$wpdb->insert(
	"{$prefix}s",
	array(
		'event_id'      => 1,
		'event_date_id' => 1,
		'title'         => "Retired poll {$stamp}",
		'question'      => $question,
		'status'        => 'active',
	)
);
$poll_id = (int) $wpdb->insert_id;

$option_ids = array();
foreach ( array( 'Saturday', 'Sunday' ) as $index => $text ) {
	$wpdb->insert(
		"{$prefix}_options",
		array(
			'poll_id'       => $poll_id,
			'option_text'   => "{$text} {$stamp}",
			'display_order' => $index,
		)
	);
	$option_ids[] = (int) $wpdb->insert_id;
}

$people = array();
foreach ( array( 'First', 'Second', 'Pending' ) as $index => $surname ) {
	$participant = new \FairAudience\Models\Participant(
		array(
			'name'          => 'Poll',
			'surname'       => $surname,
			'email'         => 'e2e-poll-' . strtolower( $surname ) . "-{$stamp}@example.test",
			'email_profile' => 'minimal',
			'status'        => 'confirmed',
		)
	);
	$participant->save();

	$token    = wp_generate_password( 32, false );
	$answered = 'Pending' !== $surname;
	$wpdb->insert(
		"{$prefix}_access_keys",
		array(
			'poll_id'        => $poll_id,
			'participant_id' => (int) $participant->id,
			'access_key'     => hash( 'sha256', $token ),
			'token'          => $token,
			'status'         => $answered ? 'responded' : 'pending',
			'sent_at'        => '2026-01-10 10:00:00',
			'responded_at'   => $answered ? '2026-01-11 10:00:00' : null,
		)
	);
	if ( $answered ) {
		$wpdb->insert(
			"{$prefix}_responses",
			array(
				'poll_id'        => $poll_id,
				'participant_id' => (int) $participant->id,
				'option_id'      => $option_ids[ $index ],
			)
		);
	}
	$people[] = array(
		'id'    => (int) $participant->id,
		'email' => $participant->email,
		'token' => $token,
	);
}
// phpcs:enable

echo 'E2E_SEED:' . wp_json_encode(
	array(
		'pollId'        => $poll_id,
		'question'      => $question,
		'optionIds'     => $option_ids,
		'people'        => $people,
		'createdTables' => $created,
	)
) . "\n";
