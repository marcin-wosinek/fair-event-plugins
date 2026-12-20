<?php
/**
 * WP-CLI commands for daily payment reports on hold
 *
 * @package FairPaymentsConnector
 */

namespace FairPaymentsConnector\CLI;

use FairPaymentsConnector\Services\NotificationQueue;

defined( 'WPINC' ) || die;

/**
 * Reviews daily payment reports whose delivery could not be confirmed.
 *
 * Such a report is never sent again automatically, because it may have
 * arrived. Check the mailbox or Telegram chat, then `retry` or `mark-sent` it.
 */
class ReportsCommand {

	/**
	 * Lists the reports on hold.
	 *
	 * ## EXAMPLES
	 *
	 *     wp fair-payments-connector reports list
	 *
	 * @subcommand list
	 *
	 * @return void
	 */
	public function list_held() {
		\WP_CLI\Utils\format_items(
			'table',
			( new NotificationQueue() )->held_reports(),
			array( 'report', 'message', 'channel', 'destination', 'claimed_at', 'last_error' )
		);
	}

	/**
	 * Sends a held report again at the next check, because it never arrived.
	 *
	 * ## OPTIONS
	 *
	 * <report>
	 * : Report identifier from `reports list`.
	 *
	 * @param string[] $args Positional arguments.
	 * @return void
	 */
	public function retry( $args ) {
		if ( ! ( new NotificationQueue() )->retry_held( (string) $args[0] ) ) {
			\WP_CLI::error( 'No report on hold has this identifier.' );
		}
		\WP_CLI::success( 'The report is queued again.' );
	}

	/**
	 * Closes a held report without sending it, because it did arrive.
	 *
	 * ## OPTIONS
	 *
	 * <report>
	 * : Report identifier from `reports list`.
	 *
	 * @subcommand mark-sent
	 *
	 * @param string[] $args Positional arguments.
	 * @return void
	 */
	public function mark_sent( $args ) {
		if ( ! ( new NotificationQueue() )->confirm_held( (string) $args[0], gmdate( 'Y-m-d H:i:s' ) ) ) {
			\WP_CLI::error( 'No report on hold has this identifier.' );
		}
		\WP_CLI::success( 'The report is marked as sent.' );
	}
}
