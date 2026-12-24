<?php
/**
 * Team members' notification preferences.
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\MemberNotifications;

use FairEventsExperimental\Models\TeamMemberRepository;

defined( 'WPINC' ) || die;

// phpcs:disable WordPress.DB.DirectDatabaseQuery

/**
 * Stores what each team member chose on their private preferences page, the
 * state of that page's link, and their Telegram connection. Contact details
 * stay in the directory; this table never holds an address or number, only
 * a salted fingerprint of the WhatsApp number consent was given for.
 *
 * A member without a row receives nothing: every channel is off and the
 * hour is 09:00.
 *
 * Every write made with a link names the link's generation in its WHERE
 * clause, so a form opened before the link was replaced changes nothing.
 */
class Preferences {
	public const DEFAULT_HOUR = 9;

	/** Minutes a Telegram pairing challenge can be used. */
	public const CHALLENGE_MINUTES = 15;

	/** Columns cleared with a Telegram candidate and challenge. */
	private const NO_PAIRING = array(
		'candidate_key'        => '',
		'candidate_chat_id'    => '',
		'candidate_bot_id'     => '',
		'candidate_name'       => '',
		'candidate_username'   => '',
		'challenge_digest'     => '',
		'challenge_generation' => '',
		'challenge_bot_id'     => '',
		'challenge_expires_at' => null,
	);

	/** Columns cleared with a Telegram connection. */
	private const NO_BINDING = array(
		'telegram_chat_id'      => '',
		'telegram_bot_id'       => '',
		'telegram_name'         => '',
		'telegram_username'     => '',
		'telegram_connected_at' => null,
	);

	/**
	 * A member's preferences, read from the database every time.
	 *
	 * @param int $member_id Team member ID.
	 * @return array Typed row, with the defaults when nothing is stored.
	 */
	public static function get( $member_id ) {
		global $wpdb;
		$row = $wpdb->get_row( $wpdb->prepare( 'SELECT * FROM %i WHERE member_id = %d', Storage::preferences_table(), (int) $member_id ), ARRAY_A );
		return $row ? self::normalize( $row ) : self::defaults( $member_id );
	}

	/**
	 * Preferences of a member who has none stored.
	 *
	 * @param int $member_id Team member ID.
	 * @return array
	 */
	public static function defaults( $member_id ) {
		return self::normalize( array( 'member_id' => (int) $member_id ) );
	}

	/**
	 * Preferences of every member who has some, by member ID.
	 *
	 * @return array<int, array>
	 */
	public static function all() {
		global $wpdb;
		$rows = $wpdb->get_results( $wpdb->prepare( 'SELECT * FROM %i', Storage::preferences_table() ), ARRAY_A );
		$all  = array();
		foreach ( $rows ? $rows : array() as $row ) {
			$all[ (int) $row['member_id'] ] = self::normalize( $row );
		}
		return $all;
	}

	/**
	 * The member and preferences a link's token opens now.
	 *
	 * @param string $token Token.
	 * @return array{member: array, preferences: array}|null Null for every
	 *     kind of invalid link, so the reason is never disclosed.
	 */
	public static function for_token( $token ) {
		$claims = PreferencesToken::decode( $token );
		if ( ! $claims ) {
			return null;
		}
		$preferences = self::get( $claims['member_id'] );
		if ( '' === $preferences['link_generation'] || ! hash_equals( $preferences['link_generation'], $claims['generation'] ) ) {
			return null;
		}
		$member = ( new TeamMemberRepository() )->find( $claims['member_id'] );
		return $member
			? array(
				'member'      => $member,
				'preferences' => $preferences,
			)
			: null;
	}

	/**
	 * Issue a member's link, replacing the current one. The previous link,
	 * its open forms and any unfinished Telegram pairing stop working in the
	 * same statement; choices and the confirmed connection stay.
	 *
	 * @param int    $member_id Team member ID.
	 * @param string $current   Generation being replaced, '' for none.
	 * @return bool False when another request issued a link meanwhile, or
	 *     the link could not be stored.
	 */
	public static function issue_link( $member_id, $current ) {
		if ( ! self::ensure_row( $member_id ) ) {
			return false;
		}
		$now = time();
		return self::update(
			array_merge(
				self::NO_PAIRING,
				array(
					'link_generation' => bin2hex( random_bytes( 16 ) ),
					'link_issued_at'  => self::mysql( $now ),
					'link_expires_at' => self::mysql( $now + PreferencesToken::LIFETIME_DAYS * DAY_IN_SECONDS ),
				)
			),
			array(
				'member_id'       => (int) $member_id,
				'link_generation' => (string) $current,
			)
		) > 0;
	}

	/**
	 * Save a member's choices, made with their link.
	 *
	 * Turning WhatsApp off withdraws its consent. Consent is stored only
	 * when `consent` carries the fingerprint of the number the member saw.
	 *
	 * @param array $preferences Current preferences, from {@see for_token()}.
	 * @param array $choices     `email`, `whatsapp`, `telegram` (bool), `hour` (int)
	 *                           and `consent` (fingerprint, or '' to keep what is stored).
	 * @return bool False when the link was replaced meanwhile.
	 */
	public static function save( array $preferences, array $choices ) {
		$fields = array(
			'email_enabled'    => $choices['email'] ? 1 : 0,
			'whatsapp_enabled' => $choices['whatsapp'] ? 1 : 0,
			'telegram_enabled' => $choices['telegram'] ? 1 : 0,
			'send_hour'        => (int) $choices['hour'],
		);
		if ( ! $choices['whatsapp'] ) {
			$fields['whatsapp_consent']    = '';
			$fields['whatsapp_consent_at'] = null;
		} elseif ( '' !== $choices['consent'] ) {
			$fields['whatsapp_consent']    = $choices['consent'];
			$fields['whatsapp_consent_at'] = self::mysql( time() );
		}
		return self::update_with_link( $preferences, $fields );
	}

	/**
	 * Start pairing a Telegram chat. A new challenge replaces the previous
	 * one and any candidate; a confirmed connection stays until another
	 * chat is confirmed.
	 *
	 * @param array  $preferences Current preferences.
	 * @param string $bot_id      Bot in use.
	 * @return string|null The challenge for the bot's start link, or null
	 *     when the link was replaced meanwhile. Only its digest is stored.
	 */
	public static function start_pairing( array $preferences, $bot_id ) {
		// 32 random bytes are 43 characters; Telegram allows 64.
		$challenge = rtrim( strtr( base64_encode( random_bytes( 32 ) ), '+/', '-_' ), '=' ); // phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.obfuscation_base64_encode -- URL-safe text for a start link.
		$stored    = self::update_with_link(
			$preferences,
			array_merge(
				self::NO_PAIRING,
				array(
					'challenge_digest'     => hash( 'sha256', $challenge ),
					'challenge_generation' => $preferences['link_generation'],
					'challenge_bot_id'     => (string) $bot_id,
					'challenge_expires_at' => self::mysql( time() + self::CHALLENGE_MINUTES * MINUTE_IN_SECONDS ),
				)
			)
		);
		return $stored ? $challenge : null;
	}

	/**
	 * Use a challenge sent to the bot: the chat becomes the candidate the
	 * member still has to confirm. One statement checks and uses the
	 * challenge, so it works once however many updates arrive together.
	 *
	 * @param string $challenge Challenge from the start link.
	 * @param string $bot_id    Bot in use.
	 * @param array  $chat      `id`, `name` and `username` of the private chat.
	 * @return bool Whether the challenge was valid.
	 */
	public static function consume_challenge( $challenge, $bot_id, array $chat ) {
		global $wpdb;
		$changed = $wpdb->query(
			$wpdb->prepare(
				"UPDATE %i SET candidate_key = %s, candidate_chat_id = %s, candidate_bot_id = %s, candidate_name = %s, candidate_username = %s,
					challenge_digest = '', challenge_expires_at = NULL, updated_at = %s
				WHERE challenge_digest = %s AND challenge_expires_at > %s AND challenge_bot_id = %s AND challenge_generation = link_generation AND link_generation <> ''",
				Storage::preferences_table(),
				bin2hex( random_bytes( 16 ) ),
				(string) $chat['id'],
				(string) $bot_id,
				(string) $chat['name'],
				(string) $chat['username'],
				self::mysql( time() ),
				hash( 'sha256', (string) $challenge ),
				self::mysql( time() ),
				(string) $bot_id
			)
		);
		return 1 === $changed;
	}

	/**
	 * Confirm the candidate chat the member was shown.
	 *
	 * @param array  $preferences Current preferences.
	 * @param string $key         Key of the candidate shown.
	 * @param string $bot_id      Bot in use.
	 * @return bool False when the candidate, the link or the bot changed.
	 */
	public static function confirm_candidate( array $preferences, $key, $bot_id ) {
		if ( '' === (string) $key || '' === $preferences['candidate_key'] || ! hash_equals( $preferences['candidate_key'], (string) $key ) || $preferences['candidate_bot_id'] !== (string) $bot_id ) {
			return false;
		}
		return self::update(
			array_merge(
				self::NO_PAIRING,
				array(
					'telegram_chat_id'      => $preferences['candidate_chat_id'],
					'telegram_bot_id'       => $preferences['candidate_bot_id'],
					'telegram_name'         => $preferences['candidate_name'],
					'telegram_username'     => $preferences['candidate_username'],
					'telegram_connected_at' => self::mysql( time() ),
				)
			),
			array(
				'member_id'       => $preferences['member_id'],
				'link_generation' => $preferences['link_generation'],
				'candidate_key'   => (string) $key,
			)
		) > 0;
	}

	/**
	 * Remove the Telegram connection, its unfinished pairing and the choice
	 * to use it.
	 *
	 * @param array $preferences Current preferences.
	 * @return bool False when the link was replaced meanwhile.
	 */
	public static function disconnect_telegram( array $preferences ) {
		return self::update_with_link( $preferences, array_merge( self::NO_BINDING, self::NO_PAIRING, array( 'telegram_enabled' => 0 ) ) );
	}

	/**
	 * Drop every chat and pairing made with another bot: a chat only
	 * belongs to the bot it was started with.
	 *
	 * @param string $bot_id Bot now in use.
	 * @return void
	 */
	public static function forget_other_bots( $bot_id ) {
		global $wpdb;
		if ( ! Storage::is_installed() ) {
			return;
		}
		$wpdb->query(
			$wpdb->prepare(
				"UPDATE %i SET telegram_chat_id = '', telegram_bot_id = '', telegram_name = '', telegram_username = '', telegram_connected_at = NULL
				WHERE telegram_bot_id NOT IN ('', %s)",
				Storage::preferences_table(),
				(string) $bot_id
			)
		);
		$wpdb->query(
			$wpdb->prepare(
				"UPDATE %i SET candidate_key = '', candidate_chat_id = '', candidate_bot_id = '', candidate_name = '', candidate_username = '',
					challenge_digest = '', challenge_generation = '', challenge_bot_id = '', challenge_expires_at = NULL
				WHERE candidate_bot_id NOT IN ('', %s) OR challenge_bot_id NOT IN ('', %s)",
				Storage::preferences_table(),
				(string) $bot_id,
				(string) $bot_id
			)
		);
	}

	/**
	 * Withdraw consent for one number and sender, and turn WhatsApp off for
	 * whoever gave it. Consent given after the withdrawal stays, so a
	 * repeated callback cannot undo a later choice.
	 *
	 * @param string $fingerprint Consent fingerprint.
	 * @param int    $asked_at    Unix time of the withdrawal.
	 * @return bool False when it could not be stored.
	 */
	public static function withdraw_whatsapp( $fingerprint, $asked_at ) {
		global $wpdb;
		return false !== $wpdb->query(
			$wpdb->prepare(
				"UPDATE %i SET whatsapp_enabled = 0, whatsapp_consent = '', whatsapp_consent_at = NULL, updated_at = %s
				WHERE whatsapp_consent = %s AND whatsapp_consent <> '' AND whatsapp_consent_at <= %s",
				Storage::preferences_table(),
				self::mysql( time() ),
				(string) $fingerprint,
				self::mysql( $asked_at )
			)
		);
	}

	/**
	 * Forget WhatsApp consent: of one member whose number changed, or of
	 * everyone when the sender changed. The channel stays chosen but waits
	 * for the member to agree again.
	 *
	 * @param int $member_id Team member ID, or 0 for everyone.
	 * @return void
	 */
	public static function clear_whatsapp_consent( $member_id = 0 ) {
		global $wpdb;
		if ( ! Storage::is_installed() ) {
			return;
		}
		if ( $member_id ) {
			$wpdb->query( $wpdb->prepare( "UPDATE %i SET whatsapp_consent = '', whatsapp_consent_at = NULL WHERE member_id = %d", Storage::preferences_table(), (int) $member_id ) );
			return;
		}
		$wpdb->query( $wpdb->prepare( "UPDATE %i SET whatsapp_consent = '', whatsapp_consent_at = NULL", Storage::preferences_table() ) );
	}

	/**
	 * Remove a deleted member's preferences and link. Runs inside the
	 * directory's own transaction.
	 *
	 * @param int $member_id Team member ID.
	 * @return bool False when it failed.
	 */
	public static function delete( $member_id ) {
		global $wpdb;
		return ! Storage::is_installed() || false !== $wpdb->delete( Storage::preferences_table(), array( 'member_id' => (int) $member_id ), array( '%d' ) );
	}

	/**
	 * Create a member's row with the defaults, if it is missing.
	 *
	 * @param int $member_id Team member ID.
	 * @return bool
	 */
	private static function ensure_row( $member_id ) {
		global $wpdb;
		$now = self::mysql( time() );
		return false !== $wpdb->query(
			$wpdb->prepare(
				'INSERT IGNORE INTO %i (member_id, send_hour, created_at, updated_at) VALUES (%d, %d, %s, %s)',
				Storage::preferences_table(),
				(int) $member_id,
				self::DEFAULT_HOUR,
				$now,
				$now
			)
		);
	}

	/**
	 * Update a member's row while the link it was opened with is current.
	 *
	 * @param array $preferences Preferences the request was checked against.
	 * @param array $fields      Columns.
	 * @return bool
	 */
	private static function update_with_link( array $preferences, array $fields ) {
		$changed = self::update(
			$fields,
			array(
				'member_id'       => $preferences['member_id'],
				'link_generation' => $preferences['link_generation'],
			)
		);
		if ( false === $changed ) {
			return false;
		}
		// MySQL reports 0 rows when a repeated save changes nothing.
		return $changed > 0 || self::get( $preferences['member_id'] )['link_generation'] === $preferences['link_generation'];
	}

	/**
	 * Update rows.
	 *
	 * @param array $fields Columns.
	 * @param array $where  Conditions.
	 * @return int|false Changed rows.
	 */
	private static function update( array $fields, array $where ) {
		global $wpdb;
		return $wpdb->update( Storage::preferences_table(), array_merge( $fields, array( 'updated_at' => self::mysql( time() ) ) ), $where );
	}

	/**
	 * A stored row with its types and defaults.
	 *
	 * @param array $row Raw row, possibly with only `member_id`.
	 * @return array
	 */
	private static function normalize( array $row ) {
		$text = array( 'link_generation', 'link_issued_at', 'link_expires_at', 'whatsapp_consent', 'whatsapp_consent_at', 'telegram_chat_id', 'telegram_bot_id', 'telegram_name', 'telegram_username', 'candidate_key', 'candidate_chat_id', 'candidate_bot_id', 'candidate_name', 'candidate_username', 'challenge_digest', 'challenge_expires_at' );
		$out  = array(
			'member_id'        => (int) $row['member_id'],
			'email_enabled'    => ! empty( $row['email_enabled'] ),
			'whatsapp_enabled' => ! empty( $row['whatsapp_enabled'] ),
			'telegram_enabled' => ! empty( $row['telegram_enabled'] ),
			'send_hour'        => isset( $row['send_hour'] ) && (int) $row['send_hour'] <= 23 ? (int) $row['send_hour'] : self::DEFAULT_HOUR,
		);
		foreach ( $text as $column ) {
			$out[ $column ] = (string) ( $row[ $column ] ?? '' );
		}
		return $out;
	}

	/**
	 * A Unix time as a UTC MySQL datetime.
	 *
	 * @param int $timestamp Unix time.
	 * @return string
	 */
	private static function mysql( $timestamp ) {
		return gmdate( 'Y-m-d H:i:s', (int) $timestamp );
	}
}
