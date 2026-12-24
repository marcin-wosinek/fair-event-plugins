<?php
/**
 * Fixture for the team member notification specs (#2608).
 *
 * Run via WP-CLI against the wp-env tests instance:
 *   wp eval-file wp-content/mu-plugins/scripts/member-notifications-fixture.php '<json>'
 *
 * The argument is a list of `[step, …arguments]`, run in order in one
 * process. Prints `E2E_MEMBER_NOTIFICATIONS:{"results":[…]}` with one result
 * per step:
 *
 * - `feed <label>`: a feed with a published page.
 * - `event <termId> <isoWeek>`: an event on that week's Wednesday.
 * - `connect`: WhatsApp validated for the double's sender, with an approved
 *   template for `<summaryUrl>` when one is given.
 * - `bot <id>`: the Telegram bot with that bot ID.
 * - `member {name, email, phone}`: a directory profile.
 * - `choose <memberId> {email, whatsapp, telegram, hour, chat}`: preferences
 *   made with a fresh link; WhatsApp with consent, Telegram paired with the
 *   private chat `chat`.
 * - `remind <sourceId> <memberId> <date> <summaryUrl>`: a date-only reminder,
 *   with the feed's template when a summary link is given.
 * - `weekly <sourceId> <memberId> <summaryUrl>`: an enabled weekly reminder.
 * - `week <isoWeek> <sourceId>`: the weekly reminder's scheduled run.
 * - `week-converted <isoWeek> <sourceId> <memberId> <date> <summaryUrl>`: the
 *   same, replaced by a date-only reminder while the run is busy.
 * - `weekly-state <sourceId>`.
 * - `unschedule`, as deactivating the plugin does, and `scheduled`.
 * - `tick <Y-m-d H:i>`: a delivery run at that moment of the site time zone.
 * - `crash <Y-m-d H:i>`: the same, ending the process while the first
 *   provider is contacted. Prints no result.
 * - `age <sourceId> <minutes>`: moves unfinished sends into the past.
 * - `option <name> <value|null>`: sets or deletes an option.
 * - `state <sourceId>`: the feed's newest reminder with its sends.
 * - `log`: messages the doubles received, and clears them.
 * - `expired-token <memberId>`: a token of the current link, past its time.
 * - `expire-challenge <memberId>`, `telegram-secret`, `raw-secrets`.
 * - `incoming {from, text, timestamp, phone_number_id}`: an authenticated
 *   incoming WhatsApp message.
 * - `sender <phoneNumberId>`: another WhatsApp sender.
 * - `delete-member <memberId>`.
 * - `cleanup {termIds, pageIds, sourceIds, eventIds, memberIds}`.
 *
 * @package FairEventsE2E
 */

defined( 'ABSPATH' ) || exit;

use FairEvents\Database\EventSourceRepository;
use FairEvents\Models\EventDates;
use FairEventsExperimental\Core\Cron;
use FairEventsExperimental\Frontend\WeeklySummaryPage;
use FairEventsExperimental\MemberNotifications\Channels;
use FairEventsExperimental\MemberNotifications\DatedReminderDispatcher;
use FairEventsExperimental\MemberNotifications\DatedReminders;
use FairEventsExperimental\MemberNotifications\DatedReminderSchedule;
use FairEventsExperimental\MemberNotifications\Preferences;
use FairEventsExperimental\MemberNotifications\PreferencesToken;
use FairEventsExperimental\MemberNotifications\Storage;
use FairEventsExperimental\Models\TeamMemberRepository;
use FairEventsExperimental\Telegram\Configuration as TelegramConfiguration;
use FairEventsExperimental\WhatsApp\Client;
use FairEventsExperimental\WhatsApp\Configuration;
use FairEventsExperimental\WhatsApp\ReminderDispatcher;
use FairEventsExperimental\WhatsApp\ReminderRuns;
use FairEventsExperimental\WhatsApp\ReminderSchedule;
use FairEventsExperimental\WhatsApp\SharingReminders;
use FairEventsExperimental\WhatsApp\Webhook;
use FairEventsShared\Security\ProtectedOptions;

require_once __DIR__ . '/../lib/event-factory.php';

/**
 * Template of a feed.
 *
 * @param string $url Summary link, or ''.
 * @return array|null
 */
function fair_e2e_member_template( $url ) {
	return '' === (string) $url ? null : array(
		'name'     => 'member_summary',
		'language' => 'es_ES',
		'url'      => (string) $url,
	);
}

/**
 * Run the date-only reminders at a fixed moment.
 *
 * @param string $moment 'Y-m-d H:i' in the site time zone.
 * @return array
 */
function fair_e2e_member_tick( $moment ) {
	$clock = static function () use ( $moment ) {
		return ( new DateTimeImmutable( $moment, wp_timezone() ) )->setTimezone( wp_timezone() );
	};
	return ( new DatedReminderDispatcher( $clock ) )->run();
}

/**
 * Run one step.
 *
 * @param string $step Step.
 * @param array  $args Arguments.
 * @return mixed
 */
function fair_e2e_member_step( $step, array $args ) {
	global $wpdb;
	switch ( $step ) {
		case 'feed':
			$suffix    = sanitize_key( (string) $args[0] ) . '-' . strtolower( wp_generate_password( 6, false ) );
			$category  = wp_insert_term( 'E2E members ' . $suffix, 'category' );
			$page_id   = wp_insert_post(
				array(
					'post_type'   => 'page',
					'post_status' => 'publish',
					'post_title'  => 'E2E members page ' . $suffix,
				)
			);
			$source_id = ( new EventSourceRepository() )->create(
				'E2E members ' . $suffix,
				'e2e-members-' . $suffix,
				array(
					array(
						'source_type' => 'categories',
						'config'      => array( 'category_ids' => array( (int) $category['term_id'] ) ),
					),
				),
				true,
				$page_id
			);
			return array(
				'termId'     => (int) $category['term_id'],
				'pageId'     => (int) $page_id,
				'sourceId'   => (int) $source_id,
				'name'       => 'E2E members ' . $suffix,
				'summaryUrl' => WeeklySummaryPage::url( 'e2e-members-' . $suffix ),
			);
		case 'event':
			preg_match( '/^(\d{4})-W(\d{2})$/', (string) $args[1], $week );
			$day      = ( new DateTimeImmutable( 'now', new DateTimeZone( 'UTC' ) ) )->setISODate( (int) $week[1], (int) $week[2], 3 )->format( 'Y-m-d' );
			$event_id = fair_e2e_create_event( 'E2E member event ' . wp_rand( 1000, 9999 ), '<!-- wp:paragraph --><p>Fixture.</p><!-- /wp:paragraph -->' );
			wp_set_object_terms( $event_id, array( (int) $args[0] ), 'category' );
			EventDates::save( $event_id, $day . ' 18:00:00', $day . ' 20:00:00', false );
			return $event_id;
		case 'connect':
			update_option( 'fair_events_experimental_whatsapp_access_token', 'e2e-member-notifications-0123456789', false );
			Configuration::save( '100000000000001', '200000000000002' );
			Configuration::record_validation(
				array(
					'display_phone_number' => '+34 600 000 002',
					'verified_name'        => 'Fair Events E2E',
					'quality_rating'       => 'GREEN',
				)
			);
			if ( ! empty( $args[0] ) ) {
				$template   = fair_e2e_member_template( $args[0] );
				$existing   = (array) get_option( 'fair_e2e_whatsapp_extra_templates', array() );
				$existing[] = array(
					'name'       => $template['name'],
					'language'   => $template['language'],
					'status'     => 'APPROVED',
					'category'   => 'UTILITY',
					'components' => array(
						array(
							'type' => 'BODY',
							'text' => 'Comparte el resumen semanal.',
						),
						array(
							'type'    => 'BUTTONS',
							'buttons' => array(
								array(
									'type' => 'URL',
									'text' => 'Abrir',
									'url'  => $template['url'],
								),
							),
						),
					),
				);
				update_option( 'fair_e2e_whatsapp_extra_templates', $existing, false );
			}
			return null !== Configuration::validation();
		case 'bot':
			return TelegramConfiguration::connect( $args[0] . ':e2e-telegram-token-0123456789' );
		case 'member':
			return (int) ( new TeamMemberRepository() )->create( $args[0] )['id'];
		case 'choose':
			$member_id = (int) $args[0];
			$choices   = $args[1];
			Preferences::issue_link( $member_id, Preferences::get( $member_id )['link_generation'] );
			$member = ( new TeamMemberRepository() )->find( $member_id );
			if ( ! empty( $choices['chat'] ) ) {
				$bot       = TelegramConfiguration::bot()['id'];
				$challenge = Preferences::start_pairing( Preferences::get( $member_id ), $bot );
				Preferences::consume_challenge(
					$challenge,
					$bot,
					array(
						'id'       => (string) $choices['chat'],
						'name'     => 'E2E chat',
						'username' => 'e2e_chat',
					)
				);
				$paired = Preferences::get( $member_id );
				Preferences::confirm_candidate( $paired, $paired['candidate_key'], $bot );
			}
			return Preferences::save(
				Preferences::get( $member_id ),
				array(
					'email'    => ! empty( $choices['email'] ),
					'whatsapp' => ! empty( $choices['whatsapp'] ),
					'telegram' => ! empty( $choices['telegram'] ),
					'hour'     => (int) ( $choices['hour'] ?? 9 ),
					'consent'  => empty( $choices['whatsapp'] ) ? '' : Channels::consent_fingerprint( Client::normalize_recipient( (string) $member['phone'] ) ),
				)
			);
		case 'remind':
			$saved = DatedReminders::save(
				(int) $args[0],
				array(
					'member_id'      => (int) $args[1],
					'member_name'    => 'E2E',
					'send_date'      => (string) $args[2],
					'template'       => fair_e2e_member_template( $args[3] ?? '' ),
					'converted_week' => '',
				)
			);
			return is_array( $saved ) ? $saved['id'] : $saved;
		case 'weekly':
			$member   = ( new TeamMemberRepository() )->find( (int) $args[1] );
			$reminder = SharingReminders::save(
				(int) $args[0],
				array(
					'enabled'     => true,
					'day_of_week' => 2,
					'time_of_day' => '11:30',
					'recipient'   => array(
						'kind'      => 'member',
						'member_id' => (int) $args[1],
						'name'      => (string) $member['name'],
					),
					'consent'     => SharingReminders::consent_for( Client::normalize_recipient( (string) $member['phone'] ) ),
					'template'    => fair_e2e_member_template( $args[2] ),
				)
			);
			ReminderSchedule::reschedule( (int) $args[0], $reminder );
			return ReminderSchedule::next_run( (int) $args[0] );
		case 'week':
			return ( new ReminderDispatcher() )->run( (string) $args[0], (int) $args[1] );
		case 'week-converted':
			// Convert while the weekly run is asking Meta for its templates.
			add_filter(
				'pre_http_request',
				static function ( $preempt, $parsed_args, $url ) use ( $args ) {
					if ( false !== strpos( $url, '/message_templates' ) ) {
						fair_e2e_member_step( 'remind', array( $args[1], $args[2], $args[3], $args[4] ) );
						SharingReminders::convert( (int) $args[1] );
					}
					return $preempt;
				},
				1,
				3
			);
			return ( new ReminderDispatcher() )->run( (string) $args[0], (int) $args[1] );
		case 'unschedule':
			Cron::unschedule( Cron::OWNED_HOOKS );
			return wp_next_scheduled( DatedReminderSchedule::HOOK );
		case 'scheduled':
			return wp_get_schedule( DatedReminderSchedule::HOOK );
		case 'weekly-state':
			return array(
				'reminder' => SharingReminders::get( (int) $args[0] ),
				'next'     => ReminderSchedule::next_run( (int) $args[0] ),
			);
		case 'tick':
			return fair_e2e_member_tick( (string) $args[0] );
		case 'crash':
			add_filter(
				'pre_http_request',
				static function ( $preempt, $parsed_args, $url ) {
					if ( false !== strpos( $url, '/sendMessage' ) ) {
						exit( 0 );
					}
					return $preempt;
				},
				1,
				3
			);
			return fair_e2e_member_tick( (string) $args[0] );
		case 'age':
			$ids = $wpdb->get_col( $wpdb->prepare( 'SELECT id FROM %i WHERE source_id = %d', Storage::reminders_table(), (int) $args[0] ) );
			foreach ( $ids as $id ) {
				$wpdb->query( $wpdb->prepare( 'UPDATE %i SET attempted_at = %s WHERE reminder_id = %d AND state = %s', Storage::sends_table(), gmdate( 'Y-m-d H:i:s', time() - 60 * (int) $args[1] ), (int) $id, 'sending' ) );
			}
			return count( $ids );
		case 'option':
			return null === $args[1] ? delete_option( (string) $args[0] ) : update_option( (string) $args[0], $args[1], false );
		case 'state':
			$id       = (int) $wpdb->get_var( $wpdb->prepare( 'SELECT MAX(id) FROM %i WHERE source_id = %d', Storage::reminders_table(), (int) $args[0] ) );
			$reminder = DatedReminders::find( $id );
			$sends    = array();
			foreach ( DatedReminders::sends( $id ) as $channel => $send ) {
				$sends[ $channel ] = $send['state'] . ( '' === $send['reason'] ? '' : ':' . $send['reason'] ) . '/' . $send['attempts'];
			}
			return array(
				'state'  => $reminder['state'],
				'reason' => $reminder['reason'],
				'date'   => $reminder['send_date'],
				'sends'  => (object) $sends,
			);
		case 'log':
			$log = array(
				'email'    => array_values( array_map( static fn( $entry ) => is_array( $entry['to'] ) ? reset( $entry['to'] ) : $entry['to'], (array) get_option( 'fair_e2e_captured_mail', array() ) ) ),
				'telegram' => array_column( (array) get_option( 'fair_e2e_telegram_requests', array() ), 'chat_id' ),
				'whatsapp' => array_values( array_filter( array_column( array_filter( (array) get_option( 'fair_e2e_whatsapp_requests', array() ), static fn( $entry ) => 'POST' === $entry['method'] ), 'to' ) ) ),
			);
			foreach ( array( 'fair_e2e_captured_mail', 'fair_e2e_telegram_requests', 'fair_e2e_whatsapp_requests' ) as $option ) {
				delete_option( $option );
			}
			return $log;
		case 'expired-token':
			return PreferencesToken::encode( (int) $args[0], Preferences::get( (int) $args[0] )['link_generation'], time() - 60 );
		case 'expire-challenge':
			return $wpdb->update( Storage::preferences_table(), array( 'challenge_expires_at' => gmdate( 'Y-m-d H:i:s', time() - 60 ) ), array( 'member_id' => (int) $args[0] ) );
		case 'telegram-secret':
			return TelegramConfiguration::secret();
		case 'raw-secrets':
			return array( ProtectedOptions::raw( TelegramConfiguration::TOKEN_OPTION ), ProtectedOptions::raw( TelegramConfiguration::SECRET_OPTION ) );
		case 'incoming':
			do_action( Webhook::INCOMING_HOOK, $args[0] );
			return true;
		case 'sender':
			Configuration::save( '100000000000001', (string) $args[0] );
			return true;
		case 'delete-member':
			return ( new TeamMemberRepository() )->delete( (int) $args[0] );
		case 'cleanup':
			$created = $args[0];
			foreach ( (array) ( $created['eventIds'] ?? array() ) as $event_id ) {
				$wpdb->delete( $wpdb->prefix . 'fair_event_dates', array( 'event_id' => (int) $event_id ), array( '%d' ) );
				wp_delete_post( (int) $event_id, true );
			}
			foreach ( (array) ( $created['sourceIds'] ?? array() ) as $source_id ) {
				ReminderSchedule::unschedule( (int) $source_id );
				SharingReminders::delete( (int) $source_id );
				$wpdb->query( $wpdb->prepare( 'DELETE reminders, sends FROM %i reminders LEFT JOIN %i sends ON sends.reminder_id = reminders.id WHERE reminders.source_id = %d', Storage::reminders_table(), Storage::sends_table(), (int) $source_id ) );
				if ( ReminderRuns::is_installed() ) {
					$wpdb->delete( ReminderRuns::table_name(), array( 'source_id' => (int) $source_id ), array( '%d' ) );
				}
				( new EventSourceRepository() )->delete( (int) $source_id );
			}
			foreach ( (array) ( $created['memberIds'] ?? array() ) as $member_id ) {
				( new TeamMemberRepository() )->delete( (int) $member_id );
			}
			foreach ( (array) ( $created['pageIds'] ?? array() ) as $page_id ) {
				wp_delete_post( (int) $page_id, true );
			}
			foreach ( (array) ( $created['termIds'] ?? array() ) as $term_id ) {
				wp_delete_term( (int) $term_id, 'category' );
			}
			return true;
	}
	WP_CLI::error( 'Unknown step: ' . $step );
}

$fixture_results = array();
foreach ( (array) json_decode( (string) ( $args[0] ?? '[]' ), true ) as $fixture_step ) {
	$fixture_results[] = fair_e2e_member_step( (string) array_shift( $fixture_step ), $fixture_step );
}

echo 'E2E_MEMBER_NOTIFICATIONS:' . wp_json_encode( array( 'results' => $fixture_results ) ) . "\n";
