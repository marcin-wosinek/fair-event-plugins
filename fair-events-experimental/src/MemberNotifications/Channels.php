<?php
/**
 * State of a team member's notification channels.
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\MemberNotifications;

use FairEventsExperimental\Core\Features;
use FairEventsExperimental\Telegram\Configuration as TelegramConfiguration;
use FairEventsExperimental\WhatsApp\Client;
use FairEventsExperimental\WhatsApp\Configuration;
use FairEventsExperimental\WhatsApp\Connector;

defined( 'WPINC' ) || die;

/**
 * Works out, for one member, which channels are chosen, which can be used
 * now and what keeps the others from sending. Each channel stands alone:
 * email and Telegram work while WhatsApp is off, and the other way round.
 */
class Channels {
	public const EMAIL    = 'email';
	public const WHATSAPP = 'whatsapp';
	public const TELEGRAM = 'telegram';
	public const ALL      = array( self::EMAIL, self::WHATSAPP, self::TELEGRAM );

	/**
	 * Every channel's state, with its address. For delivery only; use
	 * {@see self::present()} for anything that leaves the server.
	 *
	 * @param array $member      Directory profile.
	 * @param array $preferences {@see Preferences::get()} row.
	 * @return array<string, array{enabled: bool, reason: string, ready: bool, opted_in: bool, address: string, masked: string}>
	 *     `reason` is what is missing ('' when nothing is), `ready` is
	 *     chosen and usable, `opted_in` is chosen with the member's part of
	 *     the setup done, whatever the site's.
	 */
	public static function resolve( array $member, array $preferences ) {
		$email  = sanitize_email( trim( (string) $member['email'] ) );
		$email  = is_email( $email ) ? $email : '';
		$digits = Client::normalize_recipient( (string) $member['phone'] );
		$chat   = self::bound_chat( $preferences );

		$consented = self::consented( $preferences, $digits );
		if ( ! self::whatsapp_available() ) {
			$whatsapp_reason = 'whatsapp_unavailable';
		} elseif ( '' === $digits ) {
			$whatsapp_reason = 'no_number';
		} else {
			$whatsapp_reason = $consented ? '' : 'needs_consent';
		}

		if ( ! TelegramConfiguration::ready() ) {
			$telegram_reason = 'telegram_unavailable';
		} else {
			$telegram_reason = '' === $chat ? 'not_connected' : '';
		}

		return array(
			self::EMAIL    => self::channel( $preferences['email_enabled'], '' === $email ? 'no_address' : '', '' !== $email, $email, self::mask_email( $email ) ),
			self::WHATSAPP => self::channel( $preferences['whatsapp_enabled'], $whatsapp_reason, $consented, $digits, '' === $digits ? '' : Client::mask_recipient( $digits ) ),
			self::TELEGRAM => self::channel( $preferences['telegram_enabled'], $telegram_reason, '' !== $chat, $chat, '' === $chat ? '' : self::chat_label( $preferences['telegram_name'], $preferences['telegram_username'] ) ),
		);
	}

	/**
	 * Channel states without addresses.
	 *
	 * @param array $channels {@see self::resolve()} result.
	 * @return array<string, array>
	 */
	public static function present( array $channels ) {
		return array_map(
			static function ( $channel ) {
				return array(
					'enabled'     => $channel['enabled'],
					'ready'       => $channel['ready'],
					'reason'      => $channel['reason'],
					'destination' => $channel['masked'],
				);
			},
			$channels
		);
	}

	/**
	 * Whether the member chose a channel and did their part of its setup.
	 *
	 * @param array $channels {@see self::resolve()} result.
	 * @return bool
	 */
	public static function any_opted_in( array $channels ) {
		return in_array( true, array_column( $channels, 'opted_in' ), true );
	}

	/**
	 * Whether the site can send WhatsApp messages.
	 *
	 * @return bool
	 */
	public static function whatsapp_available() {
		return Features::is_enabled( 'whatsapp' ) && Connector::status()['configured'] && null !== Configuration::validation();
	}

	/**
	 * What a consent is stored for: a number and the sender in use, hashed
	 * so neither is copied. Another number or sender no longer matches.
	 *
	 * @param string $digits Number, digits only.
	 * @return string '' while either is missing.
	 */
	public static function consent_fingerprint( $digits ) {
		$sender = Configuration::ids()['phone_number_id'];
		return '' === (string) $digits || '' === $sender ? '' : wp_hash( 'member-whatsapp-consent|' . $digits . '|' . $sender, 'auth' );
	}

	/**
	 * Read settings again that another request may have changed while a
	 * delivery run was busy.
	 *
	 * @return void
	 */
	public static function refresh_settings() {
		$options = array( Configuration::WABA_OPTION, Configuration::PHONE_OPTION, Configuration::VALIDATION_OPTION, TelegramConfiguration::TOKEN_OPTION, TelegramConfiguration::BOT_OPTION, 'alloptions', 'notoptions' );
		foreach ( $options as $option ) {
			wp_cache_delete( $option, 'options' );
		}
	}

	/**
	 * A Telegram account as plain text, e.g. "Ana Demo (@ana)".
	 *
	 * @param string $name     Name.
	 * @param string $username Username without `@`, or ''.
	 * @return string
	 */
	public static function chat_label( $name, $username ) {
		return trim( $name . ( '' === (string) $username ? '' : ' (@' . $username . ')' ) );
	}

	/**
	 * Whether consent is stored for this number and the sender in use.
	 *
	 * @param array  $preferences Preferences.
	 * @param string $digits      Number, digits only.
	 * @return bool
	 */
	private static function consented( array $preferences, $digits ) {
		$fingerprint = self::consent_fingerprint( $digits );
		return '' !== $fingerprint && '' !== $preferences['whatsapp_consent'] && hash_equals( $fingerprint, $preferences['whatsapp_consent'] );
	}

	/**
	 * The confirmed chat, while it belongs to the bot in use.
	 *
	 * @param array $preferences Preferences.
	 * @return string Chat ID, or ''.
	 */
	private static function bound_chat( array $preferences ) {
		$bot = TelegramConfiguration::bot();
		return $bot && '' !== $preferences['telegram_chat_id'] && $preferences['telegram_bot_id'] === $bot['id'] ? $preferences['telegram_chat_id'] : '';
	}

	/**
	 * An email address with its name hidden.
	 *
	 * @param string $email Address, or ''.
	 * @return string
	 */
	private static function mask_email( $email ) {
		$at = strrpos( $email, '@' );
		return $at ? mb_substr( $email, 0, 1 ) . '•••' . substr( $email, $at ) : '';
	}

	/**
	 * Build a channel state.
	 *
	 * @param bool   $enabled Whether the member chose the channel.
	 * @param string $reason  What is missing, or ''.
	 * @param bool   $set_up  Whether the member's part is done.
	 * @param string $address Address, number or chat ID.
	 * @param string $masked  Address to show.
	 * @return array
	 */
	private static function channel( $enabled, $reason, $set_up, $address, $masked ) {
		return array(
			'enabled'  => $enabled,
			'reason'   => $reason,
			'ready'    => $enabled && '' === $reason,
			'opted_in' => $enabled && $set_up,
			'address'  => $address,
			'masked'   => $masked,
		);
	}
}
