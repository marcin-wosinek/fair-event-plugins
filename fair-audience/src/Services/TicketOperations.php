<?php
/**
 * Ticket Operations
 *
 * @package FairAudience
 */

namespace FairAudience\Services;

use FairAudience\Database\EventParticipantRepository;
use WP_Error;

defined( 'WPINC' ) || die;

/**
 * An administrator's operations on one individual ticket: creating it for a
 * participant they sign up, changing its activities, moving it to another
 * date of its series, giving it to another holder, cancelling it, and
 * deleting it once cancelled.
 *
 * Each changes only the selected ticket. Its signup, purchaser, transaction
 * and amounts, and the purchase's other tickets, stay as they are: none of
 * these operations refunds anything or removes a participant. Afterwards the
 * participants' relationships are brought in line with the tickets left on
 * each date, keeping every participant listed.
 *
 * All of them belong to Fair Events (TicketCreation, #2955;
 * TicketActivityChange, #2957; TicketMove, #2952; TicketAssignment, #2956;
 * TicketRevocation, #2953; TicketDeletion, #2954), which decides and writes
 * them; this class only adds the relationships to their transactions. So a
 * refused or failed operation changes nothing.
 */
class TicketOperations {

	/**
	 * Database version of fair-events that lists cancelled tickets and can
	 * mark them as deleted.
	 */
	const REQUIRED_EVENTS_DB_VERSION = '3.42.0';

	/**
	 * Version of Fair Events' move contract this plugin was written for.
	 */
	const MOVE_CONTRACT_VERSION = 1;

	/**
	 * Version of Fair Events' creation contract this plugin was written for.
	 */
	const CREATION_CONTRACT_VERSION = 1;

	/**
	 * Version of Fair Events' revocation contract this plugin was written for.
	 */
	const REVOCATION_CONTRACT_VERSION = 1;

	/**
	 * Version of Fair Events' deletion contract this plugin was written for.
	 */
	const DELETION_CONTRACT_VERSION = 1;

	/**
	 * Version of Fair Events' assignment contract this plugin was written for.
	 */
	const ASSIGNMENT_CONTRACT_VERSION = 1;

	/**
	 * Version of Fair Events' activity change contract this plugin was
	 * written for.
	 */
	const ACTIVITY_CHANGE_CONTRACT_VERSION = 1;

	/**
	 * Event-participant repository.
	 *
	 * @var EventParticipantRepository
	 */
	private $event_participant_repo;

	/**
	 * Constructor.
	 *
	 * @param EventParticipantRepository|null $event_participant_repo Repository; a new one when omitted.
	 */
	public function __construct( $event_participant_repo = null ) {
		$this->event_participant_repo = $event_participant_repo ? $event_participant_repo : new EventParticipantRepository();
	}

	/**
	 * Whether fair-events supports cancelled and deleted tickets.
	 *
	 * @return bool
	 */
	public static function available() {
		return TicketActivities::available()
			&& method_exists( \FairEvents\Models\EventTicket::class, 'mark_deleted' )
			&& version_compare( \FairEvents\Database\Schema::get_db_version(), self::REQUIRED_EVENTS_DB_VERSION, '>=' );
	}

	/**
	 * Why tickets cannot be moved with the installed Fair Events, if they
	 * cannot: it is missing, or lacks this version of the move contract.
	 *
	 * @return WP_Error|null
	 */
	public static function move_unavailable() {
		return self::offers( 'TicketMove', self::MOVE_CONTRACT_VERSION )
			? null
			: self::events_unavailable( __( 'To move tickets, install or update Fair Events. Nothing was changed.', 'fair-audience' ) );
	}

	/**
	 * Why tickets cannot be given to another holder with the installed Fair
	 * Events, if they cannot: it is missing, waits for its database upgrade,
	 * or lacks this version of the assignment contract.
	 *
	 * @return WP_Error|null
	 */
	public static function assignment_unavailable() {
		return self::offers( 'TicketAssignment', self::ASSIGNMENT_CONTRACT_VERSION )
			? null
			: self::events_unavailable( __( 'To change ticket holders, install or update Fair Events. If you just updated it, reload the page. Nothing was changed.', 'fair-audience' ) );
	}

	/**
	 * Why participants cannot be signed up with the installed Fair Events, if
	 * they cannot: it is missing, or lacks this version of the creation
	 * contract.
	 *
	 * @return WP_Error|null
	 */
	public static function creation_unavailable() {
		return self::offers( 'TicketCreation', self::CREATION_CONTRACT_VERSION )
			? null
			: self::events_unavailable( __( 'To sign participants up, install or update Fair Events. Nothing was changed.', 'fair-audience' ) );
	}

	/**
	 * Whether Fair Events has a service that supports a contract version.
	 *
	 * @param string $service          Class name within Fair Events' services.
	 * @param int    $contract_version Contract version.
	 * @return bool
	 */
	private static function offers( $service, $contract_version ) {
		$service = 'FairEvents\\Services\\' . $service;

		return class_exists( $service ) && method_exists( $service, 'supports' ) && $service::supports( $contract_version );
	}

	/**
	 * The refusal of an operation Fair Events is needed for.
	 *
	 * @param string $message What to do about it.
	 * @return WP_Error
	 */
	private static function events_unavailable( $message ) {
		return new WP_Error( 'fair_events_unavailable', $message, array( 'status' => 503 ) );
	}

	/**
	 * Create the ticket that admits a participant, together with their
	 * relationship. Fair Events decides whether there is room and saves the
	 * registration and ticket; when the relationship cannot be saved, it
	 * undoes everything.
	 *
	 * @param array    $request           See \FairEvents\Services\TicketCreation::create().
	 * @param callable $save_relationship Writes the relationship and its activities in the same transaction; returns its ID, false or a WP_Error.
	 * @return array|WP_Error See \FairEvents\Services\TicketCreation::create().
	 */
	public function create( array $request, callable $save_relationship ) {
		global $wpdb;

		return self::creation_unavailable() ?? \FairEvents\Services\TicketCreation::create(
			$request,
			$save_relationship,
			array(
				$wpdb->prefix . 'fair_audience_event_participants',
				$wpdb->prefix . 'fair_audience_event_participant_options',
			)
		);
	}

	/**
	 * The result of a creation an earlier request with the same ID saved.
	 *
	 * @param array $request See create().
	 * @return array|WP_Error|null Null when there is none.
	 */
	public function replay_creation( array $request ) {
		return self::creation_unavailable() ?? \FairEvents\Services\TicketCreation::replay( $request );
	}

	/**
	 * Why tickets cannot be cancelled with the installed Fair Events, if they
	 * cannot: it is missing, or lacks this version of the revocation contract.
	 *
	 * @return WP_Error|null
	 */
	public static function cancel_unavailable() {
		return self::offers( 'TicketRevocation', self::REVOCATION_CONTRACT_VERSION )
			? null
			: self::events_unavailable( __( 'To cancel tickets, install or update Fair Events. Nothing was changed.', 'fair-audience' ) );
	}

	/**
	 * Why tickets cannot be deleted with the installed Fair Events, if they
	 * cannot: it is missing, or lacks this version of the deletion contract.
	 *
	 * @return WP_Error|null
	 */
	public static function deletion_unavailable() {
		return self::offers( 'TicketDeletion', self::DELETION_CONTRACT_VERSION )
			? null
			: self::events_unavailable( __( 'To delete tickets, install or update Fair Events. Nothing was changed.', 'fair-audience' ) );
	}

	/**
	 * Why activities cannot be changed with the installed Fair Events, if
	 * they cannot: it is missing, or lacks this version of the contract.
	 *
	 * @return WP_Error|null
	 */
	public static function activity_change_unavailable() {
		return self::offers( 'TicketActivityChange', self::ACTIVITY_CHANGE_CONTRACT_VERSION )
			? null
			: self::events_unavailable( __( 'To change a ticket’s activities, activate or update Fair Events. Nothing was changed.', 'fair-audience' ) );
	}

	/**
	 * Give one ticket a selection of activities, with the type and check-in
	 * submitted along. Fair Events decides whether it may take them and saves
	 * everything; when the holder's relationship is inconsistent or cannot be
	 * updated, it undoes the whole edit.
	 *
	 * @param array $request See \FairEvents\Services\TicketActivityChange::change().
	 * @return array|WP_Error See \FairEvents\Services\TicketActivityChange::change().
	 */
	public function change_activities( array $request ) {
		global $wpdb;

		return self::activity_change_unavailable() ?? \FairEvents\Services\TicketActivityChange::change(
			$request,
			array( $this, 'follow_activity_change' ),
			array(
				$wpdb->prefix . 'fair_audience_event_participants',
				$wpdb->prefix . 'fair_audience_event_participant_options',
			)
		);
	}

	/**
	 * Check that a ticket whose activities were just changed still belongs to
	 * someone listed on its date, who stays listed whatever they have left.
	 * Repairing a missing relationship is not this edit's job, so it refuses.
	 *
	 * A ticket made from the relationship itself took over the activities
	 * recorded there. From now on they are the ticket's: otherwise a removed
	 * one would stay listed, and return with the next sync. Runs inside the
	 * edit's transaction, so it only writes rows that can be rolled back.
	 *
	 * @param object $ticket       Ticket row as it is now.
	 * @param int[]  $previous_ids Activities it had before.
	 * @param int[]  $option_ids   Activities it has now.
	 * @return bool|WP_Error False or an error undoes the edit.
	 */
	public function follow_activity_change( $ticket, array $previous_ids, array $option_ids ) {
		global $wpdb;

		$holder_id = (int) $ticket->holder_participant_id;
		if ( ! $holder_id ) {
			return true;
		}

		$relationship = $this->event_participant_repo->get_for_update( (int) $ticket->event_date_id, $holder_id );
		if ( null === $relationship ) {
			return new WP_Error(
				'ticket_holder_not_listed',
				__( 'This ticket’s holder is not in the audience of its event date. Nothing was changed. Add them to the audience before changing the ticket’s activities.', 'fair-audience' ),
				array( 'status' => 409 )
			);
		}
		if ( ! $relationship ) {
			return false;
		}

		$signup = \FairEvents\Models\EventSignup::get_by_id( (int) $ticket->signup_id );
		if ( ! $signup || $wpdb->last_error ) {
			return false;
		}

		return (int) ( $signup->legacy_event_participant_id ?? 0 ) !== (int) $relationship->id
			|| $this->event_participant_repo->carry_options_to_ticket( (int) $relationship->id, (int) $ticket->id, array_merge( $previous_ids, $option_ids ) );
	}

	/**
	 * Move one ticket to another date of its recurring event, together with
	 * the participants' relationships on both dates. Fair Events decides
	 * whether it may move and saves it; when a relationship cannot be
	 * updated, it undoes the whole move.
	 *
	 * @param array $request Keys: ticket_id, from_event_date_id, to_event_date_id, reason (or null), request_id (or ''), user_id.
	 * @return array|WP_Error See \FairEvents\Services\TicketMove::move().
	 */
	public function move( array $request ) {
		global $wpdb;

		return self::move_unavailable() ?? \FairEvents\Services\TicketMove::move(
			$request,
			array( $this, 'follow_move' ),
			array( $wpdb->prefix . 'fair_audience_event_participants' )
		);
	}

	/**
	 * Bring relationships in line with a ticket that was just moved: its
	 * holder is admitted on the new date, and its purchaser's relationship
	 * on the old date follows the tickets left there. Runs inside the move's
	 * transaction, so it only writes rows that can be rolled back.
	 *
	 * @param object $ticket               Ticket row, on its new date.
	 * @param int    $source_event_date_id Event date it was on.
	 * @return bool False undoes the move.
	 */
	public function follow_move( $ticket, $source_event_date_id ) {
		global $wpdb;

		$purchaser_id = self::purchaser_id( $ticket );
		if ( ! $purchaser_id && $wpdb->last_error ) {
			return false;
		}

		$holder_id = (int) $ticket->holder_participant_id;
		if ( $holder_id
			&& ! $this->event_participant_repo->ensure_ticket_admission(
				(int) $ticket->event_date_id,
				$holder_id,
				$holder_id === $purchaser_id && 'confirmed' === (string) $ticket->status
			)
		) {
			return false;
		}

		return ! $purchaser_id || $this->event_participant_repo->reconcile_ticket_admission( (int) $source_event_date_id, $purchaser_id );
	}

	/**
	 * Give one ticket to another holder, together with the relationships of
	 * both. Fair Events decides whether it may change holder and saves it;
	 * when the new holder can't be saved, or a relationship can't be updated,
	 * it undoes the whole change.
	 *
	 * @param array    $request        See \FairEvents\Services\TicketAssignment::assign().
	 * @param callable $resolve_holder Returns the new holder's participant ID, or a WP_Error; may create the profile.
	 * @return array|WP_Error See \FairEvents\Services\TicketAssignment::assign().
	 */
	public function assign( array $request, callable $resolve_holder ) {
		global $wpdb;

		return self::assignment_unavailable() ?? \FairEvents\Services\TicketAssignment::assign(
			$request,
			$resolve_holder,
			array( $this, 'follow_assignment' ),
			array(
				$wpdb->prefix . 'fair_audience_participants',
				$wpdb->prefix . 'fair_audience_event_participants',
			)
		);
	}

	/**
	 * Bring relationships in line with a ticket that was just given to
	 * someone else: its new holder is listed on its date, or signed up again
	 * when they bought it, and the former holder's relationships follow the
	 * tickets they still hold. Runs inside the assignment's transaction, so
	 * it only writes rows that can be rolled back.
	 *
	 * @param object $ticket           Ticket row, with its new holder.
	 * @param int    $former_holder_id Who held it, 0 for none.
	 * @param int[]  $event_date_ids   Dates the ticket admits to: more than its own for a whole-series pass.
	 * @return bool False undoes the assignment.
	 */
	public function follow_assignment( $ticket, $former_holder_id, array $event_date_ids ) {
		global $wpdb;

		$purchaser_id = self::purchaser_id( $ticket );
		if ( ! $purchaser_id && $wpdb->last_error ) {
			return false;
		}

		$holder_id = (int) $ticket->holder_participant_id;
		if ( ! $this->event_participant_repo->ensure_ticket_admission(
			(int) $ticket->event_date_id,
			$holder_id,
			$holder_id === $purchaser_id && 'confirmed' === (string) $ticket->status
		) ) {
			return false;
		}

		foreach ( $former_holder_id ? $event_date_ids : array() as $event_date_id ) {
			if ( ! $this->event_participant_repo->reconcile_former_holder( (int) $event_date_id, (int) $former_holder_id ) ) {
				return false;
			}
		}

		return true;
	}

	/**
	 * Cancel one ticket, together with the participants' relationships. Fair
	 * Events decides whether it may be cancelled, ends its admission and
	 * releases its places; when a relationship cannot be updated, it undoes
	 * the whole cancellation. Nothing is refunded.
	 *
	 * @param int $ticket_id     Ticket ID.
	 * @param int $event_date_id Event date the ticket must be on.
	 * @return array|WP_Error See \FairEvents\Services\TicketRevocation::revoke_ticket_on_date().
	 */
	public function cancel( $ticket_id, $event_date_id ) {
		global $wpdb;

		return self::cancel_unavailable() ?? \FairEvents\Services\TicketRevocation::revoke_ticket_on_date(
			(int) $ticket_id,
			(int) $event_date_id,
			array( $this, 'follow_cancellation' ),
			array( $wpdb->prefix . 'fair_audience_event_participants' )
		);
	}

	/**
	 * Bring relationships in line with a ticket that no longer admits anyone,
	 * from the tickets left on its date. Repeating it changes nothing. It may
	 * run inside the cancellation's transaction, so it only writes rows that
	 * can be rolled back.
	 *
	 * A holder who got the ticket from someone else is normally only listed,
	 * and stays so. One who also bought tickets for this date may be signed up
	 * just because of this ticket, once their own were cancelled. One who
	 * bought none was signed up independently, which is left alone.
	 *
	 * @param object $ticket Ticket row as it is now.
	 * @return bool False when a relationship could not be read or updated.
	 */
	public function follow_cancellation( $ticket ) {
		global $wpdb;

		$event_date_id = (int) $ticket->event_date_id;
		$purchaser_id  = self::purchaser_id( $ticket );
		if ( ! $purchaser_id && $wpdb->last_error ) {
			return false;
		}
		if ( $purchaser_id && ! $this->event_participant_repo->reconcile_ticket_admission( $event_date_id, $purchaser_id ) ) {
			return false;
		}

		$holder_id = (int) $ticket->holder_participant_id;
		if ( ! $holder_id || $holder_id === $purchaser_id
			|| ! method_exists( \FairEvents\Models\EventTicket::class, 'has_purchase_by_participant' )
		) {
			return true;
		}

		$bought = \FairEvents\Models\EventTicket::has_purchase_by_participant( $event_date_id, $holder_id );

		return null !== $bought && ( ! $bought || $this->event_participant_repo->reconcile_ticket_admission( $event_date_id, $holder_id ) );
	}

	/**
	 * Delete one cancelled ticket, together with the relationships that
	 * rested on it: it is hidden for good from the audience, its searches and
	 * exports, while its record stays with the purchase. Fair Events decides
	 * whether it may be deleted and saves it; when a relationship cannot be
	 * updated, it undoes the whole deletion. Deleting a ticket again succeeds
	 * without changing anything.
	 *
	 * @param int $event_date_id Event date the ticket is on.
	 * @param int $ticket_id     Ticket ID.
	 * @return array|WP_Error See \FairEvents\Services\TicketDeletion::delete().
	 */
	public function delete( $event_date_id, $ticket_id ) {
		global $wpdb;

		return self::deletion_unavailable() ?? \FairEvents\Services\TicketDeletion::delete(
			(int) $event_date_id,
			(int) $ticket_id,
			array( $this, 'follow_deletion' ),
			array( $wpdb->prefix . 'fair_audience_event_participants' )
		);
	}

	/**
	 * Bring relationships in line with a ticket that was just deleted: its
	 * purchaser's, and its holder's when someone else held it, follow the
	 * tickets left on the date. Runs inside the deletion's transaction, so it
	 * only writes rows that can be rolled back.
	 *
	 * @param object $ticket Ticket row, as it was before.
	 * @return bool False undoes the deletion.
	 */
	public function follow_deletion( $ticket ) {
		global $wpdb;

		// Deleting its registration already settled the participation.
		if ( ! empty( $ticket->attendance_removed_at ) ) {
			return true;
		}

		$purchaser_id = self::purchaser_id( $ticket );
		if ( ! $purchaser_id && $wpdb->last_error ) {
			return false;
		}

		$participant_ids = array_unique( array_filter( array( $purchaser_id, (int) $ticket->holder_participant_id ) ) );
		foreach ( $participant_ids as $participant_id ) {
			if ( ! $this->event_participant_repo->reconcile_after_ticket_deletion( (int) $ticket->event_date_id, $participant_id ) ) {
				return false;
			}
		}

		return true;
	}

	/**
	 * After a purchase is paid, bring relationships in line with tickets an
	 * administrator moved, gave away or cancelled while it was awaiting payment: the
	 * holder of a ticket now on another date is admitted there, and a
	 * purchaser left without an active ticket on the purchase's date, or
	 * holding none because they were given to others, is no longer signed up
	 * for it.
	 *
	 * @param object $signup Confirmed signup row.
	 * @return void
	 */
	public function follow_signup_confirmation( $signup ) {
		if ( ! self::available() ) {
			return;
		}

		$purchaser_id = (int) ( $signup->participant_id ?? 0 );
		foreach ( \FairEvents\Models\EventTicket::get_by_signup_id( (int) $signup->id ) as $ticket ) {
			$holder_id = (int) $ticket->holder_participant_id;
			if ( $holder_id
				&& 'confirmed' === (string) $ticket->status
				&& (int) $ticket->event_date_id !== (int) $signup->event_date_id
			) {
				$this->event_participant_repo->ensure_ticket_admission( (int) $ticket->event_date_id, $holder_id, self::purchaser_id( $ticket ) === $holder_id );
			}
		}

		if ( $purchaser_id ) {
			$this->event_participant_repo->reconcile_ticket_admission( (int) $signup->event_date_id, $purchaser_id );
			if ( null === self::assignment_unavailable() ) {
				$this->event_participant_repo->reconcile_former_holder( (int) $signup->event_date_id, $purchaser_id );
			}
		}
	}

	/**
	 * Follow a ticket whose admission Fair Events may have ended (#2929): the
	 * relationships follow the tickets that still admit someone. After a
	 * cancellation from the Audience tab, which updated them already, or for a
	 * ticket that still admits its holder, it changes nothing.
	 *
	 * @param object $ticket Ticket row as it is now.
	 * @return void
	 */
	public function follow_ticket_release( $ticket ) {
		// A ticket whose registration was deleted stopped admitting anyone
		// then; what happens to it later changes no participation.
		if ( ! is_object( $ticket ) || ! empty( $ticket->attendance_removed_at ) ) {
			return;
		}

		$this->follow_cancellation( $ticket );
	}

	/**
	 * The refusal for a ticket whose refund is in progress (#2469), from
	 * Fair Events, which enforces the hold when attendance is written.
	 *
	 * @param int $ticket_id Ticket ID.
	 * @return WP_Error|null
	 */
	public static function refund_pending_refusal( $ticket_id ) {
		if ( ! method_exists( \FairEvents\Models\EventTicket::class, 'refund_hold' )
			|| null === \FairEvents\Models\EventTicket::refund_hold( (int) $ticket_id )
		) {
			return null;
		}

		return new WP_Error(
			'ticket_refund_pending',
			__( 'Refund pending: this ticket can’t be checked in or changed until its refund is complete or has failed.', 'fair-audience' ),
			array( 'status' => 409 )
		);
	}

	/**
	 * The participant who bought a ticket: its purchaser link, else its
	 * signup's participant.
	 *
	 * @param object $ticket Ticket row.
	 * @return int 0 when no participant is linked.
	 */
	private static function purchaser_id( $ticket ) {
		if ( ! empty( $ticket->purchaser_participant_id ) ) {
			return (int) $ticket->purchaser_participant_id;
		}

		$signup = \FairEvents\Models\EventSignup::get_by_id( (int) $ticket->signup_id );

		return $signup ? (int) ( $signup->participant_id ?? 0 ) : 0;
	}
}
