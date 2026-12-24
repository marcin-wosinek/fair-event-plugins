<?php
/**
 * Sends date-only sharing reminders.
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\MemberNotifications;

use FairEventsExperimental\Frontend\WeeklySummaryPage;
use FairEventsExperimental\Models\TeamMemberRepository;
use FairEventsExperimental\Services\WeeklySummary;
use FairEventsExperimental\Telegram\Client as TelegramClient;
use FairEventsExperimental\Telegram\Configuration as TelegramConfiguration;
use FairEventsExperimental\WhatsApp\Client;
use FairEventsExperimental\WhatsApp\Configuration;
use FairEventsExperimental\WhatsApp\Connector;
use FairEventsExperimental\WhatsApp\Deliveries;
use FairEventsExperimental\WhatsApp\ReminderDispatcher;
use FairEventsExperimental\WhatsApp\ReminderRuns;
use FairEventsExperimental\WhatsApp\ReminderSchedule;
use FairEventsExperimental\WhatsApp\SharingReminders;
use FairEventsShared\Helpers\DisplayText;

defined( 'WPINC' ) || die;

/**
 * Runs every five minutes and sends the reminders whose window is open: on
 * or after their date, within the member's preferred hour. Nothing about
 * the time is stored, so a changed hour, date, member or time zone applies
 * at the next run, and a missed window rolls over to the next day.
 *
 * Each channel is claimed first; then the reminder, the member, their
 * preferences, consent and the channel's readiness are read again, and only
 * then is the provider contacted. An accepted or uncertain send is never
 * repeated. A refusal that trying again can fix is repeated at later runs
 * inside the window, for that channel only.
 */
class DatedReminderDispatcher {

	/**
	 * Returns the current moment in the site time zone.
	 *
	 * @var callable
	 */
	private $clock;

	/**
	 * Constructor.
	 *
	 * @param callable|null $clock Returns a \DateTimeImmutable in the site time zone, for tests.
	 */
	public function __construct( $clock = null ) {
		$this->clock = $clock ? $clock : array( ReminderSchedule::class, 'now' );
	}

	/**
	 * Cron callback.
	 *
	 * @return array<int, string> What happened to each due reminder, by ID.
	 */
	public function run() {
		DatedReminders::settle_interrupted();
		DatedReminders::prune();
		$results = array();
		foreach ( DatedReminders::due_ids( $this->now()->format( 'Y-m-d' ) ) as $id ) {
			$results[ $id ] = $this->deliver( $id );
		}
		return $results;
	}

	/**
	 * Send one due reminder on every channel that can take it now.
	 *
	 * @param int $id Reminder ID.
	 * @return string Reason nothing could be sent, or the reminder's state.
	 */
	private function deliver( $id ) {
		$context = $this->context( $id );
		if ( isset( $context['end'] ) ) {
			DatedReminders::finish( $id, $context['end'], $context['block'] );
			return $context['block'];
		}
		if ( '' === $context['block'] ) {
			$summary = ( new WeeklySummary() )->build( (string) $context['source']['slug'], ReminderSchedule::iso_week( $this->now() ) );
			if ( is_wp_error( $summary ) ) {
				$context['block'] = 'summary_unavailable';
			} elseif ( empty( $summary['events'] ) ) {
				$context['block'] = 'empty_week';
			}
		}
		if ( '' !== $context['block'] ) {
			if ( ! in_array( $context['block'], array( 'outside_window', 'not_pending' ), true ) ) {
				DatedReminders::note( $id, $context['block'] );
			}
			return $context['block'];
		}

		foreach ( Channels::ALL as $channel ) {
			$this->attempt( $id, $channel );
		}
		return $this->conclude( $id );
	}

	/**
	 * Everything a send depends on, read now.
	 *
	 * @param int $id Reminder ID.
	 * @return array `block` (reason nothing may be sent, or ''), `end`
	 *     (final state, when the reminder can never be sent) and, when not
	 *     blocked, `reminder`, `source`, `url` and `channels`.
	 */
	private function context( $id ) {
		Channels::refresh_settings();
		$reminder = DatedReminders::find( $id );
		if ( ! $reminder || DatedReminders::PENDING !== $reminder['state'] ) {
			return array( 'block' => 'not_pending' );
		}
		$source = ReminderDispatcher::source( $reminder['source_id'] );
		if ( null === $source ) {
			return array(
				'block' => 'feed_deleted',
				'end'   => DatedReminders::CANCELLED,
			);
		}
		if ( ! $source || empty( $source['enabled'] ) ) {
			return array( 'block' => 'feed_unavailable' );
		}
		$member = ( new TeamMemberRepository() )->find( $reminder['member_id'] );
		if ( ! $member ) {
			return array(
				'block' => 'member_deleted',
				'end'   => DatedReminders::CANCELLED,
			);
		}
		$preferences = Preferences::get( $reminder['member_id'] );
		if ( ! SendWindow::is_open( $this->now(), $preferences['send_hour'], $reminder['send_date'] ) ) {
			return array( 'block' => 'outside_window' );
		}
		$weekly = self::weekly_block( $reminder );
		if ( '' !== $weekly ) {
			return 'weekly_delivered' === $weekly
				? array(
					'block' => $weekly,
					'end'   => DatedReminders::COMPLETED,
				)
				: array( 'block' => $weekly );
		}
		$url = WeeklySummaryPage::url( (string) $source['slug'] );
		return array(
			'block'    => '',
			'reminder' => $reminder,
			'source'   => $source,
			'url'      => $url,
			'channels' => self::channels( $member, $preferences, $reminder, $url ),
		);
	}

	/**
	 * The member's channels as this reminder can use them: WhatsApp also
	 * needs a template whose button opens the feed's summary.
	 *
	 * @param array  $member      Directory profile.
	 * @param array  $preferences Preferences.
	 * @param array  $reminder    Reminder.
	 * @param string $url         The feed's weekly-summary link.
	 * @return array {@see Channels::resolve()} result.
	 */
	public static function channels( array $member, array $preferences, array $reminder, $url ) {
		$channels = Channels::resolve( $member, $preferences );
		$whatsapp = &$channels[ Channels::WHATSAPP ];
		if ( '' === $whatsapp['reason'] ) {
			if ( ! $reminder['template'] ) {
				$whatsapp['reason'] = 'no_template';
			} elseif ( ! SharingReminders::same_url( $reminder['template']['url'], $url ) ) {
				$whatsapp['reason'] = 'template_url_changed';
			}
			$whatsapp['ready'] = $whatsapp['enabled'] && '' === $whatsapp['reason'];
		}
		return $channels;
	}

	/**
	 * What the feed's former weekly reminder still means for this one: it
	 * was turned back on, a run of it is busy, or it already delivered the
	 * week this reminder took over.
	 *
	 * @param array $reminder Reminder.
	 * @return string 'weekly_active', 'weekly_running', 'weekly_delivered' or ''.
	 */
	private static function weekly_block( array $reminder ) {
		$weekly = SharingReminders::get( $reminder['source_id'] );
		if ( $weekly && $weekly['enabled'] && Channels::whatsapp_available() ) {
			return 'weekly_active';
		}
		return '' === $reminder['converted_week'] ? '' : self::weekly_run( $reminder['source_id'], $reminder['converted_week'] );
	}

	/**
	 * What a feed's weekly run of one week did.
	 *
	 * @param int    $source_id Event feed ID.
	 * @param string $week      ISO week.
	 * @return string 'weekly_running', 'weekly_delivered' or ''.
	 */
	public static function weekly_run( $source_id, $week ) {
		$run = ReminderRuns::is_installed() ? ( new ReminderRuns() )->for_week( $source_id, $week ) : null;
		if ( ! $run ) {
			return '';
		}
		if ( in_array( $run['state'], array( ReminderRuns::SENDING, ReminderRuns::ACCEPTED, ReminderRuns::UNCERTAIN ), true ) ) {
			return 'weekly_delivered';
		}
		// A claimed run reads the reminder again before it sends, so an old
		// claim is a run that stopped without sending.
		$recent = strtotime( $run['created_at'] . ' UTC' ) > time() - DatedReminders::INTERRUPTED_MINUTES * MINUTE_IN_SECONDS;
		return ReminderRuns::CLAIMED === $run['state'] && $recent ? 'weekly_running' : '';
	}

	/**
	 * Try one channel once.
	 *
	 * @param int    $id      Reminder ID.
	 * @param string $channel Channel.
	 * @return void
	 */
	private function attempt( $id, $channel ) {
		$before = $this->context( $id );
		if ( '' !== $before['block'] || ! $before['channels'][ $channel ]['ready'] || ! DatedReminders::claim( $id, $channel ) ) {
			return;
		}

		if ( Channels::WHATSAPP === $channel ) {
			$offer = self::check_template( $before['reminder']['template'], $before['url'] );
			if ( '' !== $offer['reason'] ) {
				DatedReminders::record( $id, $channel, $offer['temporary'] ? DatedReminders::RETRY : DatedReminders::FAILED, $offer['reason'] );
				return;
			}
		}

		// Whatever changed since the checks above, or while another worker
		// or the template request was busy, applies to this send.
		$now = $this->context( $id );
		if (
			'' !== $now['block']
			|| ! $now['channels'][ $channel ]['ready']
			|| $now['url'] !== $before['url']
			|| $now['reminder']['template'] !== $before['reminder']['template']
		) {
			DatedReminders::release( $id, $channel );
			return;
		}

		$result = $this->send( $id, $channel, $now );
		if ( $result['ok'] ) {
			DatedReminders::record( $id, $channel, DatedReminders::ACCEPTED );
			return;
		}
		$state = DatedReminders::UNCERTAIN;
		if ( 'not_accepted' === $result['outcome'] ) {
			$state = $result['temporary'] ? DatedReminders::RETRY : DatedReminders::FAILED;
		}
		DatedReminders::record( $id, $channel, $state, $result['code'] );
	}

	/**
	 * Contact the provider. The claim is stored, so a crash from here on
	 * leaves the send uncertain.
	 *
	 * @param int    $id      Reminder ID.
	 * @param string $channel Channel.
	 * @param array  $context Context read after the claim.
	 * @return array `ok`, `outcome`, `temporary` and `code`.
	 */
	private function send( $id, $channel, array $context ) {
		$address = $context['channels'][ $channel ]['address'];
		$masked  = $context['channels'][ $channel ]['masked'];
		$feed    = DisplayText::decode( (string) $context['source']['name'] );

		if ( Channels::WHATSAPP === $channel ) {
			$ids        = Configuration::ids();
			$template   = $context['reminder']['template'];
			$deliveries = new Deliveries();
			$delivery   = $deliveries->start(
				array(
					'origin'            => 'scheduled',
					'waba_id'           => $ids['waba_id'],
					'phone_number_id'   => $ids['phone_number_id'],
					'template_name'     => $template['name'],
					'template_language' => $template['language'],
					'recipient'         => $masked,
				)
			);
			if ( ! $delivery ) {
				return self::not_sent( 'not_recorded' );
			}
			DatedReminders::describe( $id, $channel, $masked, $delivery );
			$result = ( new Client( Connector::token() ) )->send_template( $ids['phone_number_id'], $address, $template['name'], $template['language'] );
			$deliveries->finish( $delivery, $result );
			return array_merge( array( 'temporary' => false ), $result );
		}

		DatedReminders::describe( $id, $channel, $masked );
		$text = self::text( $feed, $context['url'] );
		if ( Channels::TELEGRAM === $channel ) {
			return ( new TelegramClient( TelegramConfiguration::token() ) )->send_message( $address, $text );
		}
		/* translators: %s: event feed name */
		return self::send_email( $address, sprintf( __( 'Reminder: share this week’s events of %s', 'fair-events-experimental' ), $feed ), $text );
	}

	/**
	 * Message of an email or Telegram reminder, as plain text.
	 *
	 * @param string $feed Event feed name, decoded.
	 * @param string $url  The feed's weekly-summary link.
	 * @return string
	 */
	private static function text( $feed, $url ) {
		return sprintf(
			/* translators: 1: event feed name, 2: link to the feed's weekly summary */
			__( "Time to share this week’s events of %1\$s. Open the summary, copy the message and post it in your community:\n\n%2\$s", 'fair-events-experimental' ),
			$feed,
			$url
		);
	}

	/**
	 * Send an email.
	 *
	 * @param string $address Address.
	 * @param string $subject Subject.
	 * @param string $text    Message.
	 * @return array
	 */
	private static function send_email( $address, $subject, $text ) {
		$uncertain = false;
		$on_failed = static function ( $error ) use ( &$uncertain ) {
			$uncertain = self::mail_may_have_left( $error );
		};
		add_action( 'wp_mail_failed', $on_failed );
		try {
			$sent = wp_mail( $address, $subject, $text );
		} finally {
			remove_action( 'wp_mail_failed', $on_failed );
		}
		if ( $sent ) {
			return array( 'ok' => true );
		}
		return $uncertain
			? array(
				'ok'        => false,
				'outcome'   => 'uncertain',
				'temporary' => false,
				'code'      => 'mail_unconfirmed',
			)
			: self::not_sent( 'mail_failed' );
	}

	/**
	 * Whether a failed email may have gone out: the SMTP server got the
	 * content and never answered. The same rule as Fair Payments
	 * Connector's email channel.
	 *
	 * @param mixed $error Error passed to `wp_mail_failed`.
	 * @return bool
	 */
	private static function mail_may_have_left( $error ) {
		global $phpmailer;
		if ( ! is_wp_error( $error ) || ! $phpmailer instanceof \PHPMailer\PHPMailer\PHPMailer || 'smtp' !== $phpmailer->Mailer ) { // phpcs:ignore WordPress.NamingConventions.ValidVariableName.UsedPropertyNotSnakeCase -- PHPMailer property.
			return false;
		}
		$refused = (string) ( $phpmailer->getTranslations()['data_not_accepted'] ?? '' );
		if ( '' === $refused || false === strpos( (string) $error->get_error_message(), $refused ) ) {
			return false;
		}
		return empty( $phpmailer->getSMTPInstance()->getError()['smtp_code'] );
	}

	/**
	 * Whether WhatsApp still offers the reminder's template.
	 *
	 * @param array  $template Template.
	 * @param string $url      The feed's weekly-summary link.
	 * @return array{reason: string, temporary: bool}
	 */
	private static function check_template( array $template, $url ) {
		$templates = ( new Client( Connector::token() ) )->templates( Configuration::ids()['waba_id'] );
		if ( ! $templates['ok'] ) {
			return array(
				'reason'    => 'templates_unavailable',
				'temporary' => ! empty( $templates['temporary'] ),
			);
		}
		return array(
			'reason'    => ReminderDispatcher::offered( $templates['templates'], $template, $url ) ? '' : 'template_invalid',
			'temporary' => false,
		);
	}

	/**
	 * End the reminder once nothing is left to try.
	 *
	 * It ends when every channel that can send has a final result: as
	 * completed when at least one message may have gone out, as failed when
	 * all were refused. While no channel can send, it waits.
	 *
	 * @param int $id Reminder ID.
	 * @return string The reminder's state, or why it waits.
	 */
	private function conclude( $id ) {
		$context = $this->context( $id );
		if ( '' !== $context['block'] ) {
			return $context['block'];
		}
		$sends     = DatedReminders::sends( $id );
		$delivered = false;
		$refused   = false;
		foreach ( $sends as $channel => $send ) {
			$delivered = $delivered || in_array( $send['state'], array( DatedReminders::ACCEPTED, DatedReminders::UNCERTAIN ), true );
			$refused   = $refused || DatedReminders::FAILED === $send['state'];
			if ( DatedReminders::SENDING === $send['state'] ) {
				return 'sending';
			}
			if ( DatedReminders::RETRY === $send['state'] && $context['channels'][ $channel ]['ready'] ) {
				DatedReminders::note( $id, 'retrying' );
				return 'retrying';
			}
		}
		foreach ( $context['channels'] as $channel => $state ) {
			if ( $state['ready'] && ( ! isset( $sends[ $channel ] ) || DatedReminders::WAITING === $sends[ $channel ]['state'] ) ) {
				return 'waiting';
			}
		}
		if ( ! $delivered && ! $refused ) {
			DatedReminders::note( $id, 'no_ready_channel' );
			return 'no_ready_channel';
		}
		foreach ( $context['channels'] as $channel => $state ) {
			if ( ! $state['ready'] && ( $state['enabled'] || isset( $sends[ $channel ] ) ) ) {
				DatedReminders::skip( $id, $channel, $state['enabled'] ? $state['reason'] : 'channel_off' );
			}
		}
		$final = $delivered ? DatedReminders::COMPLETED : DatedReminders::FAILED;
		DatedReminders::finish( $id, $final );
		return $final;
	}

	/**
	 * A confirmed failure that trying again can fix.
	 *
	 * @param string $code Reason code.
	 * @return array
	 */
	private static function not_sent( $code ) {
		return array(
			'ok'        => false,
			'outcome'   => 'not_accepted',
			'temporary' => true,
			'code'      => $code,
		);
	}

	/**
	 * The current moment, in the site time zone.
	 *
	 * @return \DateTimeImmutable
	 */
	private function now() {
		return call_user_func( $this->clock );
	}
}
