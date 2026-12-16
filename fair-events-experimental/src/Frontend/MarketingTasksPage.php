<?php
/**
 * Private "My Marketing Tasks" page.
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\Frontend;

defined( 'WPINC' ) || die;

use FairEventsExperimental\Services\MarketingTasks;

/**
 * Serves the bookmarkable assignee pages of marketing tasks (#2605):
 *
 * - `?fair_marketing_tasks=mine` — the signed-in account's tasks, grouped
 *   by due date.
 * - `?fair_marketing_tasks={task_id}` — one of them, with its
 *   instructions and links.
 *
 * Visitors who are not logged in are sent to the login screen and come
 * back to the requested address. A task assigned to someone else answers
 * the same 404 as a missing one; while marketing tasks are unavailable,
 * both addresses answer the theme's 404. The data itself is served by
 * {@see \FairEventsExperimental\API\MarketingTasksController}, which checks
 * the assignment again on every request. Pages are `noindex`, never
 * cached, and send no referrer.
 */
class MarketingTasksPage {

	/**
	 * Query variable: `mine`, or a task ID.
	 *
	 * @var string
	 */
	const QUERY_VAR = 'fair_marketing_tasks';

	/**
	 * Query variable value of the task list.
	 *
	 * @var string
	 */
	const MINE = 'mine';

	/**
	 * Script and style handle.
	 *
	 * @var string
	 */
	const HANDLE = 'fair-events-experimental-marketing-tasks';

	/**
	 * Initialize hooks, with every bundle state.
	 *
	 * @return void
	 */
	public static function init() {
		add_filter( 'query_vars', array( __CLASS__, 'add_query_vars' ) );
		add_action( 'template_redirect', array( __CLASS__, 'handle_request' ), 1 );
	}

	/**
	 * Address of the signed-in account's task list.
	 *
	 * @return string
	 */
	public static function url() {
		return add_query_arg( self::QUERY_VAR, self::MINE, home_url( '/' ) );
	}

	/**
	 * Address of one task.
	 *
	 * @param int $task_id Task ID.
	 * @return string
	 */
	public static function task_url( $task_id ) {
		return add_query_arg( self::QUERY_VAR, absint( $task_id ), home_url( '/' ) );
	}

	/**
	 * Register the query variable.
	 *
	 * @param array $vars Query variables.
	 * @return array
	 */
	public static function add_query_vars( $vars ) {
		$vars[] = self::QUERY_VAR;
		return $vars;
	}

	/**
	 * Render a page or a 404.
	 *
	 * @return void
	 */
	public static function handle_request() {
		$raw = (string) get_query_var( self::QUERY_VAR );
		if ( '' === $raw ) {
			return;
		}

		ReviewPageShell::prevent_caching();

		$is_list = self::MINE === $raw;
		if ( ! MarketingTasks::available() || ( ! $is_list && ! ctype_digit( $raw ) ) ) {
			ReviewPageShell::not_found();
			return;
		}

		if ( ! is_user_logged_in() ) {
			auth_redirect();
			exit;
		}

		$task = $is_list ? null : ( new MarketingTasks() )->viewer_task( absint( $raw ) );
		if ( ! $is_list && ! $task ) {
			ReviewPageShell::not_found();
			return;
		}

		ReviewPageShell::render(
			array(
				'block'          => 'fair-marketing-tasks',
				'handle'         => self::HANDLE,
				'build'          => 'marketing-tasks',
				'heading'        => __( 'My Marketing Tasks', 'fair-events-experimental' ),
				'no_js'          => __( 'Turn on JavaScript to see your marketing tasks.', 'fair-events-experimental' ),
				'app_attributes' => array(
					'data-task-id'  => $task ? (int) $task['id'] : 0,
					'data-list-url' => self::url(),
				),
			)
		);
		exit;
	}
}
