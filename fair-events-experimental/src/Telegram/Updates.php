<?php
/**
 * Reads Telegram updates.
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\Telegram;

defined( 'WPINC' ) || die;

/**
 * Reduces a Telegram update to the one thing this plugin accepts: a start
 * message with a pairing challenge, sent by a person in their own private
 * chat with the bot. Groups, channels, other bots and everything else are
 * ignored.
 */
class Updates {

	/**
	 * The pairing request in an update.
	 *
	 * @param mixed $update Decoded update.
	 * @return array{challenge: string, chat: array{id: string, name: string, username: string}}|null
	 */
	public static function pairing( $update ) {
		$message = is_array( $update ) && is_array( $update['message'] ?? null ) ? $update['message'] : array();
		$chat    = is_array( $message['chat'] ?? null ) ? $message['chat'] : array();
		$from    = is_array( $message['from'] ?? null ) ? $message['from'] : array();
		if (
			'private' !== ( $chat['type'] ?? '' )
			|| ! is_int( $chat['id'] ?? null )
			|| $chat['id'] <= 0
			|| ( $from['id'] ?? null ) !== $chat['id']
			|| false !== ( $from['is_bot'] ?? null )
			|| ! is_string( $message['text'] ?? null )
			|| ! preg_match( '/^\/start ([A-Za-z0-9_-]{43})\z/', $message['text'], $match )
		) {
			return null;
		}
		$username = (string) ( $from['username'] ?? '' );
		return array(
			'challenge' => $match[1],
			'chat'      => array(
				'id'       => (string) $chat['id'],
				'name'     => self::plain_text( trim( ( is_string( $from['first_name'] ?? null ) ? $from['first_name'] : '' ) . ' ' . ( is_string( $from['last_name'] ?? null ) ? $from['last_name'] : '' ) ), 191 ),
				'username' => preg_match( '/^\w{1,64}\z/', $username ) ? $username : '',
			),
		);
	}

	/**
	 * Text someone else chose, safe to show as text: without control
	 * characters or marks that reorder or hide what follows.
	 *
	 * @param mixed $value  Text.
	 * @param int   $length Longest result, in characters.
	 * @return string
	 */
	public static function plain_text( $value, $length ) {
		$text = is_string( $value ) ? preg_replace( '/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/u', '', $value ) : '';
		return mb_substr( trim( (string) $text ), 0, $length );
	}
}
