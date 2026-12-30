<?php
/**
 * Mailing Request Upgrade
 *
 * @package FairAudience
 */

namespace FairAudience\Database;

use FairAudience\Models\MailingRequest;
use FairAudience\Services\AudienceMigration;
use FairAudience\Services\MailingRequests;

defined( 'WPINC' ) || die;

/**
 * Moves unconfirmed mailing requests from the profile into their own table
 * (#2950).
 *
 * Earlier versions marked a profile `pending` while a request waited, which
 * also paused weekly emails the participant already received. The request
 * becomes a row of its own, and the profile keeps only permission: nobody
 * gains any, and confirmed subscribers are not read at all.
 *
 * Only an imported profile stays `pending`: its address has not been
 * confirmed on this site.
 *
 * phpcs:disable WordPress.DB.DirectDatabaseQuery
 */
class MailingRequestUpgrade {

	/**
	 * Option set once every profile is converted.
	 */
	const OPTION = 'fair_audience_mailing_requests_ready';

	/**
	 * Profiles read at a time.
	 */
	const BATCH = 500;

	/**
	 * Create the storage and convert every pending profile, once.
	 *
	 * Safe to repeat after an interruption: a converted profile either is no
	 * longer pending or already has its request.
	 *
	 * @return bool Whether everything is converted.
	 */
	public static function run(): bool {
		global $wpdb;

		if ( '1' === get_option( self::OPTION ) ) {
			return true;
		}

		$lock = 'fair_audience_mailing_upgrade_' . substr( hash( 'sha256', $wpdb->prefix ), 0, 32 );
		if ( '1' !== (string) $wpdb->get_var( $wpdb->prepare( 'SELECT GET_LOCK(%s, %d)', $lock, 15 ) ) ) {
			return false;
		}

		try {
			// Another request may have finished while this one waited.
			$done = $wpdb->get_var( $wpdb->prepare( 'SELECT option_value FROM %i WHERE option_name = %s', $wpdb->options, self::OPTION ) );
			if ( '1' === $done ) {
				return true;
			}

			if ( ! self::create_storage() || ! self::convert() ) {
				return false;
			}

			update_option( self::OPTION, '1' );
			return true;
		} finally {
			$wpdb->query( $wpdb->prepare( 'SELECT RELEASE_LOCK(%s)', $lock ) );
		}
	}

	/**
	 * Create the request table and the token column that refers to it.
	 *
	 * @return bool Whether both exist.
	 */
	private static function create_storage(): bool {
		global $wpdb;

		require_once ABSPATH . 'wp-admin/includes/upgrade.php';
		dbDelta( Schema::get_mailing_requests_table_sql() );
		dbDelta( Schema::get_email_confirmation_tokens_table_sql() );

		$table = MailingRequestRepository::table();

		return $table === $wpdb->get_var( $wpdb->prepare( 'SHOW TABLES LIKE %s', $wpdb->esc_like( $table ) ) )
			&& (bool) $wpdb->get_var( $wpdb->prepare( 'SHOW COLUMNS FROM %i LIKE %s', $wpdb->prefix . 'fair_audience_email_confirmation_tokens', 'request_revision' ) );
	}

	/**
	 * Convert every pending profile.
	 *
	 * An import converted by an interrupted run is known by its protected
	 * request, whatever was logged since.
	 *
	 * @return bool Success.
	 */
	private static function convert(): bool {
		global $wpdb;

		$last_id = 0;
		do {
			$rows = $wpdb->get_results(
				$wpdb->prepare(
					'SELECT p.id, p.email_profile, p.updated_at,
						t.id AS token_id, t.expires_at AS token_expires_at, t.pending_preferences,
						IF(
							EXISTS ( SELECT 1 FROM %i r WHERE r.participant_id = p.id AND r.import_protected = 1 ),
							%s,
							( SELECT l.source FROM %i l WHERE l.participant_id = p.id ORDER BY l.id DESC LIMIT 1 )
						) AS consent_source
					FROM %i p
					LEFT JOIN %i t ON t.participant_id = p.id
					WHERE p.status = %s AND p.id > %d
					ORDER BY p.id ASC LIMIT %d',
					MailingRequestRepository::table(),
					AudienceMigration::CONSENT_SOURCE,
					$wpdb->prefix . 'fair_audience_email_consent_log',
					$wpdb->prefix . 'fair_audience_participants',
					$wpdb->prefix . 'fair_audience_email_confirmation_tokens',
					'pending',
					$last_id,
					self::BATCH
				),
				ARRAY_A
			);
			if ( ! is_array( $rows ) || $wpdb->last_error ) {
				return false;
			}

			foreach ( $rows as $row ) {
				if ( ! self::convert_profile( $row ) ) {
					return false;
				}
				$last_id = (int) $row['id'];
			}
			$read = count( $rows );
		} while ( self::BATCH === $read );

		return true;
	}

	/**
	 * Convert one profile: the request first, so an interruption never loses it.
	 *
	 * @param array $row Pending profile with its token and latest consent source.
	 * @return bool Success.
	 */
	private static function convert_profile( array $row ): bool {
		global $wpdb;

		$id   = (int) $row['id'];
		$plan = self::plan( $row, time() );

		if ( $plan['request'] ) {
			$requests = new MailingRequestRepository();
			if ( ! $requests->add( new MailingRequest( $plan['request'] + array( 'revision' => MailingRequests::new_revision() ) ) ) ) {
				return false;
			}

			$request = $plan['keeps_link'] ? $requests->get( $id ) : null;
			if ( $request && false === $wpdb->update(
				$wpdb->prefix . 'fair_audience_email_confirmation_tokens',
				array( 'request_revision' => $request->revision ),
				array( 'id' => (int) $row['token_id'] ),
				array( '%s' ),
				array( '%d' )
			) ) {
				return false;
			}
		}

		// Conditional, so a profile changed meanwhile is left alone.
		return false !== $wpdb->query(
			$wpdb->prepare(
				'UPDATE %i SET email_profile = %s, status = %s WHERE id = %d AND status = %s AND email_profile = %s',
				$wpdb->prefix . 'fair_audience_participants',
				$plan['email_profile'],
				$plan['status'],
				$id,
				'pending',
				$row['email_profile']
			)
		);
	}

	/**
	 * What a pending profile becomes.
	 *
	 * - An unconfirmed marketing preference becomes `minimal` and a request.
	 *   Its week still counts from the last change; a link that is valid for
	 *   longer keeps the request as long. An imported one never expires.
	 * - A `minimal` or `declined` profile keeps that. A form request marked it
	 *   pending without a time limit, so its request gets a week from now. The
	 *   same goes for a profile whose link is gone and no longer says why it
	 *   waits: an organizer can send a new link.
	 * - A link for weekly choices only is not a mailing request, and neither
	 *   is an imported profile without a marketing preference.
	 *
	 * @param array $row Pending profile with its token and latest consent source.
	 * @param int   $now Current Unix time.
	 * @return array{email_profile: string, status: string, request: array|null, keeps_link: bool}
	 */
	public static function plan( array $row, int $now ): array {
		$imported     = AudienceMigration::CONSENT_SOURCE === ( $row['consent_source'] ?? null );
		$marketing    = 'marketing' === $row['email_profile'];
		$has_token    = ! empty( $row['token_id'] );
		$token_expiry = $has_token ? strtotime( $row['token_expires_at'] . ' UTC' ) : 0;
		$preferences  = $has_token ? json_decode( (string) $row['pending_preferences'], true ) : null;
		$weekly_only  = MailingRequests::is_weekly_only( $preferences );
		$keeps_link   = $has_token && ! $weekly_only && $token_expiry > $now;

		$is_request = $marketing || $keeps_link || ( ! $weekly_only && ! $imported );
		$protected  = $marketing && $imported;

		if ( $marketing ) {
			$expires = max( strtotime( $row['updated_at'] . ' UTC' ) + MailingRequests::LIFETIME, $keeps_link ? $token_expiry : 0 );
		} else {
			$expires = $now + MailingRequests::LIFETIME;
		}

		return array(
			'email_profile' => $marketing ? 'minimal' : $row['email_profile'],
			'status'        => $imported ? 'pending' : 'confirmed',
			'keeps_link'    => $keeps_link,
			'request'       => $is_request ? array(
				'participant_id'   => (int) $row['id'],
				'source'           => $protected ? MailingRequests::SOURCE_IMPORT : MailingRequests::SOURCE_UPGRADE,
				'preferences'      => $keeps_link ? MailingRequests::weekly_choices( $preferences ) : array(),
				'import_protected' => $protected,
				'requested_at'     => $row['updated_at'],
				'expires_at'       => $protected ? null : gmdate( 'Y-m-d H:i:s', $expires ),
			) : null,
		);
	}
}
