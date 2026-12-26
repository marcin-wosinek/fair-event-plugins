<?php
/**
 * Raised when a write would change an archived budget, or a transfer that
 * settles a cash sale.
 *
 * @package FairFinance
 */

namespace FairFinance\Services;

use WP_Error;

defined( 'WPINC' ) || die;

/**
 * Carries the refusal out of a database transaction its catcher rolls back.
 */
class ArchivedBudgetException extends \RuntimeException {
	/**
	 * The refusal to return to the caller.
	 *
	 * @var WP_Error
	 */
	private $error;

	/**
	 * Wrap a refusal.
	 *
	 * @param WP_Error $error Refusal.
	 */
	public function __construct( WP_Error $error ) {
		parent::__construct( 'Archived budget.' );
		$this->error = $error;
	}

	/**
	 * The refusal.
	 *
	 * @return WP_Error
	 */
	public function error() {
		return $this->error;
	}
}
