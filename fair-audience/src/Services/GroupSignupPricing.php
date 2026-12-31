<?php
/**
 * Group Signup Pricing Service
 *
 * @package FairAudience
 */

namespace FairAudience\Services;

use FairAudience\Database\ParticipantRepository;
use WP_Error;

defined( 'WPINC' ) || die;

/**
 * Pure presenter logic for group-restricted tiers and group discounts in the
 * unified Event Signup form, kept independent of the WordPress bootstrap
 * where possible so it stays unit-testable. Restrictions are stored by
 * stable Fair Events; memberships and discount rules come from
 * `fair-audience-experimental`. Those lookups stay behind `class_exists()`
 * guards at each call site: without it prices are undiscounted, and a
 * restricted tier is refused because membership can't be verified (#1298).
 */
class GroupSignupPricing {

	/**
	 * Resolve the viewer's fair-audience Participant from the logged-in
	 * WordPress user or, as a fallback, the session cookie — the same identity lookup
	 * SignupHookBridge::enrich_render_context() already performs for pre-fill.
	 *
	 * @param string $participant_token Optional request token.
	 * @param array  $request_context   What the request says about itself, see resolve_viewer_identity().
	 * @return \FairAudience\Models\Participant|null Participant, or null when anonymous/unknown.
	 */
	public static function resolve_viewer_participant( $participant_token = '', array $request_context = array() ) {
		$identity = self::resolve_viewer_identity( $participant_token, $request_context );
		return $identity['participant'];
	}

	/**
	 * Resolve the viewer participant together with the identity source.
	 *
	 * A signed-in WordPress account is authoritative even when the browser also
	 * carries a synchronized audience-session cookie.
	 *
	 * A request that registers another person (#1528) has no viewer identity:
	 * whoever the browser is remembered as is not the buyer, so nothing of
	 * theirs — prefill, restricted tiers, discounts — applies to it, and no
	 * session is read or written.
	 *
	 * @param string $participant_token Optional request token, authoritative when valid.
	 * @param array  $request_context   What the request says about itself: 'register_another_person' (bool).
	 * @return array{participant: \FairAudience\Models\Participant|null, source: string|null}
	 */
	public static function resolve_viewer_identity( $participant_token = '', array $request_context = array() ) {
		if ( ! empty( $request_context['register_another_person'] ) ) {
			return array(
				'participant' => null,
				'source'      => null,
			);
		}

		$participant_repository = new ParticipantRepository();

		if ( '' !== $participant_token ) {
			$token_data  = ParticipantToken::verify( $participant_token );
			$participant = $token_data
				? $participant_repository->get_by_id( (int) $token_data['participant_id'] )
				: null;
			if ( $participant && empty( $participant->anonymized_at ) ) {
				AudienceSession::set( (int) $participant->id );
				return array(
					'participant' => $participant,
					'source'      => 'participant_token',
				);
			}

			return array(
				'participant' => null,
				'source'      => null,
			);
		}

		if ( get_current_user_id() ) {
			$participant = $participant_repository->get_by_user_id( get_current_user_id() );
			if ( $participant ) {
				return array(
					'participant' => $participant,
					'source'      => 'wordpress_user',
				);
			}
		}

		$participant_id = AudienceSession::get_participant_id();
		if ( $participant_id ) {
			$participant = $participant_repository->get_by_id( $participant_id );
			// A browser that still remembers an anonymized person is a new
			// visitor: nothing may be linked to that profile again (#2943).
			if ( ! $participant || empty( $participant->anonymized_at ) ) {
				return array(
					'participant' => $participant,
					'source'      => 'audience_session',
				);
			}
		}

		return array(
			'participant' => null,
			'source'      => null,
		);
	}

	/**
	 * Filter a list of ticket types down to the ones the viewer may see:
	 * unrestricted types, plus restricted types the viewer belongs to a
	 * permitted group for.
	 *
	 * @param object[] $types             Ticket type objects (each with an `id` property).
	 * @param array    $restrictions_map  Associative array: ticket_type_id => int[] allowed group IDs
	 *                                    (as returned by TicketTypeGroupRestriction::get_all_by_event_date_id()).
	 * @param int[]    $member_group_ids  Group IDs the viewer belongs to (empty when anonymous/no groups).
	 * @return object[] Filtered ticket types, reindexed.
	 */
	public static function allowed_ticket_types( array $types, array $restrictions_map, array $member_group_ids ) {
		return array_values(
			array_filter(
				$types,
				function ( $type ) use ( $restrictions_map, $member_group_ids ) {
					$allowed_group_ids = $restrictions_map[ (int) $type->id ] ?? array();
					if ( empty( $allowed_group_ids ) ) {
						return true;
					}
					return ! empty( array_intersect( $allowed_group_ids, $member_group_ids ) );
				}
			)
		);
	}

	/**
	 * Check whether a ticket type is group-restricted and, if so, whether the
	 * given participant belongs to a permitted group. Mirrors
	 * EventSignupController::validate_ticket_type_group_restriction().
	 *
	 * @param int      $ticket_type_id Ticket type ID.
	 * @param int|null $participant_id fair-audience participant ID, or null for anonymous.
	 * @return WP_Error|null 403 `ticket_type_restricted` when disallowed — including
	 *                       a restricted type while group membership can't be looked
	 *                       up (#1298) — null when allowed.
	 */
	public static function restriction_error( $ticket_type_id, $participant_id ) {
		if ( ! $ticket_type_id || ! class_exists( \FairEvents\Models\TicketTypeGroupRestriction::class ) ) {
			return null;
		}

		$allowed_group_ids = \FairEvents\Models\TicketTypeGroupRestriction::get_group_ids_by_ticket_type_id( $ticket_type_id );
		if ( empty( $allowed_group_ids ) ) {
			return null;
		}

		// Without Fair Audience Experimental nobody can be shown to be a
		// member, so the restriction fails closed rather than lapsing.
		$member_group_ids = array();
		if ( $participant_id && class_exists( \FairAudienceExperimental\Database\GroupParticipantRepository::class ) ) {
			$group_participant_repo = new \FairAudienceExperimental\Database\GroupParticipantRepository();
			$memberships            = $group_participant_repo->get_by_participant( $participant_id );
			$member_group_ids       = array_map(
				function ( $membership ) {
					return (int) $membership->group_id;
				},
				$memberships
			);
		}

		if ( empty( array_intersect( $allowed_group_ids, $member_group_ids ) ) ) {
			return new WP_Error(
				'ticket_type_restricted',
				__( 'This ticket type is not available for your account.', 'fair-audience' ),
				array( 'status' => 403 )
			);
		}

		return null;
	}

	/**
	 * Build the group discount note label, reusing the legacy render's
	 * strings verbatim so translation catalogs need no new entries.
	 *
	 * @param object $rule       Discount rule with `discount_type` ('percentage'|'amount')
	 *                           and `discount_value` properties (e.g. a GroupPricingRule).
	 * @param string $group_name Resolved group name (looked up by the caller, keeping this pure).
	 * @return string Formatted discount note.
	 */
	public static function discount_note_label( $rule, $group_name ) {
		if ( 'percentage' === $rule->discount_type ) {
			// A fractional percentage (e.g. 12.5%) must render with its
			// decimals instead of being rounded away (issue #1297) — but no
			// more than it needs (12.5, not 12.50). discount_value is
			// DECIMAL(10,2), so rounding to whole hundredths and checking
			// divisibility avoids float-precision surprises.
			$value      = (float) $rule->discount_value;
			$hundredths = (int) round( $value * 100 );
			if ( 0 === $hundredths % 100 ) {
				$decimals = 0;
			} else {
				$decimals = 0 === $hundredths % 10 ? 1 : 2;
			}
			return sprintf(
				/* translators: 1: discount percentage, 2: group name */
				__( '%1$s%% discount applied (%2$s)', 'fair-audience' ),
				number_format_i18n( $value, $decimals ),
				$group_name
			);
		}

		return sprintf(
			/* translators: 1: discount amount, 2: group name */
			__( '%1$s discount applied (%2$s)', 'fair-audience' ),
			\FairEventsShared\Money::format_inline( (float) $rule->discount_value ),
			$group_name
		);
	}
}
