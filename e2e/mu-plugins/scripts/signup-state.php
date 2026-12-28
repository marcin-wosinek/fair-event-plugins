<?php
/**
 * Report a buyer's signup state for the ticket-purchase E2E spec.
 *
 * Run via WP-CLI against the wp-env tests instance:
 *   wp eval-file wp-content/mu-plugins/scripts/signup-state.php <email> <event_date_id>
 *
 * Prints a single `E2E_STATE:{json}` line with the participant's name and
 * surname, the latest signup's own name and surname, the marketing profile, the number of mailing-confirmation (double opt-in) tokens issued
 * to them, the event-participant label, the attached activity (ticket option)
 * ids (all, and the confirmed ones), and the mail captured for this buyer
 * (including the HTML body, so a spec can pull a link out of it, e.g. a
 * resume-registration URL), so the
 * spec can assert that consent was recorded only when opted in, that payment
 * flipped the row to signed_up, that selected activities were attached, and
 * that the confirmation email was delivered.
 *
 * @package FairEventsE2E
 */

use FairAudience\Database\ParticipantRepository;
use FairAudience\Database\EventParticipantRepository;

$email         = isset( $args[0] ) ? $args[0] : '';
$event_date_id = isset( $args[1] ) ? (int) $args[1] : 0;

if ( empty( $email ) ) {
	WP_CLI::error( 'Usage: signup-state.php <email> <event_date_id>' );
}

global $wpdb;

$participant = ( new ParticipantRepository() )->get_by_email( $email );

if ( ! $participant ) {
	echo 'E2E_STATE:' . wp_json_encode( array( 'found' => false ) ) . "\n";
	return;
}

$label              = null;
$option_ids         = array();
$confirmed          = array();
$signup             = null;
$payment_link_count = 0;
if ( $event_date_id ) {
	$event_participant_repository = new EventParticipantRepository();
	$event_participant            = $event_participant_repository->get_by_event_date_and_participant(
		$event_date_id,
		$participant->id
	);
	$label                        = $event_participant ? $event_participant->label : null;
	if ( $event_participant ) {
		$option_ids = $event_participant_repository->get_option_ids_for_event_participant( (int) $event_participant->id );
		$confirmed  = $event_participant_repository->get_confirmed_option_ids_for_event_participant( (int) $event_participant->id );
	}
	global $wpdb;
	$signup = $wpdb->get_row(
		$wpdb->prepare(
			'SELECT id, name, surname, over_capacity, transaction_id FROM %i WHERE event_date_id = %d AND participant_id = %d ORDER BY id DESC LIMIT 1',
			$wpdb->prefix . 'fair_events_signups',
			$event_date_id,
			(int) $participant->id
		)
	);
	if ( $signup ) {
		// The purchase's payment history: one link per attempt and role.
		$payment_link_count = (int) $wpdb->get_var(
			$wpdb->prepare(
				'SELECT COUNT(*) FROM %i WHERE signup_id = %d',
				$wpdb->prefix . 'fair_events_signup_payment_links',
				(int) $signup->id
			)
		);
	}
}

// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- one-off state dump for the spec, no cache to honour.
$confirmation_tokens = (int) $wpdb->get_var(
	$wpdb->prepare(
		'SELECT COUNT(*) FROM %i WHERE participant_id = %d',
		$wpdb->prefix . 'fair_audience_email_confirmation_tokens',
		(int) $participant->id
	)
);

$mailing_request = ( new \FairAudience\Services\MailingRequests() )->pending( (int) $participant->id );

// Mail addressed to this buyer, captured by fair-e2e-support.php.
$mail = array();
foreach ( get_option( 'fair_e2e_captured_mail', array() ) as $entry ) {
	$recipients = (array) ( $entry['to'] ?? array() );
	if ( in_array( $email, $recipients, true ) ) {
		$mail[] = array(
			'to'      => $entry['to'] ?? '',
			'subject' => $entry['subject'] ?? '',
			'body'    => $entry['body'] ?? '',
		);
	}
}

echo 'E2E_STATE:' . wp_json_encode(
	array(
		'found'                => true,
		'name'                 => (string) $participant->name,
		'surname'              => (string) $participant->surname,
		'signup_name'          => $signup ? (string) $signup->name : null,
		'signup_surname'       => $signup ? (string) $signup->surname : null,
		'email_profile'        => $participant->email_profile,
		'status'               => $participant->status,
		'confirmation_tokens'  => $confirmation_tokens,
		'mailing_request'      => $mailing_request ? $mailing_request->source : null,
		'label'                => $label,
		'option_ids'           => $option_ids,
		'confirmed_option_ids' => $confirmed,
		'over_capacity'        => $signup ? (int) $signup->over_capacity : null,
		'transaction_id'       => $signup && $signup->transaction_id ? (int) $signup->transaction_id : null,
		'payment_link_count'   => $payment_link_count,
		'mail'                 => $mail,
	)
) . "\n";
