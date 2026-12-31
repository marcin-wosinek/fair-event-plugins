<?php
/**
 * EventParticipant Model
 *
 * @package FairAudience
 */

namespace FairAudience\Models;

defined( 'WPINC' ) || die;

/**
 * EventParticipant model for junction table.
 */
class EventParticipant {

	/**
	 * Where the participation comes from (REGISTRATION_DELETION.md):
	 * recorded before origins were, created by a registration or a ticket,
	 * or established on its own (an organizer, or an expressed interest).
	 */
	const ORIGIN_UNKNOWN      = 'unknown';
	const ORIGIN_REGISTRATION = 'registration';
	const ORIGIN_INDEPENDENT  = 'independent';

	/**
	 * Junction record ID.
	 *
	 * @var int|null
	 */
	public $id;

	/**
	 * Event (post) ID.
	 *
	 * @var int
	 */
	public $event_id;

	/**
	 * Event date ID from fair_event_dates table.
	 *
	 * @var int
	 */
	public $event_date_id;

	/**
	 * Participant ID.
	 *
	 * @var int
	 */
	public $participant_id;

	/**
	 * Relationship label.
	 *
	 * @var string
	 */
	public $label;

	/**
	 * Pending payment expiry (nullable DATETIME).
	 *
	 * @var string|null
	 */
	public $payment_expires_at;

	/**
	 * Ticket type ID from fair_events_ticket_types, when the signup was made against a specific ticket type.
	 *
	 * @var int|null
	 */
	public $ticket_type_id;

	/**
	 * Attendance timestamp — when the participant was marked as shown up (nullable DATETIME).
	 *
	 * @var string|null
	 */
	public $attended_at;

	/**
	 * Ticket the participant-level attendance was carried over to, if any.
	 * Read-only here: set by TicketHistoryBackfill, never by save().
	 *
	 * @var int|null
	 */
	public $attended_ticket_id;

	/**
	 * Free-form admin note about this signup (nullable TEXT).
	 *
	 * @var string|null
	 */
	public $admin_comment;

	/**
	 * Where the participation comes from: one of the ORIGIN_* values.
	 *
	 * @var string
	 */
	public $origin;

	/**
	 * The label an independent participation had before a registration
	 * raised it, to return to once no registration remains.
	 *
	 * @var string|null
	 */
	public $independent_label;

	/**
	 * Created timestamp.
	 *
	 * @var string
	 */
	public $created_at;

	/**
	 * Updated timestamp.
	 *
	 * @var string
	 */
	public $updated_at;

	/**
	 * Constructor.
	 *
	 * @param array $data Optional data to populate.
	 */
	public function __construct( $data = array() ) {
		if ( ! empty( $data ) ) {
			$this->populate( $data );
		}
	}

	/**
	 * Populate from data array.
	 *
	 * @param array $data Data array.
	 */
	public function populate( $data ) {
		$this->id                 = isset( $data['id'] ) ? (int) $data['id'] : null;
		$this->event_id           = isset( $data['event_id'] ) ? (int) $data['event_id'] : 0;
		$this->event_date_id      = isset( $data['event_date_id'] ) && $data['event_date_id'] ? (int) $data['event_date_id'] : 0;
		$this->participant_id     = isset( $data['participant_id'] ) ? (int) $data['participant_id'] : 0;
		$this->label              = isset( $data['label'] ) ? $data['label'] : 'interested';
		$this->payment_expires_at = isset( $data['payment_expires_at'] ) && $data['payment_expires_at'] ? $data['payment_expires_at'] : null;
		$this->ticket_type_id     = isset( $data['ticket_type_id'] ) && $data['ticket_type_id'] ? (int) $data['ticket_type_id'] : null;
		$this->attended_at        = isset( $data['attended_at'] ) && $data['attended_at'] ? $data['attended_at'] : null;
		$this->attended_ticket_id = ! empty( $data['attended_ticket_id'] ) ? (int) $data['attended_ticket_id'] : null;
		$this->admin_comment      = isset( $data['admin_comment'] ) && '' !== $data['admin_comment'] ? $data['admin_comment'] : null;
		$this->origin             = in_array( $data['origin'] ?? '', array( self::ORIGIN_REGISTRATION, self::ORIGIN_INDEPENDENT ), true ) ? $data['origin'] : self::ORIGIN_UNKNOWN;
		$this->independent_label  = ! empty( $data['independent_label'] ) ? $data['independent_label'] : null;
		$this->created_at         = isset( $data['created_at'] ) ? $data['created_at'] : '';
		$this->updated_at         = isset( $data['updated_at'] ) ? $data['updated_at'] : '';
	}

	/**
	 * Give the participation the label a registration calls for, keeping
	 * the role an independent one had. The caller saves it.
	 *
	 * @param string $label New label.
	 * @return void
	 */
	public function raise_for_registration( $label ) {
		if ( self::ORIGIN_INDEPENDENT === $this->origin && null === $this->independent_label && $label !== $this->label ) {
			$this->independent_label = $this->label;
		}
		$this->label = $label;
	}

	/**
	 * Give the participation a role an organizer chose, which stands
	 * without any registration. Choosing the role it already has changes
	 * nothing. The caller saves it.
	 *
	 * @param string $label New label.
	 * @return void
	 */
	public function set_independent_role( $label ) {
		if ( $label === $this->label ) {
			return;
		}
		$this->label             = $label;
		$this->origin            = self::ORIGIN_INDEPENDENT;
		$this->independent_label = null;
	}

	/**
	 * Record that a participation a registration created also stands on its
	 * own, with the given role once no registration remains. The caller
	 * saves it.
	 *
	 * @param string $label Independent role.
	 * @return bool False when nothing changed: its origin isn't a registration.
	 */
	public function establish_independently( $label ) {
		if ( self::ORIGIN_REGISTRATION !== $this->origin ) {
			return false;
		}
		$this->origin            = self::ORIGIN_INDEPENDENT;
		$this->independent_label = $label === $this->label ? null : $label;
		return true;
	}

	/**
	 * Whether the current role comes from a registration or its tickets, so
	 * it ends with them. A role an organizer chose stands on its own, and
	 * nothing is inferred for one of unknown origin.
	 *
	 * @return bool
	 */
	public function rests_on_registration() {
		return self::ORIGIN_REGISTRATION === $this->origin
			|| ( self::ORIGIN_INDEPENDENT === $this->origin && null !== $this->independent_label );
	}

	/**
	 * Return an independent participation a registration raised to the role
	 * it had before. The caller saves it.
	 *
	 * @return bool False when there is no such role.
	 */
	public function restore_independent_role() {
		if ( self::ORIGIN_INDEPENDENT !== $this->origin || null === $this->independent_label ) {
			return false;
		}
		$this->label              = $this->independent_label;
		$this->independent_label  = null;
		$this->ticket_type_id     = null;
		$this->payment_expires_at = null;
		return true;
	}

	/**
	 * Save to database.
	 *
	 * @return bool Success.
	 */
	public function save() {
		global $wpdb;

		$table_name = $wpdb->prefix . 'fair_audience_event_participants';

		if ( empty( $this->event_id ) || empty( $this->event_date_id ) || empty( $this->participant_id ) ) {
			return false;
		}

		// Validate label enum.
		if ( ! in_array( $this->label, array( 'interested', 'signed_up', 'collaborator', 'pending_payment' ), true ) ) {
			$this->label = 'interested';
		}

		$data = array(
			'event_id'           => $this->event_id,
			'event_date_id'      => $this->event_date_id,
			'participant_id'     => $this->participant_id,
			'label'              => $this->label,
			'payment_expires_at' => $this->payment_expires_at,
			'ticket_type_id'     => $this->ticket_type_id,
			'attended_at'        => $this->attended_at,
			'admin_comment'      => $this->admin_comment,
			'origin'             => $this->origin ? $this->origin : self::ORIGIN_UNKNOWN,
			'independent_label'  => $this->independent_label,
		);

		$format = array( '%d', '%d', '%d', '%s', '%s', '%d', '%s', '%s', '%s', '%s' );

		if ( $this->id ) {
			// Update existing.
			$result = $wpdb->update(
				$table_name,
				$data,
				array( 'id' => $this->id ),
				$format,
				array( '%d' )
			);
		} else {
			// Insert new.
			$result = $wpdb->insert( $table_name, $data, $format );
			if ( $result ) {
				$this->id = $wpdb->insert_id;
			}
		}

		return false !== $result;
	}

	/**
	 * Delete from database.
	 *
	 * @return bool Success.
	 */
	public function delete() {
		global $wpdb;

		if ( ! $this->id ) {
			return false;
		}

		$table_name = $wpdb->prefix . 'fair_audience_event_participants';

		return $wpdb->delete(
			$table_name,
			array( 'id' => $this->id ),
			array( '%d' )
		) !== false;
	}
}
