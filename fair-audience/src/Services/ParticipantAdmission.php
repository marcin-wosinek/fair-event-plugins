<?php
/**
 * Signing participants up from the organizer's screens
 *
 * @package FairAudience
 */

namespace FairAudience\Services;

use FairAudience\Database\EventParticipantRepository;
use FairAudience\Database\ParticipantRepository;
use FairAudience\Models\EventParticipant;
use WP_Error;

defined( 'WPINC' ) || die;

/**
 * An organizer adds someone as signed up, or changes someone's role to it
 * (#2955). Fair Events creates the ticket that admits them, and this class
 * writes their relationship in the same transaction, so neither is saved
 * without the other. Changes that admit nobody don't come through here.
 *
 * Callers check the organizer's permission and that the event exists.
 *
 * A submission is what the organizer's request carries for the ticket:
 * `reason` (string to go past a limit, else null), `request_id` ('' when it
 * can't be repeated safely) and `user_id`.
 */
class ParticipantAdmission {

	/**
	 * Event-participant repository.
	 *
	 * @var EventParticipantRepository
	 */
	private $event_participant_repo;

	/**
	 * Participant repository.
	 *
	 * @var ParticipantRepository
	 */
	private $participant_repo;

	/**
	 * Ticket operations.
	 *
	 * @var TicketOperations
	 */
	private $operations;

	/**
	 * Constructor.
	 *
	 * @param EventParticipantRepository $event_participant_repo Event-participant repository.
	 * @param ParticipantRepository      $participant_repo       Participant repository.
	 */
	public function __construct( EventParticipantRepository $event_participant_repo, ParticipantRepository $participant_repo ) {
		$this->event_participant_repo = $event_participant_repo;
		$this->participant_repo       = $participant_repo;
		$this->operations             = new TicketOperations( $event_participant_repo );
	}

	/**
	 * Add a participant to an event date as signed up.
	 *
	 * @param int   $event_id       Event (post) ID.
	 * @param int   $event_date_id  Event date ID.
	 * @param int   $participant_id Participant ID.
	 * @param array $submission     See the class description.
	 * @return array|WP_Error See \FairEvents\Services\TicketCreation::create(); `creation_failed` when they are already in the audience.
	 */
	public function add( $event_id, $event_date_id, $participant_id, array $submission ) {
		$request  = $this->ticket_request( $event_date_id, $participant_id, $submission, array( 'action' => 'add' ) );
		$replayed = $this->operations->replay_creation( $request );
		if ( null !== $replayed ) {
			return $replayed;
		}

		if ( ! $this->has_active_profile( $participant_id ) ) {
			return self::no_active_profile();
		}

		$add = function () use ( $event_id, $event_date_id, $participant_id ) {
			if ( $this->event_participant_repo->get_by_event_date_and_participant( $event_date_id, $participant_id ) ) {
				return self::already_added();
			}

			return $this->event_participant_repo->add_participant_to_event( $event_id, $participant_id, 'signed_up', $event_date_id, EventParticipant::ORIGIN_INDEPENDENT );
		};

		// Someone already listed needs no place, so they are never refused
		// for a full event. Checked again under the locks.
		return $this->event_participant_repo->get_by_event_date_and_participant( $event_date_id, $participant_id )
			? self::already_added()
			: $this->operations->create( $request, $add );
	}

	/**
	 * Change a listed participant's role to signed up, together with the
	 * other details saved in the same request.
	 *
	 * @param int   $event_date_id  Event date ID.
	 * @param int   $participant_id Participant ID.
	 * @param array $changes        Only the submitted keys: attended (bool), ticket_type_id (int|null), admin_comment (string|null), options (TicketOption[]).
	 * @param array $submission     See the class description.
	 * @return array|WP_Error|null See \FairEvents\Services\TicketCreation::create(); null when they are signed up already, so nothing was done.
	 */
	public function sign_up( $event_date_id, $participant_id, array $changes, array $submission ) {
		$relationship = $this->event_participant_repo->get_by_event_date_and_participant( $event_date_id, $participant_id );
		$signed_up    = $relationship && 'signed_up' === $relationship->label;
		if ( $signed_up && ( '' === $submission['request_id'] || TicketOperations::creation_unavailable() ) ) {
			return null;
		}

		$request  = $this->ticket_request( $event_date_id, $participant_id, $submission, self::submitted( $changes ) );
		$replayed = $this->operations->replay_creation( $request );
		if ( null !== $replayed || $signed_up ) {
			return $replayed;
		}
		if ( ! $relationship ) {
			return self::not_listed();
		}
		if ( ! $this->has_active_profile( $participant_id ) ) {
			return self::no_active_profile();
		}

		// What the relationship says once the changes are saved decides the
		// ticket.
		$target = clone $relationship;
		self::apply( $target, $changes );

		return $this->operations->create(
			array(
				'relationship_id' => (int) $relationship->id,
				'ticket_type_id'  => (int) $target->ticket_type_id,
				'option_ids'      => isset( $changes['options'] )
					? array_map( static fn( $option ) => (int) $option->id, $changes['options'] )
					: $this->confirmed_option_ids( $relationship ),
				'attended_at'     => $target->attended_at,
			) + $request,
			function () use ( $event_date_id, $participant_id, $changes ) {
				$locked = $this->event_participant_repo->get_for_update( $event_date_id, $participant_id );
				if ( ! $locked ) {
					return null === $locked ? self::not_listed() : false;
				}

				self::apply( $locked, $changes );
				$saved = $locked->save()
					&& ( ! isset( $changes['options'] ) || $this->event_participant_repo->replace_participant_options( (int) $locked->id, $changes['options'] ) );

				return $saved ? (int) $locked->id : false;
			}
		);
	}

	/**
	 * Give a relationship the signed-up role and the other submitted details.
	 *
	 * @param EventParticipant $relationship Relationship; the caller saves it.
	 * @param array            $changes      See sign_up().
	 * @return void
	 */
	private static function apply( EventParticipant $relationship, array $changes ) {
		$relationship->set_independent_role( 'signed_up' );
		$relationship->payment_expires_at = null;

		if ( array_key_exists( 'ticket_type_id', $changes ) ) {
			$relationship->ticket_type_id = $changes['ticket_type_id'] ? (int) $changes['ticket_type_id'] : null;
		}
		if ( array_key_exists( 'admin_comment', $changes ) ) {
			$relationship->admin_comment = $changes['admin_comment'];
		}
		if ( isset( $changes['attended'] ) ) {
			$first_check_in            = $relationship->attended_at ? $relationship->attended_at : current_time( 'mysql' );
			$relationship->attended_at = $changes['attended'] ? $first_check_in : null;
		}
	}

	/**
	 * The activities confirmed on a relationship itself that its event still
	 * offers.
	 *
	 * @param EventParticipant $relationship Relationship.
	 * @return int[]
	 */
	private function confirmed_option_ids( EventParticipant $relationship ) {
		$confirmed = array_filter(
			$this->event_participant_repo->get_participant_scope_option_rows( array( (int) $relationship->id ) ),
			static fn( $row ) => 'confirmed' === $row->status
		);

		return array_values(
			array_intersect(
				array_map( static fn( $row ) => (int) $row->ticket_option_id, $confirmed ),
				array_map( static fn( $option ) => (int) $option->id, TicketActivities::catalogue( (int) $relationship->event_date_id ) )
			)
		);
	}

	/**
	 * The part of a creation request every admission has.
	 *
	 * @param int   $event_date_id  Event date ID.
	 * @param int   $participant_id Participant ID.
	 * @param array $submission     See the class description.
	 * @param array $inputs         What the organizer submitted, which the request ID stands for.
	 * @return array
	 */
	private function ticket_request( $event_date_id, $participant_id, array $submission, array $inputs ) {
		$profile = $this->participant_repo->get_by_id( $participant_id );

		return array(
			'event_date_id'  => (int) $event_date_id,
			'participant_id' => (int) $participant_id,
			'name'           => $profile ? (string) $profile->name : '',
			'surname'        => $profile ? (string) $profile->surname : '',
			'email'          => $profile ? (string) $profile->email : '',
			'reason'         => $submission['reason'],
			'request_id'     => $submission['request_id'],
			'user_id'        => $submission['user_id'],
			'inputs'         => $inputs,
		);
	}

	/**
	 * A role change's submitted details in one shape, whatever order they
	 * were sent in.
	 *
	 * @param array $changes See sign_up().
	 * @return array
	 */
	private static function submitted( array $changes ) {
		if ( isset( $changes['options'] ) ) {
			$changes['options'] = array_map( static fn( $option ) => (int) $option->id, array_values( $changes['options'] ) );
			sort( $changes['options'] );
		}
		ksort( $changes );

		return array( 'action' => 'sign_up' ) + $changes;
	}

	/**
	 * Whether the participant still has a profile whose personal data wasn't
	 * deleted. Without one Fair Events creates no ticket, so the role must
	 * not be saved either (#2943).
	 *
	 * @param int $participant_id Participant ID.
	 * @return bool
	 */
	private function has_active_profile( $participant_id ) {
		$profile = $this->participant_repo->get_by_id( $participant_id );

		return $profile && ! $profile->anonymized_at;
	}

	/**
	 * The refusal for someone whose personal data was deleted.
	 *
	 * @return WP_Error
	 */
	private static function no_active_profile() {
		return new WP_Error(
			'participant_anonymized',
			__( 'The personal data of this profile was deleted. Add a new participant instead.', 'fair-audience' ),
			array( 'status' => 409 )
		);
	}

	/**
	 * The refusal for someone who is in the audience of the date already.
	 *
	 * @return WP_Error
	 */
	private static function already_added() {
		return new WP_Error(
			'creation_failed',
			__( 'Failed to add participant. May already exist.', 'fair-audience' ),
			array( 'status' => 400 )
		);
	}

	/**
	 * The refusal for someone who isn't in the audience of the date.
	 *
	 * @return WP_Error
	 */
	private static function not_listed() {
		return new WP_Error(
			'update_failed',
			__( 'Failed to update label.', 'fair-audience' ),
			array( 'status' => 400 )
		);
	}
}
