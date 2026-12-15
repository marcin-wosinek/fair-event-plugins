<?php
/**
 * Public page that copies a message and opens a WhatsApp chat
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\Frontend;

defined( 'WPINC' ) || die;

/**
 * Serves `/fair-events-whatsapp-chat/`: a phone number, a message and a
 * Continue button that copies the message and opens the number's WhatsApp
 * chat, where the user pastes and sends it.
 *
 * Optional `phone` and `message` query parameters prefill the form in the
 * browser. The form is handled only in the browser: the values are never
 * stored, logged or sent anywhere by this plugin, and the WhatsApp link
 * carries only the phone number. See docs/whatsapp-chat.md.
 */
class WhatsAppChatPage {

	/**
	 * Query variable marking a request for the page.
	 *
	 * @var string
	 */
	const QUERY_VAR = 'fair_whatsapp_chat';

	/**
	 * Path of the pretty-permalink link.
	 *
	 * @var string
	 */
	const PATH = 'fair-events-whatsapp-chat';

	/**
	 * Option storing the version of the rewrite rules last flushed.
	 *
	 * @var string
	 */
	const RULES_OPTION = 'fair_events_experimental_whatsapp_chat_rules';

	/**
	 * Version of the rewrite rules; bump it when the rule changes.
	 *
	 * @var string
	 */
	const RULES_VERSION = '1';

	/**
	 * Script and style handle.
	 *
	 * @var string
	 */
	const HANDLE = 'fair-events-experimental-whatsapp-chat';

	/**
	 * Initialize hooks.
	 *
	 * @return void
	 */
	public static function init() {
		add_action( 'init', array( __CLASS__, 'add_rewrite_rule' ) );
		add_filter( 'query_vars', array( __CLASS__, 'add_query_vars' ) );
		// Before redirect_canonical(), which knows nothing of this path.
		add_action( 'template_redirect', array( __CLASS__, 'handle_request' ), 1 );
	}

	/**
	 * Rewrite rule pattern.
	 *
	 * @return string
	 */
	private static function rule() {
		return '^' . self::PATH . '/?$';
	}

	/**
	 * Register the link's rewrite rule, flushing the rules once per version.
	 *
	 * @return void
	 */
	public static function add_rewrite_rule() {
		add_rewrite_rule( self::rule(), 'index.php?' . self::QUERY_VAR . '=1', 'top' );

		if ( get_option( self::RULES_OPTION ) !== self::RULES_VERSION ) {
			flush_rewrite_rules( false );
			update_option( self::RULES_OPTION, self::RULES_VERSION );
		}
	}

	/**
	 * Remove the rewrite rule when the plugin is deactivated.
	 *
	 * The plugin is still loaded during deactivation, so the rule is taken
	 * out of this request's rules before flushing. Deleting the option makes
	 * the next activation flush the rule back in.
	 *
	 * @return void
	 */
	public static function deactivate() {
		global $wp_rewrite;

		unset( $wp_rewrite->extra_rules_top[ self::rule() ] );
		delete_option( self::RULES_OPTION );
		flush_rewrite_rules( false );
	}

	/**
	 * Link to the page.
	 *
	 * @return string
	 */
	public static function url() {
		global $wp_rewrite;

		if ( $wp_rewrite->using_permalinks() ) {
			return home_url( user_trailingslashit( $wp_rewrite->root . self::PATH ) );
		}

		return add_query_arg( self::QUERY_VAR, '1', home_url( '/' ) );
	}

	/**
	 * Register the query variable so WordPress parses it.
	 *
	 * @param array $vars Query variables.
	 * @return array Modified query variables.
	 */
	public static function add_query_vars( $vars ) {
		$vars[] = self::QUERY_VAR;
		return $vars;
	}

	/**
	 * Render the page for requests carrying the query var.
	 *
	 * @return void
	 */
	public static function handle_request() {
		if ( '' === (string) get_query_var( self::QUERY_VAR ) ) {
			return;
		}

		// A prefilled link carries a phone number and a message: keep it out
		// of search engines and caches, and out of the Referer that WhatsApp
		// receives on navigation.
		add_filter( 'wp_robots', 'wp_robots_no_robots' );
		nocache_headers();
		header( 'Referrer-Policy: no-referrer' );

		self::render();
		exit;
	}

	/**
	 * Messages the script shows, translated here.
	 *
	 * @return array<string,string>
	 */
	private static function messages() {
		return array(
			'phoneEmpty'   => __( 'Enter the phone number with its country code.', 'fair-events-experimental' ),
			'phoneChars'   => __( 'Use only digits, spaces, hyphens and a leading plus sign.', 'fair-events-experimental' ),
			'phoneTrunk'   => __( 'Start with the country code, for example +34, not 0 or 00.', 'fair-events-experimental' ),
			'phoneLength'  => __( 'A phone number with its country code has 8 to 15 digits.', 'fair-events-experimental' ),
			'messageEmpty' => __( 'Enter the message to send.', 'fair-events-experimental' ),
			'copying'      => __( 'Copying the message…', 'fair-events-experimental' ),
			'copied'       => __( 'Message copied. Opening WhatsApp: paste the message into the chat and send it.', 'fair-events-experimental' ),
			'failed'       => __( 'Couldn’t copy the message automatically. It is selected above: copy it with your device’s copy command, then open WhatsApp and paste it into the chat.', 'fair-events-experimental' ),
		);
	}

	/**
	 * Output the page.
	 *
	 * @return void
	 */
	private static function render() {
		self::enqueue_assets();
		self::open_document( __( 'Send a message on WhatsApp', 'fair-events-experimental' ) );
		?>
	<main class="fair-whatsapp-chat">
		<h1 class="fair-whatsapp-chat__title"><?php esc_html_e( 'Send a message on WhatsApp', 'fair-events-experimental' ); ?></h1>
		<p class="fair-whatsapp-chat__intro"><?php esc_html_e( 'Continue copies your message and opens the chat with this number in WhatsApp. There, paste the message and send it yourself: nothing is sent automatically.', 'fair-events-experimental' ); ?></p>
		<form
			class="fair-whatsapp-chat__form"
			novalidate
			data-messages="<?php echo esc_attr( wp_json_encode( self::messages() ) ); ?>"
		>
			<div class="fair-whatsapp-chat__field">
				<label for="fair-whatsapp-chat-phone"><?php esc_html_e( 'Phone number', 'fair-events-experimental' ); ?></label>
				<p class="fair-whatsapp-chat__hint" id="fair-whatsapp-chat-phone-hint"><?php esc_html_e( 'Include the country code, for example +34 600 000 000.', 'fair-events-experimental' ); ?></p>
				<input
					type="tel"
					id="fair-whatsapp-chat-phone"
					name="phone"
					class="fair-whatsapp-chat__phone"
					autocomplete="tel"
					inputmode="tel"
					aria-describedby="fair-whatsapp-chat-phone-hint fair-whatsapp-chat-phone-error"
				>
				<p class="fair-whatsapp-chat__error" id="fair-whatsapp-chat-phone-error" hidden></p>
			</div>
			<div class="fair-whatsapp-chat__field">
				<label for="fair-whatsapp-chat-message"><?php esc_html_e( 'Message', 'fair-events-experimental' ); ?></label>
				<textarea
					id="fair-whatsapp-chat-message"
					name="message"
					class="fair-whatsapp-chat__message"
					rows="8"
					aria-describedby="fair-whatsapp-chat-message-error"
				></textarea>
				<p class="fair-whatsapp-chat__error" id="fair-whatsapp-chat-message-error" hidden></p>
			</div>
			<button type="submit" class="fair-whatsapp-chat__button wp-element-button"><?php esc_html_e( 'Continue', 'fair-events-experimental' ); ?></button>
			<p class="fair-whatsapp-chat__status" role="status" aria-live="polite"></p>
			<p class="fair-whatsapp-chat__handoff" hidden>
				<a class="fair-whatsapp-chat__open wp-element-button" href="#"><?php esc_html_e( 'Open WhatsApp', 'fair-events-experimental' ); ?></a>
			</p>
		</form>
	</main>
		<?php
		self::close_document();
	}

	/**
	 * Enqueue the page's own script and styles.
	 *
	 * @return void
	 */
	private static function enqueue_assets() {
		$asset_file = FAIR_EVENTS_EXPERIMENTAL_PLUGIN_DIR . 'build/frontend/whatsapp-chat.asset.php';
		if ( ! file_exists( $asset_file ) ) {
			return;
		}
		$asset = include $asset_file;

		wp_enqueue_style(
			self::HANDLE,
			FAIR_EVENTS_EXPERIMENTAL_PLUGIN_URL . 'build/frontend/whatsapp-chat.css',
			array(),
			$asset['version']
		);
		wp_enqueue_script(
			self::HANDLE,
			FAIR_EVENTS_EXPERIMENTAL_PLUGIN_URL . 'build/frontend/whatsapp-chat.js',
			$asset['dependencies'],
			$asset['version'],
			array(
				'in_footer' => true,
				'strategy'  => 'defer',
			)
		);
	}

	/**
	 * Output the document head and open the body.
	 *
	 * @param string $title Document title.
	 * @return void
	 */
	private static function open_document( $title ) {
		add_filter(
			'document_title_parts',
			static function ( $parts ) use ( $title ) {
				$parts['title'] = $title;
				return $parts;
			}
		);

		// The page prints its own title, also under themes without
		// `title-tag` support; drop core's so it isn't printed twice.
		remove_action( 'wp_head', '_wp_render_title_tag', 1 );

		status_header( 200 );
		header( 'Content-Type: text/html; charset=' . get_bloginfo( 'charset' ) );
		?>
<!DOCTYPE html>
<html <?php language_attributes(); ?>>
<head>
	<meta charset="<?php bloginfo( 'charset' ); ?>">
	<meta name="viewport" content="width=device-width, initial-scale=1">
	<meta name="referrer" content="no-referrer">
	<title><?php echo esc_html( wp_get_document_title() ); ?></title>
		<?php wp_head(); ?>
</head>
<body <?php body_class( 'fair-whatsapp-chat-view' ); ?>>
		<?php
		wp_body_open();
	}

	/**
	 * Close the body and the document.
	 *
	 * @return void
	 */
	private static function close_document() {
		wp_footer();
		?>
</body>
</html>
		<?php
	}
}
