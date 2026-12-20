<?php
/**
 * Email notification channel
 *
 * @package FairPaymentsConnector
 */

namespace FairPaymentsConnector\Services;

use FairEventsShared\Notifications\EmailLayout;

defined( 'WPINC' ) || die;

/**
 * Delivers notifications via wp_mail.
 *
 * The rendered text produced by TelegramService::render_template() (which already
 * applies HTML escaping) is wrapped in the common Fair Event Plugins email layout so it works in
 * both channels without any extra escaping. The email path never bypasses the
 * include_pii toggle — that is enforced at render time.
 */
class EmailChannel implements NotificationChannel {

	/**
	 * Send a notification email to one address.
	 *
	 * @param string $destination Email address.
	 * @param string $text        Pre-rendered HTML message body.
	 * @return bool
	 */
	public function send( string $destination, string $text ): bool {
		$site_name = self::site_name();
		$subject   = sprintf(
			/* translators: %s: site name */
			__( 'Payment notification — %s', 'fair-payments-connector' ),
			$site_name
		);

		return $this->mail( $destination, $subject, $text, $site_name );
	}

	/**
	 * Send a daily payment report to one address.
	 *
	 * A catch-up report says so, with the dates it covers, in its subject.
	 *
	 * @param string $destination Email address.
	 * @param string $text        Pre-rendered HTML message body.
	 * @param string $catch_up    Plain-text dates a catch-up report covers, or '' for a regular report.
	 * @return string One of the NotificationChannel outcomes.
	 */
	public function deliver_report( string $destination, string $text, string $catch_up = '' ): string {
		$uncertain = false;
		$on_failed = static function ( $error ) use ( &$uncertain ) {
			$uncertain = self::is_uncertain_failure( $error );
		};

		add_action( 'wp_mail_failed', $on_failed );
		try {
			if ( '' === $catch_up ) {
				$sent = $this->send( $destination, $text );
			} else {
				$site_name = self::site_name();
				$subject   = sprintf(
					/* translators: 1: date or date range the payments were recorded, e.g. "December 14, 2026", 2: site name */
					__( 'Catch-up payment report for %1$s — %2$s', 'fair-payments-connector' ),
					$catch_up,
					$site_name
				);
				$sent = $this->mail( $destination, $subject, $text, $site_name );
			}
		} finally {
			remove_action( 'wp_mail_failed', $on_failed );
		}

		if ( $sent ) {
			return self::ACCEPTED;
		}
		return $uncertain ? self::UNCERTAIN : self::FAILED;
	}

	/**
	 * Emails have no practical length limit.
	 *
	 * @return int
	 */
	public function max_length(): int {
		return 0;
	}

	/**
	 * Whether a failed wp_mail() may still have handed the message over.
	 *
	 * Only one SMTP failure is unclear: the message content was sent, but the
	 * server's answer never came. Every other failure happens earlier or is
	 * an explicit refusal.
	 *
	 * @param mixed $error WP_Error passed to wp_mail_failed.
	 * @return bool
	 */
	private static function is_uncertain_failure( $error ): bool {
		global $phpmailer;

		if ( ! is_wp_error( $error ) || ! $phpmailer instanceof \PHPMailer\PHPMailer\PHPMailer || 'smtp' !== $phpmailer->Mailer ) { // phpcs:ignore WordPress.NamingConventions.ValidVariableName.UsedPropertyNotSnakeCase -- PHPMailer property.
			return false;
		}

		$translations = $phpmailer->getTranslations();
		$not_accepted = (string) ( $translations['data_not_accepted'] ?? '' );
		if ( '' === $not_accepted || false === strpos( (string) $error->get_error_message(), $not_accepted ) ) {
			return false;
		}

		$smtp_error = $phpmailer->getSMTPInstance()->getError();
		return empty( $smtp_error['smtp_code'] );
	}

	/**
	 * Site name as plain text.
	 *
	 * @return string
	 */
	private static function site_name(): string {
		return wp_specialchars_decode( (string) get_option( 'blogname', '' ), ENT_QUOTES );
	}

	/**
	 * Send one HTML email in the common layout.
	 *
	 * @param string $destination Email address.
	 * @param string $subject     Plain-text subject.
	 * @param string $text        Pre-rendered HTML message body.
	 * @param string $site_name   Site name for the header.
	 * @return bool
	 */
	private function mail( string $destination, string $subject, string $text, string $site_name ): bool {
		$message      = $this->build_html( $text, $site_name );
		$content_type = static function () {
			return 'text/html';
		};

		add_filter( 'wp_mail_content_type', $content_type );
		$result = wp_mail( $destination, $subject, $message );
		remove_filter( 'wp_mail_content_type', $content_type );

		return (bool) $result;
	}

	/**
	 * Wrap the rendered text in the common email layout.
	 *
	 * @param string $text      Already-escaped HTML body from render_template().
	 * @param string $site_name Site name for the header.
	 * @return string Full HTML document.
	 */
	private function build_html( string $text, string $site_name ): string {
		return EmailLayout::document(
			esc_html( $site_name ),
			EmailLayout::content_block( wp_kses_post( nl2br( $text ) ) ),
			EmailLayout::paragraph( esc_html( $site_name ), EmailLayout::FOOTER_TEXT )
		);
	}
}
