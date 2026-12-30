<?php
/**
 * Fixture for pending mailing requests (#2950).
 *
 * Run via WP-CLI against the wp-env tests instance:
 *   wp eval-file wp-content/mu-plugins/scripts/mailing-requests-fixture.php state <email>
 *   wp eval-file wp-content/mu-plugins/scripts/mailing-requests-fixture.php state-id <participant ID>
 *   wp eval-file wp-content/mu-plugins/scripts/mailing-requests-fixture.php other-plugin <email>
 *   wp eval-file wp-content/mu-plugins/scripts/mailing-requests-fixture.php expire <email> <request|link>
 *   wp eval-file wp-content/mu-plugins/scripts/mailing-requests-fixture.php old-form <email> [no-token]
 *   wp eval-file wp-content/mu-plugins/scripts/mailing-requests-fixture.php upgrade <suffix>
 *   wp eval-file wp-content/mu-plugins/scripts/mailing-requests-fixture.php upgrade-log <email>
 *   wp eval-file wp-content/mu-plugins/scripts/mailing-requests-fixture.php cron
 *   wp eval-file wp-content/mu-plugins/scripts/mailing-requests-fixture.php backdate <email>
 *   wp eval-file wp-content/mu-plugins/scripts/mailing-requests-fixture.php stale <email>
 *   wp eval-file wp-content/mu-plugins/scripts/mailing-requests-fixture.php cleanup <emails>
 *
 * `state` reports a participant's permission, pending request (also an
 * overdue one the sweep has not ended), the outcome of an ended one, link,
 * permission log, complete log entries by time (`evidence`), entries still
 * to be written (`unlogged`), the administrators' notice about those, and the
 * methods of their waiting or sent emails. `expire` ends the request or only its link; for a request it then
 * runs the sweep as WP-Cron would. `old-form` repeats what Fair Form did
 * before #2951: it marks the profile pending, then asks for a token;
 * `no-token` stops in between, as a failed token did. `upgrade` stores
 * profiles as earlier versions did, converts them twice and reports both
 * results. `upgrade-log` removes what #2942 added to the tables, as on a
 * site updated from the version before, upgrades twice and reports the
 * participant's log and request. `cron` runs the five-minute tick.
 * `state-id` is `state` for a profile without an address. `other-plugin`
 * creates a subscriber the way a plugin unaware of the consent log does.
 * `backdate` moves the time of queued log entries an hour back. `stale`
 * withdraws a subscriber, then saves a name through a profile read before.
 * `cleanup` takes a comma-separated list.
 *
 * Prints a single `E2E_MAILING_REQUESTS:{json}` line.
 *
 * @package FairEventsE2E
 */

defined( 'ABSPATH' ) || exit;

use FairAudience\Database\ConsentLogUpgrade;
use FairAudience\Database\EmailConfirmationTokenRepository;
use FairAudience\Database\MailingRequestUpgrade;
use FairAudience\Database\ParticipantRepository;
use FairAudience\Services\EmailService;

global $wpdb;

$fixture_action = $args[0] ?? '';
$fixture_email  = sanitize_email( $args[1] ?? '' );
$fixture_out    = array();
$fixture_tables = array(
	'participants' => $wpdb->prefix . 'fair_audience_participants',
	'requests'     => $wpdb->prefix . 'fair_audience_mailing_requests',
	'tokens'       => $wpdb->prefix . 'fair_audience_email_confirmation_tokens',
	'log'          => $wpdb->prefix . 'fair_audience_email_consent_log',
	'feeds'        => $wpdb->prefix . 'fair_audience_participant_feeds',
);

// phpcs:disable WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- test fixture, no cache to honour.
$fixture_id = in_array( $fixture_action, array( 'cleanup', 'upgrade', 'cron' ), true ) ? 0 : (int) $wpdb->get_var(
	$wpdb->prepare( 'SELECT id FROM %i WHERE email = %s', $fixture_tables['participants'], $fixture_email )
);

if ( 'state-id' === $fixture_action ) {
	$fixture_id     = (int) ( $args[1] ?? 0 );
	$fixture_email  = '';
	$fixture_action = 'state';
}

if ( 'state' === $fixture_action ) {
	$fixture_emails = array();
	foreach ( (array) _get_cron_array() as $fixture_hooks ) {
		foreach ( $fixture_hooks[ EmailService::DEFERRED_EMAIL_HOOK ] ?? array() as $fixture_event ) {
			if ( isset( $fixture_event['args'][1][0]->email ) && $fixture_event['args'][1][0]->email === $fixture_email ) {
				$fixture_emails[] = $fixture_event['args'][0];
			}
		}
	}
	// WP-Cron may have sent them already.
	foreach ( (array) get_option( 'fair_e2e_captured_mail', array() ) as $fixture_entry ) {
		if ( in_array( $fixture_email, (array) $fixture_entry['to'], true ) ) {
			$fixture_emails[] = false !== strpos( (string) $fixture_entry['body'], 'confirm_email_key=' ) ? 'send_confirmation_email' : 'send_manage_subscription_link';
		}
	}
	require_once ABSPATH . 'wp-admin/includes/admin.php';
	wp_set_current_user(
		(int) get_users(
			array(
				'role'   => 'administrator',
				'number' => 1,
				'fields' => 'ID',
			)
		)[0]
	);
	set_current_screen( 'dashboard' );
	ob_start();
	( new \FairAudience\Admin\AdminHooks() )->render_unlogged_withdrawals_notice();
	$fixture_notice = ob_get_clean();

	$fixture_out = array(
		'participant' => $wpdb->get_row( $wpdb->prepare( 'SELECT id, email_profile, status FROM %i WHERE id = %d', $fixture_tables['participants'], $fixture_id ), ARRAY_A ),
		'request'     => $wpdb->get_row( $wpdb->prepare( 'SELECT revision, source, preferences, import_protected, requested_at, expires_at FROM %i WHERE participant_id = %d AND outcome IS NULL', $fixture_tables['requests'], $fixture_id ), ARRAY_A ),
		'ended'       => $wpdb->get_row( $wpdb->prepare( 'SELECT source, preferences, expires_at, outcome, resolved_at FROM %i WHERE participant_id = %d AND outcome IS NOT NULL', $fixture_tables['requests'], $fixture_id ), ARRAY_A ),
		'token'       => $wpdb->get_row( $wpdb->prepare( 'SELECT token, request_revision, expires_at FROM %i WHERE participant_id = %d', $fixture_tables['tokens'], $fixture_id ), ARRAY_A ),
		'log'         => $wpdb->get_results( $wpdb->prepare( 'SELECT old_profile, new_profile, source FROM %i WHERE participant_id = %d ORDER BY id', $fixture_tables['log'], $fixture_id ), ARRAY_A ),
		'evidence'    => $wpdb->get_results( $wpdb->prepare( 'SELECT old_profile, new_profile, source, performed_by, created_at, event_date_id FROM %i WHERE participant_id = %d ORDER BY created_at, id', $fixture_tables['log'], $fixture_id ), ARRAY_A ),
		'unlogged'    => json_decode( (string) $wpdb->get_var( $wpdb->prepare( 'SELECT unlogged_withdrawals FROM %i WHERE id = %d', $fixture_tables['participants'], $fixture_id ) ), true ),
		'notice'      => $fixture_notice,
		'emails'      => $fixture_emails,
	);
} elseif ( 'expire' === $fixture_action ) {
	$fixture_is_request = 'request' === ( $args[2] ?? '' );
	$wpdb->update(
		$fixture_tables[ $fixture_is_request ? 'requests' : 'tokens' ],
		array( 'expires_at' => gmdate( 'Y-m-d H:i:s', time() - HOUR_IN_SECONDS ) ),
		array( 'participant_id' => $fixture_id )
	);
	if ( $fixture_is_request ) {
		\FairAudience\Hooks\PendingSubscriptionTimeoutHooks::run();
	}
	$fixture_out = array( 'participant_id' => $fixture_id );
} elseif ( 'old-form' === $fixture_action ) {
	$fixture_participant         = ( new ParticipantRepository() )->get_by_id( $fixture_id );
	$fixture_participant->status = 'pending';
	$fixture_participant->save();
	$fixture_token = 'no-token' === ( $args[2] ?? '' ) ? null : ( new EmailConfirmationTokenRepository() )->create_token( $fixture_participant->id );
	$fixture_out   = array( 'token' => $fixture_token ? $fixture_token->token : null );
} elseif ( 'upgrade' === $fixture_action ) {
	$fixture_suffix = sanitize_title( $args[1] ?? '' );
	$fixture_time   = static function ( $offset ) {
		return gmdate( 'Y-m-d H:i:s', time() + $offset );
	};
	// Profile, status, last change, link expiry, link choices, log source.
	$fixture_cases = array(
		'subscriber'  => array( 'marketing', 'confirmed', -9 * DAY_IN_SECONDS, null, null, 'verbal_admin' ),
		'signup'      => array( 'marketing', 'pending', -2 * DAY_IN_SECONDS, HOUR_IN_SECONDS, '{"feed_ids":[7]}', null ),
		'expired'     => array( 'marketing', 'pending', -9 * DAY_IN_SECONDS, null, null, null ),
		'import'      => array( 'marketing', 'pending', -30 * DAY_IN_SECONDS, null, null, 'csv_import' ),
		'import-none' => array( 'minimal', 'pending', -30 * DAY_IN_SECONDS, null, null, 'csv_import' ),
		'form'        => array( 'declined', 'pending', -30 * DAY_IN_SECONDS, null, null, null ),
		'weekly'      => array( 'minimal', 'pending', -DAY_IN_SECONDS, HOUR_IN_SECONDS, '{"feed_ids":[7],"marketing":false}', null ),
	);
	$fixture_ids   = array();
	foreach ( $fixture_cases as $fixture_case => list( $fixture_profile, $fixture_status, $fixture_changed, $fixture_link, $fixture_choices, $fixture_source ) ) {
		$wpdb->insert(
			$fixture_tables['participants'],
			array(
				'name'          => 'Upgrade',
				'email'         => "upgrade-{$fixture_case}-{$fixture_suffix}@example.test",
				'email_profile' => $fixture_profile,
				'status'        => $fixture_status,
				'updated_at'    => $fixture_time( $fixture_changed ),
			)
		);
		$fixture_new                  = (int) $wpdb->insert_id;
		$fixture_ids[ $fixture_case ] = $fixture_new;
		$wpdb->insert(
			$fixture_tables['feeds'],
			array(
				'participant_id' => $fixture_new,
				'feed_id'        => 5,
			)
		);
		if ( null !== $fixture_link ) {
			$wpdb->insert(
				$fixture_tables['tokens'],
				array(
					'participant_id'      => $fixture_new,
					'token'               => wp_generate_password( 32, false ),
					'expires_at'          => $fixture_time( $fixture_link ),
					'pending_preferences' => $fixture_choices,
				)
			);
		}
		if ( $fixture_source ) {
			$wpdb->insert(
				$fixture_tables['log'],
				array(
					'participant_id' => $fixture_new,
					'new_profile'    => $fixture_profile,
					'source'         => $fixture_source,
				)
			);
		}
	}

	$fixture_read = static function () use ( $wpdb, $fixture_tables, $fixture_ids ) {
		$rows = array();
		foreach ( $fixture_ids as $case => $id ) {
			$rows[ $case ] = array(
				'participant' => $wpdb->get_row( $wpdb->prepare( 'SELECT email_profile, status FROM %i WHERE id = %d', $fixture_tables['participants'], $id ), ARRAY_A ),
				'request'     => $wpdb->get_row( $wpdb->prepare( 'SELECT revision, source, preferences, import_protected, requested_at, expires_at FROM %i WHERE participant_id = %d', $fixture_tables['requests'], $id ), ARRAY_A ),
				'token'       => $wpdb->get_row( $wpdb->prepare( 'SELECT token, request_revision FROM %i WHERE participant_id = %d', $fixture_tables['tokens'], $id ), ARRAY_A ),
				'feeds'       => array_map( 'intval', $wpdb->get_col( $wpdb->prepare( 'SELECT feed_id FROM %i WHERE participant_id = %d', $fixture_tables['feeds'], $id ) ) ),
			);
		}
		return $rows;
	};

	$fixture_log = static function () use ( $wpdb, $fixture_tables ) {
		return (int) $wpdb->get_var( $wpdb->prepare( 'SELECT COUNT(*) FROM %i', $fixture_tables['log'] ) );
	};

	$fixture_out['log'] = array( $fixture_log() );
	delete_option( MailingRequestUpgrade::OPTION );
	$fixture_out['done']  = MailingRequestUpgrade::run();
	$fixture_out['first'] = $fixture_read();
	$fixture_out['log'][] = $fixture_log();
	// Something else is logged for the imported member before the repeat.
	$wpdb->insert(
		$fixture_tables['log'],
		array(
			'participant_id' => $fixture_ids['import'],
			'new_profile'    => 'minimal',
			'source'         => 'admin_edit',
		)
	);
	delete_option( MailingRequestUpgrade::OPTION );
	MailingRequestUpgrade::run();
	$fixture_out['second'] = $fixture_read();
} elseif ( 'upgrade-log' === $fixture_action ) {
	$fixture_read  = static function () use ( $wpdb, $fixture_tables, $fixture_id ) {
		return array(
			'since'   => get_option( ConsentLogUpgrade::OPTION ),
			'log'     => (int) $wpdb->get_var( $wpdb->prepare( 'SELECT COUNT(*) FROM %i', $fixture_tables['log'] ) ),
			'request' => $wpdb->get_row( $wpdb->prepare( 'SELECT import_protected, expires_at, outcome FROM %i WHERE participant_id = %d', $fixture_tables['requests'], $fixture_id ), ARRAY_A ),
		);
	};
	$fixture_since = get_option( ConsentLogUpgrade::OPTION );

	delete_option( ConsentLogUpgrade::OPTION );
	$fixture_out['before'] = (int) $wpdb->get_var( $wpdb->prepare( 'SELECT COUNT(*) FROM %i', $fixture_tables['log'] ) );
	// phpcs:disable WordPress.DB.DirectDatabaseQuery.SchemaChange -- the tables of the version before.
	$wpdb->query( $wpdb->prepare( 'ALTER TABLE %i DROP COLUMN unlogged_withdrawals', $fixture_tables['participants'] ) );
	$wpdb->query( $wpdb->prepare( 'ALTER TABLE %i DROP COLUMN outcome, DROP COLUMN resolved_at', $fixture_tables['requests'] ) );
	// phpcs:enable WordPress.DB.DirectDatabaseQuery.SchemaChange

	$fixture_out['done']   = ConsentLogUpgrade::run();
	$fixture_out['first']  = $fixture_read();
	$fixture_out['again']  = ConsentLogUpgrade::run();
	$fixture_out['second'] = $fixture_read();
	update_option( ConsentLogUpgrade::OPTION, $fixture_since );
} elseif ( 'other-plugin' === $fixture_action ) {
	$fixture_out = array(
		'saved' => ( new \FairAudience\Models\Participant(
			array(
				'name'          => 'Other',
				'email'         => $fixture_email,
				'email_profile' => 'marketing',
			)
		) )->save(),
	);
} elseif ( 'cron' === $fixture_action ) {
	\FairAudience\Hooks\PendingSubscriptionTimeoutHooks::run();
	$fixture_out = array( 'ok' => true );
} elseif ( 'backdate' === $fixture_action ) {
	$fixture_entries = json_decode( (string) $wpdb->get_var( $wpdb->prepare( 'SELECT unlogged_withdrawals FROM %i WHERE id = %d', $fixture_tables['participants'], $fixture_id ) ), true );
	foreach ( $fixture_entries as &$fixture_entry ) {
		$fixture_entry['created_at'] = gmdate( 'Y-m-d H:i:s', strtotime( $fixture_entry['created_at'] . ' UTC' ) - HOUR_IN_SECONDS );
	}
	unset( $fixture_entry );
	$wpdb->update( $fixture_tables['participants'], array( 'unlogged_withdrawals' => wp_json_encode( $fixture_entries ) ), array( 'id' => $fixture_id ) );
	$fixture_out = array( 'entries' => $fixture_entries );
} elseif ( 'stale' === $fixture_action ) {
	$fixture_stale = ( new ParticipantRepository() )->get_by_id( $fixture_id );
	$fixture_fresh = ( new ParticipantRepository() )->get_by_id( $fixture_id );
	( new \FairAudience\Services\MailingRequests() )->change_permission( $fixture_id, 'minimal', 'subscription_page', array( $fixture_fresh, 'save' ) );
	$fixture_stale->name = 'Renamed';
	$fixture_out         = array( 'saved' => $fixture_stale->save() );
} elseif ( 'cleanup' === $fixture_action ) {
	foreach ( array_filter( explode( ',', (string) ( $args[1] ?? '' ) ) ) as $fixture_email ) {
		$fixture_id = (int) $wpdb->get_var( $wpdb->prepare( 'SELECT id FROM %i WHERE email = %s', $fixture_tables['participants'], $fixture_email ) );
		delete_transient( 'fair_audience_signup_' . md5( $fixture_email ) );
		delete_transient( 'fair_audience_audience_signup_' . md5( $fixture_email ) );
		if ( ! $fixture_id ) {
			continue;
		}
		foreach ( array( 'requests', 'tokens', 'log', 'feeds' ) as $fixture_table ) {
			$wpdb->delete( $fixture_tables[ $fixture_table ], array( 'participant_id' => $fixture_id ), array( '%d' ) );
		}
		$wpdb->delete( $fixture_tables['participants'], array( 'id' => $fixture_id ), array( '%d' ) );
	}
	$fixture_out = array( 'ok' => true );
} else {
	WP_CLI::error( 'Usage: mailing-requests-fixture.php state|expire|old-form|upgrade|upgrade-log|cron|backdate|stale|cleanup …' );
}
// phpcs:enable WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching

echo 'E2E_MAILING_REQUESTS:' . wp_json_encode( $fixture_out ) . "\n";
