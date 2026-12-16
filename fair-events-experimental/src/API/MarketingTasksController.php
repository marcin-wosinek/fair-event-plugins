<?php
/**
 * REST API controller for marketing tasks.
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\API;

use FairEventsExperimental\Models\MarketingTaskRepository;
use FairEventsExperimental\Models\TeamMemberRepository;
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
 *
 * Assignee routes, any signed-in account:
 *
 * - `GET /fair-events/v1/my-marketing-tasks` — the tasks of the account's
 *   profile, by due date, with today's date in the site's time zone.
 * - `GET /fair-events/v1/my-marketing-tasks/{id}` — one of them. Someone
 *   else's task is the same 404 as a missing one.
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
	 * Constructor.
	 */
	public function __construct() {
		$this->repository = new MarketingTaskRepository();
		$this->team       = new TeamMemberRepository();
		$this->service    = new MarketingTasks( $this->repository, $this->team );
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
			'title'        => array(
				'description' => __( 'Task title.', 'fair-events-experimental' ),
				'type'        => 'string',
			),
			'instructions' => array(
				'description' => __( 'What the assignee should do, as plain text; web addresses become links.', 'fair-events-experimental' ),
				'type'        => 'string',
			),
			'due_date'     => array(
				'description' => __( 'Due date, YYYY-MM-DD.', 'fair-events-experimental' ),
				'type'        => 'string',
			),
			'member_id'    => array(
				'description' => __( 'Team member responsible for the task.', 'fair-events-experimental' ),
				'type'        => 'integer',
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
		return self::uncached(
			array_map(
				function ( $task ) {
					return $this->organizer_view( $task, false );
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
		$current = $this->find( (int) $request['id'] );
		if ( is_wp_error( $current ) ) {
			return $current;
		}
		$data = $this->validate( $request, $current );
		if ( is_wp_error( $data ) ) {
			return $data;
		}
		$task = $this->repository->update( (int) $current['id'], $data );
		if ( ! $task ) {
			return self::save_failed();
		}
		return self::uncached( $this->organizer_view( $task, true ) );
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
							'id'       => (int) $task['id'],
							'title'    => (string) $task['title'],
							'due_date' => (string) $task['due_date'],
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
		$task = $this->service->viewer_task( (int) $request['id'] );
		if ( ! $task ) {
			return self::not_found();
		}
		return self::uncached(
			array(
				'id'           => (int) $task['id'],
				'title'        => (string) $task['title'],
				'instructions' => (string) $task['instructions'],
				'due_date'     => (string) $task['due_date'],
				'today'        => MarketingTasks::today(),
			)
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
	 * @return array|WP_Error `{ title, instructions, due_date, member_id }`.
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

		return array(
			'title'        => $title,
			'instructions' => $instructions,
			'due_date'     => $due_date,
			'member_id'    => $member_id,
		);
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
	 * @param array $task              Normalized task.
	 * @param bool  $with_instructions Include the instructions.
	 * @return array
	 */
	private function organizer_view( array $task, $with_instructions ) {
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
