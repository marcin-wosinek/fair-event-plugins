<?php
/**
 * Import REST API Controller
 *
 * @package FairAudienceExperimental
 */

namespace FairAudienceExperimental\API;

use FairAudience\Database\ParticipantRepository;
use FairAudience\Database\EventParticipantRepository;
use FairAudienceExperimental\Database\ImportResolutionRepository;
use FairAudience\Models\Participant;
use FairAudience\Services\MailingRequests;
use PhpOffice\PhpSpreadsheet\IOFactory;
use WP_REST_Controller;
use WP_REST_Server;
use WP_REST_Request;
use WP_REST_Response;
use WP_Error;

defined( 'WPINC' ) || die;

/**
 * REST API controller for import operations.
 */
class ImportController extends WP_REST_Controller {

	/**
	 * REST API namespace.
	 *
	 * @var string
	 */
	protected $namespace = 'fair-audience/v1';

	/**
	 * REST API base route.
	 *
	 * @var string
	 */
	protected $rest_base = 'import';

	/**
	 * Repository instance.
	 *
	 * @var ParticipantRepository
	 */
	private $repository;

	/**
	 * Event participant repository instance.
	 *
	 * @var EventParticipantRepository
	 */
	private $event_participant_repository;

	/**
	 * Constructor.
	 */
	public function __construct() {
		$this->repository                   = new ParticipantRepository();
		$this->event_participant_repository = new EventParticipantRepository();
	}

	/**
	 * Register REST API routes.
	 */
	public function register_routes() {
		// POST /fair-audience/v1/import/entradium.
		register_rest_route(
			$this->namespace,
			'/' . $this->rest_base . '/entradium',
			array(
				array(
					'methods'             => WP_REST_Server::CREATABLE,
					'callback'            => array( $this, 'import_entradium' ),
					'permission_callback' => array( $this, 'import_permissions_check' ),
				),
			)
		);

		// POST /fair-audience/v1/import/kit.
		register_rest_route(
			$this->namespace,
			'/' . $this->rest_base . '/kit',
			array(
				array(
					'methods'             => WP_REST_Server::CREATABLE,
					'callback'            => array( $this, 'import_kit' ),
					'permission_callback' => array( $this, 'import_permissions_check' ),
				),
			)
		);

		// POST /fair-audience/v1/import/resolve-duplicates.
		register_rest_route(
			$this->namespace,
			'/' . $this->rest_base . '/resolve-duplicates',
			array(
				array(
					'methods'             => WP_REST_Server::CREATABLE,
					'callback'            => array( $this, 'resolve_duplicates' ),
					'permission_callback' => array( $this, 'import_permissions_check' ),
					'args'                => array(
						'participants' => array(
							'required'          => true,
							'type'              => 'array',
							'items'             => array(
								'type'       => 'object',
								'properties' => array(
									'name'    => array( 'type' => 'string' ),
									'surname' => array( 'type' => 'string' ),
									'email'   => array( 'type' => 'string' ),
								),
							),
							'validate_callback' => function ( $param ) {
								return is_array( $param );
							},
						),
					),
				),
			)
		);
	}

	/**
	 * Import participants from Entradium xlsx file.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error Response object or error.
	 */
	public function import_entradium( $request ) {
		if ( ! self::can_log_consent() ) {
			return self::outdated_fair_audience();
		}

		// Get uploaded files.
		$files = $request->get_file_params();

		if ( empty( $files['file'] ) ) {
			return new WP_Error(
				'no_file',
				__( 'No file uploaded.', 'fair-audience-experimental' ),
				array( 'status' => 400 )
			);
		}

		$file = $files['file'];

		// Get optional event_id parameter.
		$event_id = $request->get_param( 'event_id' );
		if ( ! empty( $event_id ) ) {
			$event_id = absint( $event_id );
			// Validate that the event exists.
			$event = get_post( $event_id );
			if ( ! $event || ! \FairEvents\Database\EventRepository::is_event( $event ) ) {
				return new WP_Error(
					'invalid_event',
					__( 'Invalid event ID provided.', 'fair-audience-experimental' ),
					array( 'status' => 400 )
				);
			}
		} else {
			$event_id = null;
		}

		// Check for upload errors.
		if ( UPLOAD_ERR_OK !== $file['error'] ) {
			return new WP_Error(
				'upload_error',
				__( 'File upload failed.', 'fair-audience-experimental' ),
				array( 'status' => 400 )
			);
		}

		// Validate file type.
		$allowed_mime_types = array(
			'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
			'application/vnd.ms-excel',
		);

		if ( ! in_array( $file['type'], $allowed_mime_types, true ) ) {
			return new WP_Error(
				'invalid_file_type',
				__( 'Invalid file type. Please upload an Excel file (.xlsx).', 'fair-audience-experimental' ),
				array( 'status' => 400 )
			);
		}

		try {
			// Load spreadsheet.
			$spreadsheet = IOFactory::load( $file['tmp_name'] );
			$worksheet   = $spreadsheet->getActiveSheet();

			// Get all data as array.
			$data = $worksheet->toArray();

			if ( empty( $data ) ) {
				return new WP_Error(
					'empty_file',
					__( 'The uploaded file is empty.', 'fair-audience-experimental' ),
					array( 'status' => 400 )
				);
			}

			// Get headers from first row.
			$headers = $data[0];

			// Find column indices.
			$name_col       = array_search( 'Nombre', $headers, true );
			$surname_col    = array_search( 'Apellidos', $headers, true );
			$email_col      = array_search( 'Email', $headers, true );
			$newsletter_col = array_search( 'Newsletter', $headers, true );

			if ( false === $name_col || false === $surname_col || false === $email_col ) {
				// Debug: show what headers were found.
				$found_headers = array_filter( $headers );
				return new WP_Error(
					'invalid_format',
					sprintf(
						/* translators: 1: found headers list */
						__( 'Invalid file format. Required columns: Nombre, Apellidos, Email. Found columns: %s', 'fair-audience-experimental' ),
						implode( ', ', $found_headers )
					),
					array( 'status' => 400 )
				);
			}

			$results = array(
				'imported'        => 0,
				'existing_linked' => 0,
				'skipped'         => 0,
				'auto_resolved'   => 0,
				'marketing'       => 0,
				'errors'          => array(),
				'duplicates'      => array(),
			);

			// Resolution repository for checking existing resolutions.
			$resolution_repo = new ImportResolutionRepository();

			// First pass: detect duplicate emails within the file.
			$email_rows       = array();
			$duplicate_emails = array();
			$row_count        = count( $data );

			for ( $i = 1; $i < $row_count; $i++ ) {
				$row        = $data[ $i ];
				$row_number = $i + 1;
				$email      = isset( $row[ $email_col ] ) ? trim( (string) $row[ $email_col ] ) : '';

				// Skip empty rows.
				if ( empty( $email ) ) {
					continue;
				}

				// Track which rows use each email.
				if ( ! isset( $email_rows[ $email ] ) ) {
					$email_rows[ $email ] = array();
				}
				$newsletter_val         = ( false !== $newsletter_col && isset( $row[ $newsletter_col ] ) )
					? strtolower( trim( (string) $row[ $newsletter_col ] ) )
					: '';
				$email_rows[ $email ][] = array(
					'row'           => $row_number,
					'name'          => isset( $row[ $name_col ] ) ? trim( (string) $row[ $name_col ] ) : '',
					'surname'       => isset( $row[ $surname_col ] ) ? trim( (string) $row[ $surname_col ] ) : '',
					'email_profile' => in_array( $newsletter_val, array( 'si', 'yes', 'sí' ), true ) ? 'marketing' : 'minimal',
				);
			}

			// Identify duplicates (emails used in more than one row).
			// Check for existing resolutions and auto-apply them.
			foreach ( $email_rows as $email => $rows ) {
				if ( count( $rows ) > 1 ) {
					$duplicate_emails[] = $email;

					// Check each duplicate row for existing resolution.
					$unresolved_rows = array();
					foreach ( $rows as $row_data ) {
						$existing_resolution = $resolution_repo->find_by_email_and_row( $email, $row_data['row'] );

						if ( $existing_resolution && $existing_resolution->resolved_email ) {
							// Auto-apply the existing resolution.
							$resolved_email = $existing_resolution->resolved_email;

							// Check if participant with resolved email already exists.
							$existing_participant = $this->repository->get_by_email( $resolved_email );
							if ( $existing_participant ) {
								// Link existing participant to event if provided.
								if ( $event_id ) {
									$link_result = $this->event_participant_repository->add_participant_to_event(
										$event_id,
										$existing_participant->id,
										'signed_up',
										0,
										'independent'
									);
									if ( false !== $link_result ) {
										++$results['existing_linked'];
									}
								}
								++$results['auto_resolved'];
							} else {
								// Create new participant with resolved email.
								$participant = new Participant();
								$participant->populate(
									array(
										'name'          => $row_data['name'],
										'surname'       => $row_data['surname'],
										'email'         => $resolved_email,
										'instagram'     => '',
										'email_profile' => $row_data['email_profile'] ?? 'minimal',
									)
								);

								if ( ( new MailingRequests() )->create_profile( $participant, 'import_entradium' ) ) {
									++$results['imported'];
									++$results['auto_resolved'];

									// Link to event if provided.
									if ( $event_id ) {
										$this->event_participant_repository->add_participant_to_event(
											$event_id,
											$participant->id,
											'signed_up',
											0,
											'independent'
										);
									}
								} else {
									$results['errors'][] = sprintf(
										/* translators: 1: row number, 2: email address */
										__( 'Row %1$d: Failed to save participant: %2$s', 'fair-audience-experimental' ),
										$row_data['row'],
										$resolved_email
									);
								}
							}
						} else {
							// No existing resolution, add to unresolved.
							$unresolved_rows[] = $row_data;
						}
					}

					// Only add to duplicates if there are unresolved rows.
					if ( ! empty( $unresolved_rows ) ) {
						$results['duplicates'][] = array(
							'email' => $email,
							'rows'  => $unresolved_rows,
							'count' => count( $unresolved_rows ),
						);
					}
				}
			}

			// Second pass: Process non-duplicate rows.
			for ( $i = 1; $i < $row_count; $i++ ) {
				$row        = $data[ $i ];
				$row_number = $i + 1;

				// Extract participant data.
				$name    = isset( $row[ $name_col ] ) ? trim( (string) $row[ $name_col ] ) : '';
				$surname = isset( $row[ $surname_col ] ) ? trim( (string) $row[ $surname_col ] ) : '';
				$email   = isset( $row[ $email_col ] ) ? trim( (string) $row[ $email_col ] ) : '';

				// Determine email profile from Newsletter column.
				$newsletter_val = ( false !== $newsletter_col && isset( $row[ $newsletter_col ] ) )
					? strtolower( trim( (string) $row[ $newsletter_col ] ) )
					: '';
				$email_profile  = in_array( $newsletter_val, array( 'si', 'yes', 'sí' ), true ) ? 'marketing' : 'minimal';

				// Skip empty rows.
				if ( empty( $name ) && empty( $surname ) && empty( $email ) ) {
					continue;
				}

				// Skip rows with duplicate emails (they'll be handled separately).
				if ( in_array( $email, $duplicate_emails, true ) ) {
					continue;
				}

				// Validate required fields (email is optional).
				if ( empty( $name ) || empty( $surname ) ) {
					$results['errors'][] = sprintf(
						/* translators: %d: row number */
						__( 'Row %d: Missing required fields (name or surname)', 'fair-audience-experimental' ),
						$row_number
					);
					continue;
				}

				// Validate email format if provided.
				if ( ! empty( $email ) && ! is_email( $email ) ) {
					$results['errors'][] = sprintf(
						/* translators: 1: row number, 2: email address */
						__( 'Row %1$d: Invalid email format: %2$s', 'fair-audience-experimental' ),
						$row_number,
						$email
					);
					continue;
				}

				// Check if participant already exists (only if email is provided).
				$existing = ! empty( $email ) ? $this->repository->get_by_email( $email ) : null;
				if ( $existing ) {
					// Don't create new participant, but link existing to event.
					if ( $event_id ) {
						$link_result = $this->event_participant_repository->add_participant_to_event(
							$event_id,
							$existing->id,
							'signed_up',
							0,
							'independent'
						);
						// Only count if relationship was actually created.
						if ( false !== $link_result ) {
							++$results['existing_linked'];
						}
					} else {
						++$results['skipped'];
					}
					continue;
				}

				// Create new participant.
				$participant = new Participant();
				$participant->populate(
					array(
						'name'          => $name,
						'surname'       => $surname,
						'email'         => $email,
						'instagram'     => '',
						'email_profile' => $email_profile,
					)
				);

				if ( ( new MailingRequests() )->create_profile( $participant, 'import_entradium' ) ) {
					++$results['imported'];
					if ( 'marketing' === $email_profile ) {
						++$results['marketing'];
					}

					// If event_id is provided, associate participant with event.
					if ( $event_id ) {
						$link_result = $this->event_participant_repository->add_participant_to_event(
							$event_id,
							$participant->id,
							'signed_up',
							0,
							'independent'
						);
						// Log error if linking fails for a newly created participant.
						if ( ! $link_result ) {
							$results['errors'][] = sprintf(
								/* translators: 1: row number, 2: email address */
								__( 'Row %1$d: Failed to link participant to event: %2$s', 'fair-audience-experimental' ),
								$row_number,
								$email
							);
						}
					}
				} else {
					$results['errors'][] = sprintf(
						/* translators: 1: row number, 2: email address */
						__( 'Row %1$d: Failed to save participant: %2$s', 'fair-audience-experimental' ),
						$row_number,
						$email
					);
				}
			}

			return rest_ensure_response( $results );

		} catch ( \Exception $e ) {
			return new WP_Error(
				'import_failed',
				sprintf(
					/* translators: %s: error message */
					__( 'Import failed: %s', 'fair-audience-experimental' ),
					$e->getMessage()
				),
				array( 'status' => 500 )
			);
		}
	}

	/**
	 * Import participants from Kit.com CSV export file.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error Response object or error.
	 */
	public function import_kit( $request ) {
		if ( ! self::can_log_consent() ) {
			return self::outdated_fair_audience();
		}

		$files = $request->get_file_params();

		if ( empty( $files['file'] ) ) {
			return new WP_Error(
				'no_file',
				__( 'No file uploaded.', 'fair-audience-experimental' ),
				array( 'status' => 400 )
			);
		}

		$file = $files['file'];

		if ( UPLOAD_ERR_OK !== $file['error'] ) {
			return new WP_Error(
				'upload_error',
				__( 'File upload failed.', 'fair-audience-experimental' ),
				array( 'status' => 400 )
			);
		}

		$email_profile = $request->get_param( 'email_profile' );
		if ( ! in_array( $email_profile, array( 'minimal', 'marketing' ), true ) ) {
			$email_profile = 'minimal';
		}

		$group_id = $request->get_param( 'group_id' );
		if ( ! empty( $group_id ) ) {
			$group_id   = absint( $group_id );
			$group_repo = new \FairAudienceExperimental\Database\GroupRepository();
			$group      = $group_repo->get_by_id( $group_id );
			if ( ! $group ) {
				return new WP_Error(
					'invalid_group',
					__( 'Invalid group ID provided.', 'fair-audience-experimental' ),
					array( 'status' => 400 )
				);
			}
		} else {
			$group_id = null;
		}

		$group_participant_repo = $group_id ? new \FairAudienceExperimental\Database\GroupParticipantRepository() : null;

		try {
			$handle = fopen( $file['tmp_name'], 'r' );
			if ( false === $handle ) {
				return new WP_Error(
					'file_read_error',
					__( 'Could not read the uploaded file.', 'fair-audience-experimental' ),
					array( 'status' => 400 )
				);
			}

			$headers = fgetcsv( $handle, 0, ',', '"', '\\' );
			if ( false === $headers || empty( $headers ) ) {
				fclose( $handle );
				return new WP_Error(
					'empty_file',
					__( 'The uploaded file is empty.', 'fair-audience-experimental' ),
					array( 'status' => 400 )
				);
			}

			$headers = array_map( 'trim', $headers );

			$name_col  = array_search( 'first_name', $headers, true );
			$email_col = array_search( 'email', $headers, true );

			if ( false === $email_col ) {
				fclose( $handle );
				return new WP_Error(
					'invalid_format',
					sprintf(
						/* translators: %s: found headers list */
						__( 'Invalid file format. Required column: email. Found columns: %s', 'fair-audience-experimental' ),
						implode( ', ', array_filter( $headers ) )
					),
					array( 'status' => 400 )
				);
			}

			$results = array(
				'imported'       => 0,
				'added_to_group' => 0,
				'skipped'        => 0,
				'errors'         => array(),
			);

			$row_number = 1;
			while ( false !== ( $row = fgetcsv( $handle, 0, ',', '"', '\\' ) ) ) {
				++$row_number;

				$name  = ( false !== $name_col && isset( $row[ $name_col ] ) ) ? trim( (string) $row[ $name_col ] ) : '';
				$email = isset( $row[ $email_col ] ) ? trim( (string) $row[ $email_col ] ) : '';

				if ( empty( $email ) ) {
					continue;
				}

				if ( ! is_email( $email ) ) {
					$results['errors'][] = sprintf(
						/* translators: 1: row number, 2: email address */
						__( 'Row %1$d: Invalid email format: %2$s', 'fair-audience-experimental' ),
						$row_number,
						$email
					);
					continue;
				}

				$existing = $this->repository->get_by_email( $email );
				if ( $existing ) {
					if ( $group_id ) {
						$link_result = $group_participant_repo->add_participant_to_group(
							$group_id,
							$existing->id
						);
						if ( false !== $link_result ) {
							++$results['added_to_group'];
						}
					} else {
						++$results['skipped'];
					}
					continue;
				}

				$participant = new Participant();
				$participant->populate(
					array(
						'name'          => $name,
						'surname'       => '',
						'email'         => $email,
						'instagram'     => '',
						'email_profile' => $email_profile,
					)
				);

				if ( ( new MailingRequests() )->create_profile( $participant, 'import_kit' ) ) {
					++$results['imported'];

					if ( $group_id ) {
						$link_result = $group_participant_repo->add_participant_to_group(
							$group_id,
							$participant->id
						);
						if ( false !== $link_result ) {
							++$results['added_to_group'];
						}
					}
				} else {
					$results['errors'][] = sprintf(
						/* translators: 1: row number, 2: email address */
						__( 'Row %1$d: Failed to save participant: %2$s', 'fair-audience-experimental' ),
						$row_number,
						$email
					);
				}
			}

			fclose( $handle );

			return rest_ensure_response( $results );

		} catch ( \Exception $e ) {
			return new WP_Error(
				'import_failed',
				sprintf(
					/* translators: %s: error message */
					__( 'Import failed: %s', 'fair-audience-experimental' ),
					$e->getMessage()
				),
				array( 'status' => 500 )
			);
		}
	}

	/**
	 * Resolve duplicate participants by creating them with updated emails.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error Response object or error.
	 */
	public function resolve_duplicates( $request ) {
		$participants = $request->get_param( 'participants' );

		if ( empty( $participants ) ) {
			return new WP_Error(
				'no_participants',
				__( 'No participants provided.', 'fair-audience-experimental' ),
				array( 'status' => 400 )
			);
		}

		// Get filename for resolution records.
		$filename = $request->get_param( 'filename' );
		if ( empty( $filename ) ) {
			$filename = 'unknown';
		}

		// Get optional event_id parameter.
		$event_id = $request->get_param( 'event_id' );
		if ( ! empty( $event_id ) ) {
			$event_id = absint( $event_id );
			// Validate that the event exists.
			$event = get_post( $event_id );
			if ( ! $event || ! \FairEvents\Database\EventRepository::is_event( $event ) ) {
				return new WP_Error(
					'invalid_event',
					__( 'Invalid event ID provided.', 'fair-audience-experimental' ),
					array( 'status' => 400 )
				);
			}
		} else {
			$event_id = null;
		}

		$results = array(
			'imported'        => 0,
			'existing_linked' => 0,
			'skipped'         => 0,
			'errors'          => array(),
		);

		$resolution_repo = new ImportResolutionRepository();

		foreach ( $participants as $index => $participant_data ) {
			// Validate required fields (email is optional).
			if ( empty( $participant_data['name'] ) || empty( $participant_data['surname'] ) ) {
				$results['errors'][] = sprintf(
					/* translators: %d: participant index */
					__( 'Participant %d: Missing required fields (name or surname)', 'fair-audience-experimental' ),
					$index + 1
				);
				continue;
			}

			$name    = sanitize_text_field( $participant_data['name'] );
			$surname = sanitize_text_field( $participant_data['surname'] );
			$email   = isset( $participant_data['email'] ) ? sanitize_email( $participant_data['email'] ) : '';

			// Extract resolution metadata from frontend.
			$original_email    = isset( $participant_data['original_email'] ) ? sanitize_email( $participant_data['original_email'] ) : $email;
			$row_number        = isset( $participant_data['row_number'] ) ? absint( $participant_data['row_number'] ) : 0;
			$resolution_action = isset( $participant_data['resolution_action'] ) ? sanitize_text_field( $participant_data['resolution_action'] ) : 'edit';

			// Validate email format if provided.
			if ( ! empty( $email ) && ! is_email( $email ) ) {
				$results['errors'][] = sprintf(
					/* translators: 1: participant index, 2: email address */
					__( 'Participant %1$d: Invalid email format: %2$s', 'fair-audience-experimental' ),
					$index + 1,
					$email
				);
				continue;
			}

			// Check if participant already exists (only if email is provided).
			$existing = ! empty( $email ) ? $this->repository->get_by_email( $email ) : null;
			if ( $existing ) {
				// Don't create new participant, but link existing to event.
				if ( $event_id ) {
					$link_result = $this->event_participant_repository->add_participant_to_event(
						$event_id,
						$existing->id,
						'signed_up',
						0,
						'independent'
					);
					// Only count if relationship was actually created.
					if ( false !== $link_result ) {
						++$results['existing_linked'];
					}
				} else {
					++$results['skipped'];
				}

				// Save resolution record for existing participant.
				$resolution_repo->create(
					array(
						'filename'          => $filename,
						'original_email'    => $original_email,
						'import_row_number' => $row_number,
						'resolved_name'     => $name,
						'resolved_surname'  => $surname,
						'resolved_email'    => $email,
						'resolution_action' => $resolution_action,
						'participant_id'    => $existing->id,
					)
				);

				continue;
			}

			// Create new participant.
			$participant = new Participant();
			$participant->populate(
				array(
					'name'          => $name,
					'surname'       => $surname,
					'email'         => $email,
					'instagram'     => '',
					'email_profile' => 'minimal',
				)
			);

			if ( $participant->save() ) {
				++$results['imported'];

				// If event_id is provided, associate participant with event.
				if ( $event_id ) {
					$link_result = $this->event_participant_repository->add_participant_to_event(
						$event_id,
						$participant->id,
						'signed_up',
						0,
						'independent'
					);
					// Log error if linking fails for a newly created participant.
					if ( ! $link_result ) {
						$results['errors'][] = sprintf(
							/* translators: 1: participant index, 2: name and surname */
							__( 'Participant %1$d: Failed to link to event: %2$s', 'fair-audience-experimental' ),
							$index + 1,
							$name . ' ' . $surname
						);
					}
				}

				// Save resolution record for new participant.
				$resolution_repo->create(
					array(
						'filename'          => $filename,
						'original_email'    => $original_email,
						'import_row_number' => $row_number,
						'resolved_name'     => $name,
						'resolved_surname'  => $surname,
						'resolved_email'    => $email,
						'resolution_action' => $resolution_action,
						'participant_id'    => $participant->id,
					)
				);
			} else {
				$results['errors'][] = sprintf(
					/* translators: 1: participant index, 2: name and surname */
					__( 'Participant %1$d: Failed to save participant: %2$s', 'fair-audience-experimental' ),
					$index + 1,
					$name . ' ' . $surname
				);
			}
		}

		return rest_ensure_response( $results );
	}

	/**
	 * Whether Fair Audience can create profiles together with the log entry of
	 * their mailing consent.
	 *
	 * @return bool
	 */
	private static function can_log_consent(): bool {
		return class_exists( MailingRequests::class ) && method_exists( MailingRequests::class, 'create_profile' );
	}

	/**
	 * Refusal of an import that could not log mailing consent.
	 *
	 * @return WP_Error
	 */
	private static function outdated_fair_audience(): WP_Error {
		return new WP_Error(
			'fair_audience_outdated',
			__( 'Nothing was imported. Update Fair Audience to its latest version, so that mailing consent is recorded, and import the file again.', 'fair-audience-experimental' ),
			array( 'status' => 503 )
		);
	}

	/**
	 * Check permissions for import.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return bool True if user has permission.
	 */
	public function import_permissions_check( $request ) {
		return current_user_can( 'manage_options' );
	}
}
