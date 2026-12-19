<?php
/**
 * REST API controller for marketing tasks.
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\API;

use FairEventsExperimental\Models\MarketingTaskRepository;
use FairEventsExperimental\Models\TeamMemberRepository;
use FairEventsExperimental\Services\MarketingPublications;
use FairEventsExperimental\Services\MarketingTaskItems;
use FairEventsExperimental\Services\MarketingTasks;
use WP_Error;
use WP_REST_Controller;
use WP_REST_Request;
use WP_REST_Response;
use WP_REST_Server;

defined( 'WPINC' ) || die;

/**
 * Marketing tasks (#2605): dated, sitewide tasks, each assigned to one team
 * member profile linked to a WordPress account.
 *
 * Organizer routes, `manage_options`:
 *
 * - `GET`, `POST /fair-events/v1/marketing-tasks` — list by due date and
 *   create a task.
 * - `GET`, `PUT`/`PATCH /fair-events/v1/marketing-tasks/{id}` — read a
 *   task and change its fields or assignee in one write.
 * - `GET /fair-events/v1/marketing-tasks/assignees` — team members, each
 *   marked assignable when linked to an existing account.
 * - `GET /fair-events/v1/marketing-tasks/items` — Ready to publish items to
 *   attach (#2746).
 * - `PUT /fair-events/v1/marketing-tasks/{id}/completion` — mark a task
 *   without an item as done or not done.
 *
 * Assignee routes, any signed-in account:
 *
 * - `GET /fair-events/v1/my-marketing-tasks` — the tasks of the account's
 *   profile, by due date, with today's date in the site's time zone.
 * - `GET /fair-events/v1/my-marketing-tasks/{id}` — one of them. Someone
 *   else's task is the same 404 as a missing one. With an attached item it
 *   carries the assigned version's files and text, and nothing else of the
 *   marketing work.
 * - `PUT /fair-events/v1/my-marketing-tasks/{id}/completion` — as above.
 * - `POST /fair-events/v1/my-marketing-tasks/{id}/publications` — record
 *   that the assigned version was published. The task is done while such a
 *   record matches its version and intended channel.
 *
 * The account is mapped to its profile on every request
 * ({@see MarketingTasks}). Saving or reassigning a task only writes the
 * task row: nothing is sent or published. Registered only while
 * marketing tasks are available, so the routes answer 404 `rest_no_route`
 * otherwise.
 */
class MarketingTasksController extends WP_REST_Controller {

	/**
	 * Namespace for the REST API.
	 *
	 * @var string
	 */
	protected $namespace = 'fair-events/v1';

	/**
	 * Route base.
	 *
	 * @var string
	 */
	protected $rest_base = 'marketing-tasks';

	/**
	 * Assignee route base.
	 */
	private const MINE_BASE = 'my-marketing-tasks';

	/**
	 * Task storage.
	 *
	 * @var MarketingTaskRepository
	 */
	private $repository;

	/**
	 * Team member storage.
	 *
	 * @var TeamMemberRepository
	 */
	private $team;

	/**
	 * Access rules.
	 *
	 * @var MarketingTasks
	 */
	private $service;

	/**
	 * Items of tasks.
	 *
	 * @var MarketingTaskItems
	 */
	private $items;

	/**
	 * Publication records.
	 *
	 * @var MarketingPublications
	 */
	private $publications;

	/**
	 * Constructor.
	 */
	public function __construct() {
		$this->repository   = new MarketingTaskRepository();
		$this->team         = new TeamMemberRepository();
		$this->service      = new MarketingTasks( $this->repository, $this->team );
		$this->items        = new MarketingTaskItems();
		$this->publications = new MarketingPublications();
	}

	/**
	 * Register the routes.
	 *
	 * @return void
	 */
	public function register_routes() {
		$id_args = array(
			'id' => array(
				'description' => __( 'Marketing task.', 'fair-events-experimental' ),
				'type'        => 'integer',
			),
		);

		register_rest_route(
			$this->namespace,
			'/' . $this->rest_base,
			array(
				array(
					'methods'             => WP_REST_Server::READABLE,
					'callback'            => array( $this, 'get_items' ),
					'permission_callback' => array( $this, 'organizer_permissions_check' ),
				),
				array(
					'methods'             => WP_REST_Server::CREATABLE,
					'callback'            => array( $this, 'create_item' ),
					'permission_callback' => array( $this, 'organizer_permissions_check' ),
					'args'                => $this->task_args(),
				),
			)
		);

		register_rest_route(
			$this->namespace,
			'/' . $this->rest_base . '/assignees',
			array(
				array(
					'methods'             => WP_REST_Server::READABLE,
					'callback'            => array( $this, 'get_assignees' ),
					'permission_callback' => array( $this, 'organizer_permissions_check' ),
				),
			)
		);

		register_rest_route(
			$this->namespace,
			'/' . $this->rest_base . '/items',
			array(
				array(
					'methods'             => WP_REST_Server::READABLE,
					'callback'            => array( $this, 'get_assignable_items' ),
					'permission_callback' => array( $this, 'organizer_permissions_check' ),
				),
			)
		);

		$completion_args = array(
			'completed' => array(
				'description' => __( 'Whether the task is done.', 'fair-events-experimental' ),
				'type'        => 'boolean',
				'required'    => true,
			),
		);
		register_rest_route(
			$this->namespace,
			'/' . $this->rest_base . '/(?P<id>\d+)/completion',
			array(
				'args' => $id_args,
				array(
					'methods'             => 'PUT',
					'callback'            => array( $this, 'complete_item' ),
					'permission_callback' => array( $this, 'organizer_permissions_check' ),
					'args'                => $completion_args,
				),
			)
		);
		register_rest_route(
			$this->namespace,
			'/' . self::MINE_BASE . '/(?P<id>\d+)/completion',
			array(
				'args' => $id_args,
				array(
					'methods'             => 'PUT',
					'callback'            => array( $this, 'complete_my_item' ),
					'permission_callback' => array( $this, 'assignee_permissions_check' ),
					'args'                => $completion_args,
				),
			)
		);
		register_rest_route(
			$this->namespace,
			'/' . self::MINE_BASE . '/(?P<id>\d+)/publications',
			array(
				'args' => $id_args,
				array(
					'methods'             => WP_REST_Server::CREATABLE,
					'callback'            => array( $this, 'publish_my_item' ),
					'permission_callback' => array( $this, 'assignee_permissions_check' ),
					'args'                => array_merge(
						array_diff_key( MarketingPublicationsController::field_args(), array( 'published_by' => true ) ),
						array(
							'approval_id' => array(
								'description' => __( 'The assigned version, as shown to the assignee.', 'fair-events-experimental' ),
								'type'        => 'integer',
								'required'    => true,
							),
						)
					),
				),
			)
		);

		register_rest_route(
			$this->namespace,
			'/' . $this->rest_base . '/(?P<id>\d+)',
			array(
				'args' => $id_args,
				array(
					'methods'             => WP_REST_Server::READABLE,
					'callback'            => array( $this, 'get_item' ),
					'permission_callback' => array( $this, 'organizer_permissions_check' ),
				),
				array(
					'methods'             => WP_REST_Server::EDITABLE,
					'callback'            => array( $this, 'update_item' ),
					'permission_callback' => array( $this, 'organizer_permissions_check' ),
					'args'                => $this->task_args(),
				),
			)
		);

		register_rest_route(
			$this->namespace,
			'/' . self::MINE_BASE,
			array(
				array(
					'methods'             => WP_REST_Server::READABLE,
					'callback'            => array( $this, 'get_my_items' ),
					'permission_callback' => array( $this, 'assignee_permissions_check' ),
				),
			)
		);

		register_rest_route(
			$this->namespace,
			'/' . self::MINE_BASE . '/(?P<id>\d+)',
			array(
				'args' => $id_args,
				array(
					'methods'             => WP_REST_Server::READABLE,
					'callback'            => array( $this, 'get_my_item' ),
					'permission_callback' => array( $this, 'assignee_permissions_check' ),
				),
			)
		);
	}

	/**
	 * Task fields. Every field is checked in {@see self::validate()}, so a
	 * missing or blank one gets a message of its own.
	 *
	 * @return array
	 */
	private function task_args() {
		return array(
			'title'          => array(
				'description' => __( 'Task title.', 'fair-events-experimental' ),
				'type'        => 'string',
			),
			'instructions'   => array(
				'description' => __( 'What the assignee should do, as plain text; web addresses become links.', 'fair-events-experimental' ),
				'type'        => 'string',
			),
			'due_date'       => array(
				'description' => __( 'Due date, YYYY-MM-DD.', 'fair-events-experimental' ),
				'type'        => 'string',
			),
			'member_id'      => array(
				'description' => __( 'Team member responsible for the task.', 'fair-events-experimental' ),
				'type'        => 'integer',
			),
			'deliverable_id' => array(
				'description' => __( 'Ready to publish item to post, or null for a task with instructions only.', 'fair-events-experimental' ),
				'type'        => array( 'integer', 'null' ),
			),
			'approval_id'    => array(
				'description' => __( 'Approved version of the item; the current one when left out.', 'fair-events-experimental' ),
				'type'        => array( 'integer', 'null' ),
			),
			'channel'        => array(
				'description' => __( 'Where the item should be published, or empty for any channel.', 'fair-events-experimental' ),
				'type'        => array( 'string', 'null' ),
			),
		);
	}

	/**
	 * Organizer access: signed in with `manage_options`. Tasks are sitewide
	 * and belong to no event, so there is no per-event check.
	 *
	 * @return true|WP_Error
	 */
	public function organizer_permissions_check() {
		if ( ! is_user_logged_in() ) {
			return new WP_Error(
				'rest_forbidden',
				__( 'You must be logged in to manage marketing tasks.', 'fair-events-experimental' ),
				array( 'status' => 401 )
			);
		}
		if ( ! current_user_can( 'manage_options' ) ) {
			return new WP_Error(
				'rest_forbidden',
				__( 'You do not have permission to manage marketing tasks.', 'fair-events-experimental' ),
				array( 'status' => 403 )
			);
		}
		return true;
	}

	/**
	 * Assignee access: any signed-in account. Which tasks it sees is
	 * decided per task from its profile link.
	 *
	 * @return true|WP_Error
	 */
	public function assignee_permissions_check() {
		if ( ! is_user_logged_in() ) {
			return new WP_Error(
				'rest_forbidden',
				__( 'Log in to see your marketing tasks.', 'fair-events-experimental' ),
				array( 'status' => 401 )
			);
		}
		return true;
	}

	/**
	 * Every task, by due date.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response
	 */
	public function get_items( $request ) {
		$tasks = MarketingTaskRepository::is_installed() ? $this->repository->all() : array();
		$items = $this->items->summaries( $tasks );
		return self::uncached(
			array_map(
				function ( $task ) use ( $items ) {
					return $this->organizer_view( $task, false, $items[ $task['id'] ] );
				},
				$tasks
			)
		);
	}

	/**
	 * One task.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function get_item( $request ) {
		$task = $this->find( (int) $request['id'] );
		if ( is_wp_error( $task ) ) {
			return $task;
		}
		return self::uncached( $this->organizer_view( $task, true ) );
	}

	/**
	 * Create a task.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function create_item( $request ) {
		$data = $this->validate( $request, null );
		if ( is_wp_error( $data ) ) {
			return $data;
		}
		MarketingTaskRepository::maybe_install();
		$task = $this->repository->create( $data, get_current_user_id() );
		if ( ! $task ) {
			return self::save_failed();
		}
		return self::uncached( $this->organizer_view( $task, true ), 201 );
	}

	/**
	 * Change a task's fields or assignee in one write.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function update_item( $request ) {
		// The row lock keeps the assignment and completion as checked here
		// until the write.
		$task = MarketingPublications::transaction(
			function () use ( $request ) {
				$id = (int) $request['id'];
				if ( ! MarketingTaskRepository::is_installed() || ! $this->repository->lock( $id ) ) {
					return self::not_found();
				}
				$current = $this->find( $id );
				if ( is_wp_error( $current ) ) {
					return $current;
				}
				$data = $this->validate( $request, $current );
				if ( is_wp_error( $data ) ) {
					return $data;
				}
				$task = $this->repository->update( $id, $data );
				return $task ? $task : self::save_failed();
			}
		);
		return is_wp_error( $task ) ? $task : self::uncached( $this->organizer_view( $task, true ) );
	}

	/**
	 * Mark a task without an item as done or not done, as an organizer.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function complete_item( $request ) {
		$task = $this->set_completion(
			$request,
			function ( $id ) {
				return $this->find( $id );
			}
		);
		return is_wp_error( $task ) ? $task : self::uncached( $this->organizer_view( $task, true ) );
	}

	/**
	 * Mark one of the signed-in account's tasks as done or not done.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function complete_my_item( $request ) {
		$task = $this->set_completion( $request, array( $this, 'find_mine' ) );
		return is_wp_error( $task ) ? $task : self::uncached( $this->assignee_view( $task ) );
	}

	/**
	 * Record that the assigned version of a task's item was published, by
	 * its assignee. Posts nothing.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function publish_my_item( $request ) {
		$task = MarketingPublications::transaction(
			function () use ( $request ) {
				$id = (int) $request['id'];
				if ( ! MarketingTaskRepository::is_installed() ) {
					return self::not_found();
				}
				// Serializes double submissions and organizer changes; the
				// assignee is checked once the row is locked.
				$this->repository->lock( $id );
				$task = $this->find_mine( $id );
				if ( is_wp_error( $task ) ) {
					return $task;
				}
				if ( ! $task['deliverable_id'] || $task['approval_id'] !== (int) $request['approval_id'] ) {
					return self::conflict( 'rest_marketing_task_changed', __( 'An organizer changed this task after you opened it, so nothing was recorded. Reload the page to see the current version.', 'fair-events-experimental' ) );
				}
				if ( $task['completed'] ) {
					return self::conflict( 'rest_marketing_task_completed', __( 'This task is already done. Reload the page to see its publication.', 'fair-events-experimental' ) );
				}
				if ( ! MarketingTaskItems::available() ) {
					return self::conflict( 'rest_marketing_task_item_unavailable', __( 'Marketing items are turned off on this site, so nothing was recorded. Ask an organizer.', 'fair-events-experimental' ) );
				}

				$fields = MarketingPublications::check_fields(
					array(
						'channel'      => $request['channel'],
						'published_on' => $request['published_on'],
						'published_by' => $this->viewer_name( $task ),
						'url'          => $request['url'],
					)
				);
				if ( is_wp_error( $fields ) ) {
					return $fields;
				}
				$record = $this->publications->record_for_task( $task, $fields, get_current_user_id() );
				return is_wp_error( $record ) ? $record : $this->find_mine( $id );
			}
		);
		return is_wp_error( $task ) ? $task : self::uncached( $this->assignee_view( $task ), 201 );
	}

	/**
	 * Ready to publish items to attach to a task.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response
	 */
	public function get_assignable_items( $request ) {
		return self::uncached(
			array(
				'available' => MarketingTaskItems::available(),
				'items'     => $this->items->options(),
			)
		);
	}

	/**
	 * Change the completion of a task without an item, under its row lock.
	 *
	 * @param WP_REST_Request $request Request with `completed`.
	 * @param callable        $find    Loads the task by ID, or returns an error.
	 * @return array|WP_Error The task.
	 */
	private function set_completion( $request, callable $find ) {
		return MarketingPublications::transaction(
			function () use ( $request, $find ) {
				$id = (int) $request['id'];
				if ( ! MarketingTaskRepository::is_installed() ) {
					return self::not_found();
				}
				$this->repository->lock( $id );
				$task = $find( $id );
				if ( is_wp_error( $task ) ) {
					return $task;
				}
				if ( $task['deliverable_id'] ) {
					return self::conflict( 'rest_marketing_task_needs_publication', __( 'This task is done once its item is recorded as published, so it cannot be changed by hand.', 'fair-events-experimental' ) );
				}
				$completed = (bool) $request['completed'];
				if ( $completed === $task['completed'] ) {
					return $task;
				}
				$task = $this->repository->set_completed( $id, $completed );
				return $task ? $task : self::save_failed();
			}
		);
	}

	/**
	 * One of the signed-in account's tasks, or the 404 of a missing one.
	 *
	 * @param int $id Task ID.
	 * @return array|WP_Error
	 */
	private function find_mine( $id ) {
		$task = $this->service->viewer_task( $id );
		return $task ? $task : self::not_found();
	}

	/**
	 * The assignee's name, as kept on a publication record.
	 *
	 * @param array $task Task of the signed-in account.
	 * @return string
	 */
	private function viewer_name( array $task ) {
		$name = trim( $task['member']['name'] . ' ' . $task['member']['surname'] );
		return mb_substr( '' !== $name ? $name : (string) wp_get_current_user()->display_name, 0, MarketingPublications::PUBLISHER_MAX_LENGTH );
	}

	/**
	 * Team members to choose an assignee from, by name.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response
	 */
	public function get_assignees( $request ) {
		$members = TeamMemberRepository::is_installed() ? $this->team->all() : array();
		return self::uncached(
			array_map(
				static function ( $member ) {
					return array(
						'id'         => (int) $member['id'],
						'name'       => (string) $member['name'],
						'surname'    => (string) $member['surname'],
						'assignable' => MarketingTasks::is_assignable( $member ),
					);
				},
				$members
			)
		);
	}

	/**
	 * The signed-in account's tasks, by due date.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response
	 */
	public function get_my_items( $request ) {
		$profile = $this->service->viewer_profile();
		return self::uncached(
			array(
				'today'  => MarketingTasks::today(),
				'linked' => null !== $profile,
				'tasks'  => array_map(
					static function ( $task ) {
						return array(
							'id'        => (int) $task['id'],
							'title'     => (string) $task['title'],
							'due_date'  => (string) $task['due_date'],
							'completed' => (bool) $task['completed'],
						);
					},
					$this->service->viewer_tasks()
				),
			)
		);
	}

	/**
	 * One of the signed-in account's tasks.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function get_my_item( $request ) {
		$task = $this->find_mine( (int) $request['id'] );
		return is_wp_error( $task ) ? $task : self::uncached( $this->assignee_view( $task ) );
	}

	/**
	 * A task as its assignee sees it.
	 *
	 * @param array $task Normalized task.
	 * @return array
	 */
	private function assignee_view( array $task ) {
		return array(
			'id'           => (int) $task['id'],
			'title'        => (string) $task['title'],
			'instructions' => (string) $task['instructions'],
			'due_date'     => (string) $task['due_date'],
			'today'        => MarketingTasks::today(),
			'completed'    => (bool) $task['completed'],
			'channel'      => (string) $task['channel'],
			'item'         => $this->items->assignee_view( $task ),
			'publications' => $this->publications->for_task( $task['id'] ),
		);
	}

	/**
	 * A task, or a 404.
	 *
	 * @param int $id Task ID.
	 * @return array|WP_Error
	 */
	private function find( $id ) {
		$task = MarketingTaskRepository::is_installed() ? $this->repository->find( $id ) : null;
		return $task ? $task : self::not_found();
	}

	/**
	 * Check and normalize the task fields. On update, omitted fields keep
	 * their stored value; an unchanged assignee must still be assignable.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @param array|null      $current Stored task, null when creating.
	 * @return array|WP_Error `{ title, instructions, due_date, member_id, deliverable_id, approval_id, item_label, channel }`.
	 */
	private function validate( WP_REST_Request $request, $current ) {
		$params = $request->get_params();
		$value  = static function ( $key ) use ( $params, $current ) {
			if ( array_key_exists( $key, $params ) && null !== $params[ $key ] ) {
				return $params[ $key ];
			}
			return null === $current ? null : $current[ $key ];
		};

		$errors = array();

		$title = self::plain_text( $value( 'title' ), false );
		if ( '' === $title ) {
			$errors['title'] = __( 'Enter a title for the task.', 'fair-events-experimental' );
		} elseif ( mb_strlen( $title ) > MarketingTaskRepository::TITLE_MAX_LENGTH ) {
			$errors['title'] = sprintf(
				/* translators: %d: maximum number of characters */
				__( 'Shorten the title to %d characters or fewer.', 'fair-events-experimental' ),
				MarketingTaskRepository::TITLE_MAX_LENGTH
			);
		}

		$instructions = self::plain_text( $value( 'instructions' ), true );
		if ( '' === $instructions ) {
			$errors['instructions'] = __( 'Enter instructions, so the assignee knows what to do.', 'fair-events-experimental' );
		} elseif ( mb_strlen( $instructions ) > MarketingTaskRepository::INSTRUCTIONS_MAX_LENGTH ) {
			$errors['instructions'] = sprintf(
				/* translators: %d: maximum number of characters */
				__( 'Shorten the instructions to %d characters or fewer.', 'fair-events-experimental' ),
				MarketingTaskRepository::INSTRUCTIONS_MAX_LENGTH
			);
		}

		$due_date = is_scalar( $value( 'due_date' ) ) ? trim( (string) $value( 'due_date' ) ) : '';
		if ( ! self::is_calendar_date( $due_date ) ) {
			$errors['due_date'] = __( 'Choose a due date.', 'fair-events-experimental' );
		}

		$member_id = $value( 'member_id' );
		$member_id = is_numeric( $member_id ) ? (int) $member_id : 0;
		if ( $member_id <= 0 ) {
			$errors['member_id'] = __( 'Choose the team member responsible for the task.', 'fair-events-experimental' );
		} else {
			$member = TeamMemberRepository::is_installed() ? $this->team->find( $member_id ) : null;
			if ( ! $member ) {
				$errors['member_id'] = __( 'This team member no longer exists. Choose another one.', 'fair-events-experimental' );
			} elseif ( ! MarketingTasks::is_assignable( $member ) ) {
				$errors['member_id'] = __( 'This team member has no linked WordPress account, so they could not sign in to see the task. Link an account in Team members, or choose another team member.', 'fair-events-experimental' );
			}
		}

		$assignment = $this->assignment( $params, $current );
		if ( is_wp_error( $assignment ) ) {
			$errors[ $assignment->get_error_code() ] = $assignment->get_error_message();
		}

		if ( $errors ) {
			return new WP_Error(
				'rest_invalid_param',
				sprintf(
					/* translators: %s: comma-separated list of invalid field names */
					__( 'Invalid parameter(s): %s', 'fair-events-experimental' ),
					implode( ', ', array_keys( $errors ) )
				),
				array(
					'status' => 400,
					'params' => $errors,
				)
			);
		}

		return array_merge(
			$assignment,
			array(
				'title'        => $title,
				'instructions' => $instructions,
				'due_date'     => $due_date,
				'member_id'    => $member_id,
			)
		);
	}

	/**
	 * Check the submitted item, version and channel. Omitted fields keep
	 * their stored value. An unchanged assignment is kept as it is, also
	 * while its item is unavailable or has a newer version; the assignment
	 * of a done task cannot change.
	 *
	 * @param array      $params  Submitted fields.
	 * @param array|null $current Stored task, null when creating.
	 * @return array|WP_Error `{ deliverable_id, approval_id, item_label, channel }`, or an error whose code is the field.
	 */
	private function assignment( array $params, $current ) {
		$stored = array(
			'deliverable_id' => $current['deliverable_id'] ?? null,
			'approval_id'    => $current['approval_id'] ?? null,
			'item_label'     => $current['item_label'] ?? '',
			'channel'        => $current['channel'] ?? '',
		);
		$next   = $stored;

		if ( array_key_exists( 'deliverable_id', $params ) ) {
			$next['deliverable_id'] = (int) $params['deliverable_id'] > 0 ? (int) $params['deliverable_id'] : null;
		}
		$same_item = $next['deliverable_id'] === $stored['deliverable_id'];
		if ( ! $same_item ) {
			$next['approval_id'] = null;
		}
		if ( ! empty( $params['approval_id'] ) ) {
			$next['approval_id'] = (int) $params['approval_id'];
		}
		if ( array_key_exists( 'channel', $params ) ) {
			$next['channel'] = (string) $params['channel'];
		}
		if ( ! $next['deliverable_id'] ) {
			$next = array(
				'deliverable_id' => null,
				'approval_id'    => null,
				'item_label'     => '',
				'channel'        => '',
			);
		}

		if ( $next === $stored ) {
			return $stored;
		}
		if ( ! empty( $current['completed'] ) ) {
			return new WP_Error(
				'deliverable_id',
				$stored['deliverable_id']
					? __( 'This task is done, so its item and channel stay as they were. Correct or remove its publication record first.', 'fair-events-experimental' )
					: __( 'This task is done. Mark it as not done before attaching an item.', 'fair-events-experimental' )
			);
		}
		if ( '' !== $next['channel'] && ! in_array( $next['channel'], MarketingPublications::CHANNELS, true ) ) {
			return new WP_Error( 'channel', __( 'Choose a channel from the list, or any channel.', 'fair-events-experimental' ) );
		}
		if ( ! $next['deliverable_id'] || ( $same_item && $next['approval_id'] === $stored['approval_id'] ) ) {
			return $next;
		}

		$resolved = $this->items->resolve( $next['deliverable_id'], $next['approval_id'] );
		return is_array( $resolved ) ? array_merge( $next, $resolved ) : new WP_Error( 'deliverable_id', $resolved );
	}

	/**
	 * Plain text as typed: valid UTF-8 without control characters, line
	 * breaks normalized (or folded into spaces for a single line), trimmed.
	 * Web addresses are kept intact, `%` escapes included; every view
	 * escapes the text when it shows it.
	 *
	 * @param mixed $value     Raw value.
	 * @param bool  $multiline Keep line breaks.
	 * @return string
	 */
	private static function plain_text( $value, $multiline ) {
		if ( ! is_scalar( $value ) ) {
			return '';
		}
		$text = wp_check_invalid_utf8( (string) $value, true );
		$text = str_replace( array( "\r\n", "\r" ), "\n", $text );
		if ( ! $multiline ) {
			$text = str_replace( array( "\n", "\t" ), ' ', $text );
		}
		$text = (string) preg_replace( '/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/u', '', $text );
		return trim( $text );
	}

	/**
	 * Whether a value is an existing calendar date, `YYYY-MM-DD`.
	 *
	 * @param string $value Candidate.
	 * @return bool
	 */
	private static function is_calendar_date( $value ) {
		if ( ! preg_match( '/^(\d{4})-(\d{2})-(\d{2})$/', $value, $parts ) ) {
			return false;
		}
		return checkdate( (int) $parts[2], (int) $parts[3], (int) $parts[1] );
	}

	/**
	 * A task as the organizer sees it.
	 *
	 * @param array      $task              Normalized task.
	 * @param bool       $with_instructions Include the instructions.
	 * @param array|null $item              The item's summary, when already loaded for a list.
	 * @return array
	 */
	private function organizer_view( array $task, $with_instructions, $item = null ) {
		$item   = $item || ! $task['deliverable_id'] ? $item : $this->items->summaries( array( $task ) )[ $task['id'] ];
		$member = $task['member'];
		$view   = array(
			'id'                 => (int) $task['id'],
			'title'              => (string) $task['title'],
			'due_date'           => (string) $task['due_date'],
			'member_id'          => (int) $task['member_id'],
			'assignee'           => null === $member ? null : array(
				'id'      => (int) $member['id'],
				'name'    => (string) $member['name'],
				'surname' => (string) $member['surname'],
			),
			'needs_reassignment' => ! MarketingTasks::is_assignable( $member ),
			'completed'          => (bool) $task['completed'],
			'channel'            => (string) $task['channel'],
			'item'               => $item,
		);
		if ( $with_instructions ) {
			$view['instructions'] = (string) $task['instructions'];
		}
		return $view;
	}

	/**
	 * The 404 of a missing task, also answered for someone else's task.
	 *
	 * @return WP_Error
	 */
	private static function not_found() {
		return new WP_Error(
			'rest_marketing_task_not_found',
			__( 'Marketing task not found.', 'fair-events-experimental' ),
			array( 'status' => 404 )
		);
	}

	/**
	 * A request that no longer fits the task's state.
	 *
	 * @param string $code    Code.
	 * @param string $message Message.
	 * @return WP_Error
	 */
	private static function conflict( $code, $message ) {
		return new WP_Error( $code, $message, array( 'status' => 409 ) );
	}

	/**
	 * A failed write.
	 *
	 * @return WP_Error
	 */
	private static function save_failed() {
		return new WP_Error(
			'rest_marketing_task_save_failed',
			__( 'The task could not be saved. Try again.', 'fair-events-experimental' ),
			array( 'status' => 500 )
		);
	}

	/**
	 * A response that is never cached.
	 *
	 * @param array $body   Body.
	 * @param int   $status Status.
	 * @return WP_REST_Response
	 */
	private static function uncached( array $body, $status = 200 ) {
		$response = new WP_REST_Response( $body, $status );
		foreach ( wp_get_nocache_headers() as $name => $value ) {
			if ( $value ) {
				$response->header( $name, $value );
			}
		}
		$response->header( 'Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0, private' );
		return $response;
	}
}
