<?php
/**
 * Telegram bot for team member notifications.
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\Telegram;

use FairEventsExperimental\API\TelegramWebhookController;
use FairEventsExperimental\MemberNotifications\Preferences;
use FairEventsShared\Security\ProtectedOptions;

defined( 'WPINC' ) || die;

/**
 * Stores the bot that messages team members: its token and webhook secret,
 * both encrypted, the identity Telegram confirmed for it and the state of
 * its webhook. Neither secret is ever returned to a browser.
 *
 * The bot is separate from the one Fair Payments Connector and Event
 * notifications use, because a bot has a single webhook.
 */
class Configuration {
	public const TOKEN_OPTION   = 'fair_events_experimental_telegram_bot_token';
	public const SECRET_OPTION  = 'fair_events_experimental_telegram_webhook_secret';
	public const BOT_OPTION     = 'fair_events_experimental_telegram_bot';
	public const WEBHOOK_OPTION = 'fair_events_experimental_telegram_webhook';

	/**
	 * Encrypt both secrets at rest. Runs on every request, before either
	 * option is read.
	 *
	 * @return void
	 */
	public static function init() {
		ProtectedOptions::protect( self::TOKEN_OPTION );
		ProtectedOptions::protect( self::SECRET_OPTION );
	}

	/**
	 * Whether a value can be a bot token.
	 *
	 * @param mixed $value Candidate.
	 * @return bool
	 */
	public static function valid_token( $value ) {
		return is_string( $value ) && 1 === preg_match( '/^\d{5,20}:[A-Za-z0-9_-]{20,100}\z/', $value );
	}

	/**
	 * The bot token.
	 *
	 * @return string '' when none is stored or it cannot be read.
	 */
	public static function token() {
		$token = get_option( self::TOKEN_OPTION, '' );
		return self::valid_token( $token ) ? $token : '';
	}

	/**
	 * The webhook secret.
	 *
	 * @return string
	 */
	public static function secret() {
		return (string) get_option( self::SECRET_OPTION, '' );
	}

	/**
	 * The bot Telegram confirmed for the stored token.
	 *
	 * @return array{id: string, username: string, name: string}|null
	 */
	public static function bot() {
		$bot = get_option( self::BOT_OPTION, null );
		return is_array( $bot ) && ! empty( $bot['id'] ) && ! empty( $bot['username'] )
			? array(
				'id'       => (string) $bot['id'],
				'username' => (string) $bot['username'],
				'name'     => (string) ( $bot['name'] ?? '' ),
			)
			: null;
	}

	/**
	 * Whether messages can be sent.
	 *
	 * @return bool
	 */
	public static function ready() {
		return '' !== self::token() && null !== self::bot();
	}

	/**
	 * Whether members can connect a chat: the webhook that receives their
	 * start message is registered at this site's current address.
	 *
	 * @return bool
	 */
	public static function pairing_ready() {
		$webhook = self::webhook();
		return self::ready() && '' !== self::secret() && $webhook['registered'] && self::webhook_url() === $webhook['url'];
	}

	/**
	 * Address Telegram sends updates to.
	 *
	 * @return string
	 */
	public static function webhook_url() {
		/**
		 * Filters the address Telegram sends updates to, for a site reached
		 * through a tunnel or proxy. Telegram only accepts HTTPS.
		 *
		 * @param string $url Address of the webhook route.
		 */
		return (string) apply_filters( 'fair_events_experimental_telegram_webhook_url', TelegramWebhookController::callback_url() );
	}

	/**
	 * State of the webhook.
	 *
	 * @return array{registered: bool, url: string, error: string, checked_at: string}
	 */
	public static function webhook() {
		$stored = get_option( self::WEBHOOK_OPTION, array() );
		$stored = is_array( $stored ) ? $stored : array();
		return array(
			'registered' => ! empty( $stored['registered'] ),
			'url'        => (string) ( $stored['url'] ?? '' ),
			'error'      => (string) ( $stored['error'] ?? '' ),
			'checked_at' => (string) ( $stored['checked_at'] ?? '' ),
		);
	}

	/**
	 * Check a bot token with Telegram, store it and register the webhook.
	 * Nothing changes when Telegram refuses the token. Another bot than
	 * before drops every member's chat with the old one.
	 *
	 * @param string $token Bot token.
	 * @return array{ok: bool, code: string} `ok` once the token is stored;
	 *     the webhook's own result is in {@see self::webhook()}.
	 */
	public static function connect( $token ) {
		if ( ! ProtectedOptions::can_store( self::TOKEN_OPTION ) || ! ProtectedOptions::can_store( self::SECRET_OPTION ) ) {
			return self::result( 'not_stored' );
		}
		$identity = ( new Client( $token ) )->identity();
		if ( ! $identity['ok'] ) {
			return self::result( $identity['code'] );
		}

		$previous_token = self::token();
		$previous_bot   = self::bot();
		if ( ! self::store( self::TOKEN_OPTION, $token ) || ! self::store( self::SECRET_OPTION, wp_generate_password( 48, false ) ) ) {
			return self::result( 'not_stored' );
		}
		update_option( self::BOT_OPTION, $identity['bot'], false );
		Preferences::forget_other_bots( $identity['bot']['id'] );
		if ( '' !== $previous_token && $previous_bot && $previous_bot['id'] !== $identity['bot']['id'] ) {
			// Best effort: the old bot would otherwise keep calling this site.
			( new Client( $previous_token ) )->delete_webhook();
		}
		self::register_webhook();
		return array(
			'ok'   => true,
			'code' => '',
		);
	}

	/**
	 * Register the webhook and check the result with Telegram.
	 *
	 * @return void
	 */
	public static function register_webhook() {
		$url = self::webhook_url();
		if ( 0 !== strpos( $url, 'https://' ) ) {
			self::record_webhook( false, $url, 'https_required' );
			return;
		}
		$set = ( new Client( self::token() ) )->set_webhook( $url, self::secret() );
		if ( ! $set['ok'] ) {
			self::record_webhook( false, $url, $set['code'] );
			return;
		}
		self::check_webhook();
	}

	/**
	 * Ask Telegram which webhook the bot has, and whether calls to it fail.
	 *
	 * @return void
	 */
	public static function check_webhook() {
		$url  = self::webhook_url();
		$info = ( new Client( self::token() ) )->webhook_info();
		if ( ! $info['ok'] ) {
			// Unknown, not broken: keep what was known and show the failure.
			$known = self::webhook();
			self::record_webhook( $known['registered'], $known['url'], $info['code'] );
			return;
		}
		$registered = $info['url'] === $url;
		$error      = '';
		if ( ! $registered ) {
			$error = 'webhook_missing';
		} elseif ( $info['failing'] ) {
			$error = 'webhook_failing';
		}
		self::record_webhook( $registered, $info['url'], $error );
	}

	/**
	 * Remove the bot. Members' chats stay stored for the same bot, but
	 * nothing is sent without it.
	 *
	 * @return void
	 */
	public static function disconnect() {
		if ( '' !== self::token() ) {
			( new Client( self::token() ) )->delete_webhook();
		}
		foreach ( array( self::TOKEN_OPTION, self::SECRET_OPTION, self::BOT_OPTION, self::WEBHOOK_OPTION ) as $option ) {
			delete_option( $option );
		}
	}

	/**
	 * Store a secret and confirm it can be read back.
	 *
	 * @param string $option Option.
	 * @param string $value  Secret.
	 * @return bool
	 */
	private static function store( $option, $value ) {
		update_option( $option, $value, false );
		return ! ProtectedOptions::last_write_failed( $option ) && get_option( $option ) === $value;
	}

	/**
	 * Remember the webhook's state.
	 *
	 * @param bool   $registered Whether Telegram calls this site.
	 * @param string $url        Registered address.
	 * @param string $error      Problem code, or ''.
	 * @return void
	 */
	private static function record_webhook( $registered, $url, $error ) {
		update_option(
			self::WEBHOOK_OPTION,
			array(
				'registered' => (bool) $registered,
				'url'        => (string) $url,
				'error'      => (string) $error,
				'checked_at' => gmdate( 'Y-m-d H:i:s' ),
			),
			false
		);
	}

	/**
	 * A failed result.
	 *
	 * @param string $code Problem code.
	 * @return array{ok: bool, code: string}
	 */
	private static function result( $code ) {
		return array(
			'ok'   => false,
			'code' => (string) $code,
		);
	}
}
