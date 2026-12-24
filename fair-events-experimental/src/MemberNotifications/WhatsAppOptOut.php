<?php
/**
 * WhatsApp opt-outs of team members.
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\MemberNotifications;

use FairEventsExperimental\WhatsApp\Configuration;

defined( 'WPINC' ) || die;

/**
 * Turns WhatsApp reminders off for a member who answers STOP, or the same
 * word in one of the supported languages. Listens to the authenticated
 * incoming-message hook, which may repeat a message; repeating is safe.
 *
 * Reminders that are already waiting are not sent either: delivery reads
 * the preferences again just before each send. The consent an administrator
 * recorded for a weekly reminder is a separate record and is left alone.
 */
class WhatsAppOptOut {

	/** Whole messages that mean "stop", in lower case. */
	private const WORDS = array( 'stop', 'stop all', 'unsubscribe', 'cancel', 'baja', 'parar', 'detener', 'cancelar', 'stopp', 'abmelden', 'arrêt', 'arret', 'arrêter', 'désabonner', 'rezygnuję', 'rezygnuje', 'wypisz' );

	/**
	 * Handle an incoming message.
	 *
	 * @param mixed $message Message from {@see \FairEventsExperimental\WhatsApp\Webhook::INCOMING_HOOK}.
	 * @return void
	 * @throws \RuntimeException When the opt-out could not be stored, so Meta sends it again.
	 */
	public static function handle( $message ) {
		if ( ! is_array( $message ) || ! self::is_opt_out( $message['text'] ?? null ) || (string) ( $message['phone_number_id'] ?? '' ) !== Configuration::ids()['phone_number_id'] ) {
			return;
		}
		$fingerprint = Channels::consent_fingerprint( (string) ( $message['from'] ?? '' ) );
		$asked_at    = (int) ( $message['timestamp'] ?? 0 );
		if ( '' !== $fingerprint && ! Preferences::withdraw_whatsapp( $fingerprint, $asked_at > 0 ? $asked_at : time() ) ) {
			throw new \RuntimeException( 'The opt-out could not be stored.' );
		}
	}

	/**
	 * Whether a message only asks to stop.
	 *
	 * @param mixed $text Message text.
	 * @return bool
	 */
	public static function is_opt_out( $text ) {
		return is_string( $text ) && in_array( mb_strtolower( trim( $text, " \t\r\n.!¡\"'" ) ), self::WORDS, true );
	}
}
