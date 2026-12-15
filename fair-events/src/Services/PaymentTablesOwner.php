<?php
/**
 * Who creates and upgrades the shared payment tables on this site.
 *
 * @package FairEvents
 */

namespace FairEvents\Services;

defined( 'WPINC' ) || die;

/**
 * Fair Events upgrades the shared payment tables only while Fair Payments
 * Connector is not loaded on this site (#2750).
 *
 * The Connector defines FAIR_PAYMENTS_CONNECTOR_PLUGIN_DIR when its main
 * file loads, in every released version, so the check works in any load
 * order and needs nothing from older Connectors. While the Connector is
 * active it creates and upgrades the tables itself, and Fair Events
 * creates and changes nothing. On multisite the constant, the tables and
 * the marker are all per site, so each site has its own owner.
 */
class PaymentTablesOwner {

	/**
	 * Whether Fair Events owns the shared payment tables on this site.
	 *
	 * @return bool
	 */
	public static function owns_tables() {
		return ! defined( 'FAIR_PAYMENTS_CONNECTOR_PLUGIN_DIR' );
	}

	/**
	 * Create or upgrade the shared payment tables when Fair Events owns them.
	 *
	 * Runs on every plugins_loaded, after the shared library is selected,
	 * so activation, plugin updates, network activation and new subsites
	 * are all covered on the site's next request. A current site costs one
	 * preloaded option read. A failed or concurrent upgrade is retried on
	 * a later request.
	 *
	 * @return void
	 */
	public static function maybe_upgrade() {
		if ( ! self::owns_tables() || ! class_exists( '\FairEventsShared\Payments\PaymentSchema' ) ) {
			return;
		}

		if ( ! \FairEventsShared\Payments\PaymentSchema::is_current() ) {
			\FairEventsShared\Payments\PaymentSchema::upgrade();
		}
	}

	/**
	 * Whether ticket payment code may use the shared payment tables.
	 *
	 * Payment handlers check this before reading or writing them.
	 *
	 * @return bool
	 */
	public static function tables_ready() {
		return class_exists( '\FairEventsShared\Payments\PaymentSchema' )
			&& \FairEventsShared\Payments\PaymentSchema::is_current();
	}
}
