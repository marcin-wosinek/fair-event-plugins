<?php
/**
 * Participant Profiles
 *
 * @package FairAudience
 */

namespace FairAudience\Services;

use FairAudience\Database\ParticipantRepository;
use FairAudience\Models\Participant;

defined( 'WPINC' ) || die;

/**
 * Finds or creates the profile of someone a form names by email. Every
 * public form and registration uses it, so the same person gets the same
 * profile whichever they fill in first (REGISTRATION_PROFILE_LINKING.md).
 *
 * Deciding whether the visitor may act as a known profile is the caller's.
 */
class ParticipantProfiles {

	/**
	 * Participant repository.
	 *
	 * @var ParticipantRepository
	 */
	private $participants;

	/**
	 * Constructor.
	 *
	 * @param ParticipantRepository|null $participants Participant repository.
	 */
	public function __construct( $participants = null ) {
		$this->participants = $participants ?? new ParticipantRepository();
	}

	/**
	 * The profile with an email address, created when there is none.
	 *
	 * A known profile is returned unchanged. A new one has no mailing
	 * permission, whatever was asked for.
	 *
	 * @param string $email   Email address.
	 * @param array  $details `name`, `surname` and `instagram` of a new profile. Without a
	 *                        name the profile stays nameless; none is guessed.
	 * @return Participant|null Null for an invalid address, or when nothing could be stored.
	 */
	public function find_or_create( string $email, array $details = array() ): ?Participant {
		global $wpdb;

		$email = sanitize_email( $email );
		if ( ! is_email( $email ) ) {
			return null;
		}

		$known = $this->participants->get_by_email( $email );
		if ( $known ) {
			return $known;
		}

		$participant = new Participant(
			array(
				'name'          => (string) ( $details['name'] ?? '' ),
				'surname'       => (string) ( $details['surname'] ?? '' ),
				'instagram'     => (string) ( $details['instagram'] ?? '' ),
				'email'         => $email,
				'email_profile' => 'minimal',
				'status'        => 'confirmed',
			)
		);

		// The unique email index refuses the second of two simultaneous
		// profiles. That one is expected, and its message holds the address.
		$suppressed = $wpdb->suppress_errors( true );
		$saved      = $participant->save();
		$wpdb->suppress_errors( $suppressed );

		return $saved ? $participant : $this->participants->get_by_email( $email );
	}

	/**
	 * {@see self::find_or_create()} for a form that requires a name: a new
	 * profile without one is refused.
	 *
	 * @param string $email   Email address.
	 * @param array  $details `name`, `surname` and `instagram` of a new profile.
	 * @return Participant|null Null also when an unknown person gave no name.
	 */
	public function find_or_create_named( string $email, array $details ): ?Participant {
		if ( '' === sanitize_text_field( (string) ( $details['name'] ?? '' ) ) ) {
			return $this->participants->get_by_email( $email );
		}

		return $this->find_or_create( $email, $details );
	}

	/**
	 * Name a nameless profile from a registration made by its own person.
	 *
	 * Call it only for a recognised person. Nothing changes when the profile
	 * has a name, or when another address than its own was typed: the
	 * details may then be someone else's.
	 *
	 * @param Participant $participant Recognised participant.
	 * @param string      $email       Typed email address.
	 * @param string      $name        Typed name.
	 * @param string      $surname     Typed surname.
	 * @return void
	 */
	public function fill_blank_name( Participant $participant, string $email, string $name, string $surname ): void {
		$name = sanitize_text_field( $name );

		if ( '' === $name
			|| '' === (string) $participant->email
			|| 0 !== strcasecmp( (string) $participant->email, sanitize_email( $email ) )
		) {
			return;
		}

		$surname = sanitize_text_field( $surname );
		if ( $this->participants->name_if_nameless( (int) $participant->id, $name, $surname ) ) {
			$participant->name    = $name;
			$participant->surname = $surname;
		}
	}
}
