<?php
/**
 * Event Signup Block - Server-side rendering
 *
 * Renders the cache-safe baseline get-tickets form: unrestricted ticket
 * types at their undiscounted prices, no prefill, no signed-up state —
 * identical for every viewer, since a full-page cache stores and replays
 * this markup (#1300). frontend.js hydrates per-viewer personalization
 * (restricted tiers, discounts, prefill, signed-up state) after load via
 * GET fair-events/v1/get-tickets/viewer-context, which runs the
 * fair_events_signup_viewer_context filter fair-audience hooks — the render
 * slots below (identity, pricing, cancel/resignup) are fired from both this
 * base render (with the un-enriched baseline context, so they no-op) and
 * that endpoint (with the enriched context, so they produce the fragments
 * frontend.js injects), instead of owning a competing template.
 * fair_events_signup_render_context still fires here too, for any future
 * genuinely viewer-independent extension.
 *
 * @package FairEvents
 *
 * @var array    $attributes Block attributes.
 * @var string   $content    Block default content.
 * @var WP_Block $block      Block instance.
 */

defined( 'WPINC' ) || die;

$submit_button_text = $attributes['submitButtonText'] ?? __( 'Get Tickets', 'fair-events' );
$show_ticket_price  = (bool) ( $attributes['showTicketPrice'] ?? true );
$show_option_prices = (bool) ( $attributes['showOptionPrices'] ?? true );
// Display-only: a hidden checkbox makes frontend.js submit
// mailing_opt_in: false, so the signup grants no mailing consent.
$show_keep_informed = (bool) ( $attributes['showKeepInformed'] ?? true );

// Resolve event_date_id: query string (date, scoped to this post's series;
// legacy numeric id kept for old links) → block attribute → current post's
// event date.
// phpcs:ignore WordPress.Security.NonceVerification.Recommended
$raw_event_date_param = isset( $_GET['event_date'] ) ? sanitize_text_field( wp_unslash( $_GET['event_date'] ) ) : '';
$event_date_id        = 0;

if ( '' !== $raw_event_date_param && class_exists( \FairEvents\Models\EventDates::class ) ) {
	if ( \FairEvents\Helpers\OccurrenceDateParam::is_legacy_id( $raw_event_date_param ) ) {
		$event_date_id = absint( $raw_event_date_param );
	} else {
		$date = \FairEvents\Helpers\OccurrenceDateParam::parse( $raw_event_date_param );
		if ( null !== $date ) {
			// get_by_event_id() only matches rows with their own event_id set
			// (master/single occurrences), so this is always the series master.
			$post_event_date = \FairEvents\Models\EventDates::get_by_event_id( get_the_ID() );
			if ( $post_event_date ) {
				$matched = \FairEvents\Models\EventDates::get_by_master_id_and_date( (int) $post_event_date->id, $date );
				if ( $matched ) {
					$event_date_id = (int) $matched->id;
				}
			}
		}
	}
}

if ( ! $event_date_id ) {
	$event_date_id = (int) ( $attributes['eventDateId'] ?? 0 );
}

if ( ! $event_date_id && class_exists( \FairEvents\Models\EventDates::class ) ) {
	$post_event_date = \FairEvents\Models\EventDates::get_by_event_id( get_the_ID() );
	if ( $post_event_date ) {
		$event_date_id = (int) $post_event_date->id;
	}
}

if ( ! $event_date_id ) {
	// Only shown in the editor / when the block is placed on a non-event page
	// with no event_date context at all.
	echo '<div class="fair-events-get-tickets-placeholder">';
	echo '<p>' . esc_html__( 'Event Signup: could not resolve an event date for this page.', 'fair-events' ) . '</p>';
	echo '</div>';
	return;
}

// Handle fair_payment_callback return state, plus a direct-navigation
// fallback: a visitor who navigates straight back to the event page (no
// provider redirect) is recognised via the short-lived SignupPaymentSession
// cookie set when create_signup() returned payment_required, so the same
// confirmed/processing/resume/retry card shows within the payment hold
// window. See SignupPaymentState for the state resolution this feeds.
// phpcs:ignore WordPress.Security.NonceVerification.Recommended
$is_payment_callback = ! empty( $_GET['fair_payment_callback'] ) && ! empty( $_GET['transaction_id'] );
$callback_tx_id      = 0;
$callback_token      = '';
$signup_transaction  = null;
$signup_state        = null;

if ( $is_payment_callback && class_exists( \FairPaymentsConnector\API\TransactionAPI::class ) ) {
	// phpcs:ignore WordPress.Security.NonceVerification.Recommended
	$callback_tx_id = absint( $_GET['transaction_id'] );
	// phpcs:ignore WordPress.Security.NonceVerification.Recommended
	$callback_token = isset( $_GET['token'] ) ? sanitize_text_field( wp_unslash( $_GET['token'] ) ) : '';
	$transaction    = \FairPaymentsConnector\API\TransactionAPI::get_transaction( $callback_tx_id );
	$expected_token = $transaction ? (string) ( $transaction->access_token ?? '' ) : '';
	if ( $transaction && '' !== $expected_token && '' !== $callback_token && hash_equals( $expected_token, $callback_token ) ) {
		$signup_transaction = $transaction;
	}
}

if ( ! $signup_transaction
	&& class_exists( \FairPaymentsConnector\API\TransactionAPI::class )
	&& class_exists( \FairEvents\Services\SignupPaymentSession::class )
) {
	$session = \FairEvents\Services\SignupPaymentSession::get();
	if ( $session ) {
		$session_signup = \FairEvents\Models\EventSignup::get_by_id( $session['signup_id'] );
		if ( $session_signup
			&& (int) $session_signup->transaction_id === $session['transaction_id']
			&& 'pending_payment' === $session_signup->status
			&& $session_signup->payment_expires_at
			&& strtotime( $session_signup->payment_expires_at . ' UTC' ) > time()
		) {
			$signup_transaction = \FairPaymentsConnector\API\TransactionAPI::get_transaction( $session['transaction_id'] );
			if ( $signup_transaction ) {
				$callback_tx_id = (int) $session['transaction_id'];
				$callback_token = (string) ( $signup_transaction->access_token ?? '' );
			}
		}
	}
}

if ( $signup_transaction && class_exists( \FairEvents\Services\SignupPaymentState::class ) ) {
	// The attempt's own purchases, from its payment links, so a superseded
	// attempt shows what it bought.
	$signup_rows  = \FairEvents\Services\PurchasePaymentHistory::signups_for_transaction( (int) $signup_transaction->id );
	$signup_state = \FairEvents\Services\SignupPaymentState::resolve_for_transaction( $signup_transaction, $signup_rows );
}

// Legacy three-value key, kept for back-compat with fair_events_signup_render_context
// consumers documented in REST_API_BACKEND.md; 'resume'/'retry' both map to
// 'failed' here since that enum predates the richer state.
$callback_status = '';
if ( $signup_state ) {
	$callback_status = in_array( $signup_state['state'], array( 'resume', 'retry' ), true )
		? 'failed'
		: $signup_state['state'];
}

// Load event date.
$event_date = null;
if ( class_exists( \FairEvents\Models\EventDates::class ) ) {
	$event_date = \FairEvents\Models\EventDates::get_by_id( $event_date_id );
}

// Pivot config/pricing lookups to the series master for generated occurrences.
// The form still links the signup to the specific occurrence via $event_date_id.
$pricing_event_date_id = $event_date_id;
if ( $event_date
	&& 'generated' === ( $event_date->occurrence_type ?? null )
	&& ! empty( $event_date->master_id )
) {
	$pricing_event_date_id = (int) $event_date->master_id;
}

// Load ticket types.
$ticket_types = array();
if ( class_exists( \FairEvents\Models\TicketType::class ) ) {
	$ticket_types = \FairEvents\Models\TicketType::get_all_by_event_date_id( $pricing_event_date_id );
}

// Baseline excludes any group-restricted tier outright, independent of the
// viewer — this is the "unrestricted tiers at undiscounted prices" a
// full-page cache is allowed to store (#1300). A recognised viewer's
// restricted tiers are re-added at request time by the
// fair_events_signup_viewer_context filter, resolved by the
// GET .../viewer-context endpoint frontend.js hydrates after load.
if ( ! empty( $ticket_types ) ) {
	$restrictions_map = \FairEvents\Models\TicketTypeGroupRestriction::get_all_by_event_date_id( $pricing_event_date_id );
	if ( ! empty( $restrictions_map ) ) {
		$ticket_types = array_values(
			array_filter(
				$ticket_types,
				function ( $type ) use ( $restrictions_map ) {
					return empty( $restrictions_map[ (int) $type->id ] ?? array() );
				}
			)
		);
	}
}

// Resolve the series master (if any) so 'multiple_instances' ticket types can
// offer a checkbox picker across the recurring series' upcoming occurrences.
$series_master_id = null;
if ( $event_date && class_exists( \FairEvents\Models\EventDates::class ) ) {
	if ( 'master' === ( $event_date->occurrence_type ?? null ) ) {
		$series_master_id = (int) $event_date->id;
	} elseif ( 'generated' === ( $event_date->occurrence_type ?? null ) && ! empty( $event_date->master_id ) ) {
		$series_master_id = (int) $event_date->master_id;
	}
}

$has_multiple_instances_type = false;
foreach ( $ticket_types as $ticket_type ) {
	if ( $ticket_type->is_multiple_instances() ) {
		$has_multiple_instances_type = true;
		break;
	}
}

// Loaded whenever the event is part of a recurring series, independent of
// which ticket scopes are configured — the single-occurrence dropdown (below)
// needs the same upcoming-occurrences list as the multi-occurrence checkbox
// picker, even on a series with only a 'single_instance' ticket type.
$occurrences_for_picker = array();
if ( $series_master_id && class_exists( \FairEvents\Models\EventDates::class ) ) {
	$upcoming = \FairEvents\Models\EventDates::get_upcoming_by_master_id( $series_master_id );
	foreach ( $upcoming as $occ ) {
		$occurrences_for_picker[] = array(
			'id'        => (int) $occ->id,
			'all_day'   => (bool) $occ->all_day,
			'timing'    => $occ->get_timing(),
			// A companion plugin (fair-audience) flips this true for
			// occurrences the recognised viewer already holds, so the
			// pickers below can label them. They stay selectable: buying
			// another ticket for a date already held is a purchase of its
			// own.
			'signed_up' => false,
		);
	}
}
$has_instance_picker = $has_multiple_instances_type && ! empty( $occurrences_for_picker );

// Find active sale period and load prices. Delegates to the shared
// TicketPricing service — the same authority the get-tickets purchase flow
// uses — so the lazy default window and last-period fallback apply here too
// instead of a second, divergent evaluation.
$price_by_type_id   = array();
$active_sale_period = null;
$sale_period_count  = 0;
$sales_closed       = false;
if ( class_exists( \FairEvents\Services\TicketPricing::class ) ) {
	$resolved_prices    = \FairEvents\Services\TicketPricing::resolve_unit_prices_for_event_date( $pricing_event_date_id );
	$active_sale_period = $resolved_prices['active_period'];
	$sale_period_count  = $resolved_prices['sale_period_count'];
	$sales_closed       = ! empty( $resolved_prices['sales_closed'] );
	$price_by_type_id   = $resolved_prices['price_by_type_id'];
}

// A ticket type with no explicit price row for the active sale period isn't
// purchasable right now — drop it from the list rather than showing it
// unpriced and selectable. Only a stored zero price counts as free (issue
// #1624). When there's no active sale period, nothing is purchasable, so
// every type is dropped regardless. When every configured type is dropped
// this way, $ticket_types_hidden_by_sale_period feeds $all_purchases_blocked
// below so the form shows a blocked-purchase notice (closed sales, or
// "temporarily unavailable") instead of an empty ticket-type fieldset.
$ticket_types_before_pricing_filter = $ticket_types;
if ( class_exists( \FairEvents\Services\TicketPricing::class ) ) {
	$ticket_types = $active_sale_period
		? \FairEvents\Services\TicketPricing::filter_purchasable_types( $ticket_types, $price_by_type_id )
		: array();
}
$ticket_types_hidden_by_sale_period = ! empty( $ticket_types_before_pricing_filter ) && empty( $ticket_types );

// Activity options (ticket options) offered for this event date right now,
// displayed as checkboxes — participants can select zero or more at signup.
// An option without a price for the current sale period is left out.
// A la carta tickets sell their own activities at their own prices (#2600);
// the quotes ride along so the form can show each ticket its own list.
$a_la_carta_quotes = \FairEvents\Services\ALaCartaPricing::quotes_for_event_date( $pricing_event_date_id );
$ticket_options    = \FairEvents\Services\ActivitySelection::offered_options( $pricing_event_date_id, (int) $event_date_id, $a_la_carta_quotes );

// Minimum number of activities the participant must select. Capped at the
// number of options actually available so the requirement is never
// impossible to satisfy, and only meaningful when at least one option exists.
$minimum_activities = 0;
if ( ! empty( $ticket_options ) && class_exists( \FairEvents\Models\EventDateSetting::class ) ) {
	$minimum_activities = (int) \FairEvents\Models\EventDateSetting::get( $pricing_event_date_id, 'minimum_activities' );
	$minimum_activities = max( 0, min( $minimum_activities, count( $ticket_options ) ) );
}

/**
 * Extension point for plugins (e.g. fair-audience) that want to enrich the
 * base signup form without owning a competing render — resolved viewer
 * identity, session pre-fill, or group/participant-filtered ticket types and
 * prices can all be layered on by filtering this context array. See
 * REST_API_BACKEND.md for the documented shape and consumers.
 *
 * @param array    $context    Render context (event_date_id, pricing_event_date_id, ticket_types,
 *                              price_by_type_id, active_sale_period, sale_period_count, occurrences_for_picker,
 *                              ticket_options, minimum_activities,
 *                              callback_status, callback_tx_id, callback_token, callback_state,
 *                              callback_source, prefill_name, prefill_email, submit_button_text,
 *                              show_ticket_price, show_option_prices, suppress_form).
 * @param array    $attributes Block attributes.
 * @param WP_Block $block      Block instance.
 */
$context = apply_filters(
	'fair_events_signup_render_context',
	array(
		'event_date_id'          => $event_date_id,
		// The series-master pivot config/pricing lookups already resolved to,
		// so a companion plugin doesn't need to re-derive it.
		'pricing_event_date_id'  => $pricing_event_date_id,
		'ticket_types'           => $ticket_types,
		'price_by_type_id'       => $price_by_type_id,
		'active_sale_period'     => $active_sale_period,
		'sale_period_count'      => $sale_period_count,
		'occurrences_for_picker' => $occurrences_for_picker,
		// Activity add-ons and their minimum-selection requirement. A companion
		// plugin (fair-audience) overrides 'price'/'is_full' with participant-
		// aware resolution and adds 'addable_options'/'current_activity_names'
		// for a recognised, already-signed-up viewer.
		'ticket_options'         => $ticket_options,
		'a_la_carta_quotes'      => $a_la_carta_quotes,
		'minimum_activities'     => $minimum_activities,
		'callback_status'        => $callback_status,
		'callback_tx_id'         => $callback_tx_id,
		'callback_token'         => $callback_token,
		// Resolved confirmed/processing/resume/retry state + card payload
		// (SignupPaymentState::resolve_for_transaction()'s shape), or null
		// when there's nothing to show. A companion plugin (fair-audience,
		// at the #1245 cutover) overrides this to plug in its own identity
		// lookup instead of the anonymous cookie fallback.
		'callback_state'         => $signup_state,
		// Which lookup produced callback_state: 'url' (provider redirect),
		// 'session' (direct-navigation cookie), or '' when none applied.
		'callback_source'        => $signup_state ? ( $is_payment_callback ? 'url' : 'session' ) : '',
		'prefill_name'           => '',
		'prefill_email'          => '',
		'submit_button_text'     => $submit_button_text,
		'show_ticket_price'      => $show_ticket_price,
		'show_option_prices'     => $show_option_prices,
		// When a companion plugin sets this true (e.g. a recognised viewer
		// who already holds a signup), the base skips the <form> entirely and
		// emits a plain wrapper div instead, still firing the render slots
		// inside it so the companion can render its own signed-up/cancel UI.
		'suppress_form'          => false,
		// What the viewer already holds is rendered in its own slot beside
		// the form (fair_events_signup_render_existing_signup below).
		'existing_signup_slot'   => true,
	),
	$attributes,
	$block
);

$event_date_id          = (int) $context['event_date_id'];
$ticket_types           = $context['ticket_types'];
$price_by_type_id       = $context['price_by_type_id'];
$active_sale_period     = $context['active_sale_period'];
$sale_period_count      = (int) $context['sale_period_count'];
$occurrences_for_picker = $context['occurrences_for_picker'];
$ticket_options         = $context['ticket_options'];
$a_la_carta_quotes      = (array) $context['a_la_carta_quotes'];
$minimum_activities     = $context['minimum_activities'];
$callback_status        = $context['callback_status'];
$signup_state           = $context['callback_state'];
$prefill_name           = $context['prefill_name'];
$prefill_email          = $context['prefill_email'];
$submit_button_text     = $context['submit_button_text'];
$show_ticket_price      = (bool) $context['show_ticket_price'];
$show_option_prices     = (bool) $context['show_option_prices'];
$suppress_form          = ! empty( $context['suppress_form'] );

// Recompute the multiple_instances flag from the (possibly filtered) ticket types.
$has_multiple_instances_type = false;
foreach ( $ticket_types as $ticket_type ) {
	if ( $ticket_type->is_multiple_instances() ) {
		$has_multiple_instances_type = true;
		break;
	}
}
$has_instance_picker = $has_multiple_instances_type && ! empty( $occurrences_for_picker );

// Single-occurrence dropdown: offered whenever the series has at least one
// upcoming occurrence, regardless of which ticket scopes are configured.
// frontend.js shows/hides it based on the selected ticket type's scope.
$has_occurrence_dropdown  = ! empty( $occurrences_for_picker );
$default_occurrence_index = 0;
if ( $has_occurrence_dropdown ) {
	foreach ( $occurrences_for_picker as $occ_index => $occ_row ) {
		if ( (int) $occ_row['id'] === $event_date_id ) {
			$default_occurrence_index = $occ_index;
			break;
		}
	}
}

// Each series date's label, whether it still has a place, and the dates a
// whole-series ticket covers — the same rules checkout applies. frontend.js
// reads this once into the form's state and refreshes it from the
// viewer-context response, since a cached page can hold stale availability.
$series_coverage   = \FairEvents\Services\SeriesCoverage::for_event_date( $event_date_id, $occurrences_for_picker );
$full_date_ids     = array();
$first_open_index  = null;
$series_date_index = 0;
foreach ( $series_coverage['dates'] ?? array() as $coverage_date ) {
	if ( $coverage_date['full'] ) {
		$full_date_ids[] = $coverage_date['id'];
	} elseif ( null === $first_open_index && $series_date_index < count( $occurrences_for_picker ) ) {
		$first_open_index = $series_date_index;
	}
	++$series_date_index;
}
// A full date is listed but never preselected.
if ( $has_occurrence_dropdown
	&& in_array( (int) $occurrences_for_picker[ $default_occurrence_index ]['id'], $full_date_ids, true )
	&& null !== $first_open_index
) {
	$default_occurrence_index = $first_open_index;
}

// Fail closed on the visitor form too: when online payments can't be
// collected (connector missing, or installed but unconfigured), a ticket type
// priced above 0 is not purchasable — the endpoint would reject it. Disable
// those options so a priced ticket is never presented as buyable; when every
// configured type is paid, hide the form and show a single message instead of
// a list of dead options (per the ticket's open-question recommendation).
$payments_unavailable = ! class_exists( \FairPaymentsConnector\API\TransactionAPI::class )
	|| ! \FairPaymentsConnector\API\TransactionAPI::is_configured();

$has_paid_type = false;
$has_free_type = false;
foreach ( $ticket_types as $ticket_type ) {
	$tt_price = $price_by_type_id[ (int) $ticket_type->id ] ?? null;
	if ( null !== $tt_price && $tt_price > 0 ) {
		$has_paid_type = true;
	} else {
		$has_free_type = true;
	}
}
// Nothing is purchasable when payments are down and every configured ticket
// type carries a price. Registering with no ticket type, or a free type, still
// works — so the form is only hidden when a free path doesn't exist. Also
// nothing is purchasable when every configured ticket type was dropped for
// having no price in the currently active sale period (or no period active
// at all) — same "temporarily unavailable" treatment as the payments case.
$all_purchases_blocked = $ticket_types_hidden_by_sale_period
	|| ( $payments_unavailable
		&& ! empty( $ticket_types )
		&& $has_paid_type
		&& ! $has_free_type );

// What the form can still sell: places left per ticket type and on this
// date, which types are sold out, and the per-purchase ticket limit — the
// same counts checkout applies. Sold-out types stay listed but can't be
// chosen; frontend.js reads this once into the form's state and refreshes it
// from the viewer-context response, since a cached page can hold stale
// availability.
$purchase_availability = \FairEvents\Services\PurchaseAvailability::for_form( (int) $event_date_id, $ticket_types, $series_coverage );
$sold_out_type_ids     = $purchase_availability['sold_out'];

// Why purchases are blocked decides the notice: a confirmed end of online
// sales (TicketAvailability's decision, never a date comparison here) is
// explained as such, while payment problems, future periods, gaps, and
// unresolved configuration keep the "temporarily unavailable" wording.
$online_sales_closed = $sales_closed && $ticket_types_hidden_by_sale_period;

// The post hosting this block: its Polylang language picks the shared
// signup blocks (#2635) and the closed-sales default (#2672).
$shared_host_post_id = (int) get_the_ID();
if ( ! $shared_host_post_id ) {
	$shared_host_post_id = (int) get_queried_object_id();
}

// A synced pattern replaces the standard closed-sales notice: the block's own
// choice (#2621), else the default for the host post's language, else the
// site-wide default from Settings → Event Signup (#2672). Only the main
// closed-sales view uses it: transaction cards keep priority above, and the
// retry card keeps its own notice. An unavailable pattern gives way to the
// next one; when none renders, the standard notice stays.
$closed_sales_pattern_html = '';
if ( ! $signup_state && $online_sales_closed && class_exists( \FairEvents\Services\ClosedSalesPatternDefaults::class ) ) {
	$closed_sales_pattern_html = \FairEvents\Services\ClosedSalesPatternDefaults::render(
		(int) ( $attributes['closedSalesPatternId'] ?? 0 ),
		$shared_host_post_id
	);
}

// Generate unique form ID.
$form_id = 'fair-events-get-tickets-' . wp_unique_id();

// The editor's live preview nests this render inside its own block wrapper
// (editor.js's useBlockProps() div), which already carries the
// wp-block-fair-events-event-signup class and any spacing support styles. Adding
// get_block_wrapper_attributes() here too would duplicate both — a second
// element matching the block's wrapper class, and doubled-up padding/margin.
if ( ! empty( $attributes['isEditorPreview'] ) ) {
	$wrapper_attributes = sprintf(
		'class="fair-events-get-tickets" data-currency="%s"',
		esc_attr( \FairEventsShared\Money::site_currency() )
	);
} else {
	$wrapper_attributes = get_block_wrapper_attributes(
		array(
			'class'                   => 'fair-events-get-tickets',
			'data-currency'           => \FairEventsShared\Money::site_currency(),
			// Read by frontend.js to fetch the request-time
			// fair-events/v1/get-tickets/viewer-context personalization for
			// this occurrence (#1300) — present on every branch below
			// (form, companion, blocked, callback card) so hydration always
			// has somewhere to attach.
			'data-event-date-id'      => $event_date_id,
			'data-show-ticket-price'  => $show_ticket_price ? '1' : '0',
			'data-show-option-prices' => $show_option_prices ? '1' : '0',
			// The A la carta quotes shown on this render; frontend.js
			// replaces them with the current ones (#2600).
			'data-a-la-carta-quotes'  => wp_json_encode( \FairEvents\Services\ALaCartaPricing::public_quotes( $a_la_carta_quotes ) ),
		)
	);
}
?>

<div <?php echo wp_kses_post( $wrapper_attributes ); ?>>
<?php if ( $signup_state ) : ?>
	<?php
	$amount_display = \FairEventsShared\Money::format_display( (float) $signup_state['amount'], $signup_state['currency'] );
	?>
	<?php if ( 'confirmed' === $signup_state['state'] ) : ?>
		<div class="fair-events-get-tickets-callback fair-events-get-tickets-callback-confirmed" data-transaction-id="<?php echo esc_attr( (string) $signup_state['transaction_id'] ); ?>">
			<div class="fair-events-get-tickets-callback-icon" aria-hidden="true">✓</div>
			<h2 class="fair-events-get-tickets-callback-heading"><?php esc_html_e( 'Payment confirmed', 'fair-events' ); ?></h2>
			<?php if ( $signup_state['event_title'] ) : ?>
				<p class="fair-events-get-tickets-callback-event">
					<?php
					printf(
						/* translators: %s: event title */
						esc_html__( "You're signed up for %s.", 'fair-events' ),
						'<strong>' . esc_html( $signup_state['event_title'] ) . '</strong>'
					);
					?>
				</p>
			<?php endif; ?>
			<p class="fair-events-get-tickets-callback-amount">
				<?php
				printf(
					/* translators: %s: formatted amount with currency */
					esc_html__( 'Amount paid: %s', 'fair-events' ),
					esc_html( $amount_display )
				);
				?>
			</p>
			<?php
			// Only this purchase's tickets: the buyer may hold others for
			// the same date from earlier purchases.
			echo \FairEvents\Services\SignupFieldsetRenderer::purchase_summary( $signup_state['tickets'] ?? array() ); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- fully escaped inside the renderer.
			?>
			<p class="fair-events-get-tickets-callback-email">
				<?php esc_html_e( 'A confirmation email is on its way. You can close this page.', 'fair-events' ); ?>
			</p>
			<p class="fair-events-get-tickets-callback-return">
				<a href="<?php echo esc_url( remove_query_arg( array( 'fair_payment_callback', 'transaction_id', 'token' ) ) ); ?>"><?php esc_html_e( 'Back to the signup form', 'fair-events' ); ?></a>
			</p>
		</div>
	<?php elseif ( 'processing' === $signup_state['state'] ) : ?>
		<div class="fair-events-get-tickets-callback fair-events-get-tickets-callback-processing"
			data-transaction-id="<?php echo esc_attr( (string) $signup_state['transaction_id'] ); ?>"
			data-token="<?php echo esc_attr( $callback_token ); ?>">
			<div class="fair-events-get-tickets-callback-spinner" aria-hidden="true"></div>
			<h2 class="fair-events-get-tickets-callback-heading"><?php esc_html_e( 'Thank you for your payment!', 'fair-events' ); ?></h2>
			<p class="fair-events-get-tickets-callback-status">
				<?php esc_html_e( "We're confirming with your bank. This usually takes a few seconds — the page will update as soon as it's done.", 'fair-events' ); ?>
			</p>
			<p class="fair-events-get-tickets-callback-amount">
				<?php
				printf(
					/* translators: %s: formatted amount with currency */
					esc_html__( 'Amount: %s', 'fair-events' ),
					esc_html( $amount_display )
				);
				?>
			</p>
			<div class="wp-block-button fair-events-get-tickets-callback-status-retry" style="display: none;">
				<button type="button" class="wp-block-button__link wp-element-button fair-events-get-tickets-callback-status-retry-button">
					<?php esc_html_e( 'Check payment status again', 'fair-events' ); ?>
				</button>
			</div>
			<p class="fair-events-get-tickets-callback-cancel">
				<a href="#" class="fair-events-get-tickets-callback-cancel-link"><?php esc_html_e( 'Cancel and start over', 'fair-events' ); ?></a>
			</p>
			<div class="fair-events-get-tickets-callback-message message-container" role="alert" style="display: none;"></div>
		</div>
	<?php elseif ( 'resume' === $signup_state['state'] ) : ?>
		<div class="fair-events-get-tickets-callback fair-events-get-tickets-callback-resume"
			data-transaction-id="<?php echo esc_attr( (string) $signup_state['transaction_id'] ); ?>"
			data-token="<?php echo esc_attr( $callback_token ); ?>">
			<p class="fair-events-get-tickets-callback-heading"><strong><?php esc_html_e( 'Your payment is waiting.', 'fair-events' ); ?></strong></p>
			<p class="fair-events-get-tickets-callback-status">
				<?php esc_html_e( 'You can pick up where you left off on the secure payment page.', 'fair-events' ); ?>
			</p>
			<p class="fair-events-get-tickets-callback-amount">
				<?php
				printf(
					/* translators: %s: formatted amount with currency */
					esc_html__( 'Amount due: %s', 'fair-events' ),
					esc_html( $amount_display )
				);
				?>
			</p>
			<div class="wp-block-button">
				<a class="wp-block-button__link wp-element-button" href="<?php echo esc_url( $signup_state['checkout_url'] ); ?>">
					<?php esc_html_e( 'Continue payment', 'fair-events' ); ?>
				</a>
			</div>
			<p class="fair-events-get-tickets-callback-cancel">
				<a href="#" class="fair-events-get-tickets-callback-cancel-link"><?php esc_html_e( 'Cancel and start over', 'fair-events' ); ?></a>
			</p>
			<div class="fair-events-get-tickets-callback-message message-container" role="alert" style="display: none;"></div>
		</div>
	<?php elseif ( 'retry' === $signup_state['state'] ) : ?>
		<div class="fair-events-get-tickets-callback fair-events-get-tickets-callback-retry"
			data-transaction-id="<?php echo esc_attr( (string) $signup_state['transaction_id'] ); ?>"
			data-token="<?php echo esc_attr( $callback_token ); ?>">
			<p class="fair-events-get-tickets-callback-heading"><strong><?php esc_html_e( "Your payment didn't go through.", 'fair-events' ); ?></strong></p>
			<p class="fair-events-get-tickets-callback-amount">
				<?php
				printf(
					/* translators: %s: formatted amount with currency */
					esc_html__( 'Amount due: %s', 'fair-events' ),
					esc_html( $amount_display )
				);
				?>
			</p>
			<?php if ( $online_sales_closed ) : ?>
				<div class="message-container message-neutral" role="status">
					<?php esc_html_e( 'Online ticket sales for this event have closed.', 'fair-events' ); ?>
				</div>
			<?php elseif ( $all_purchases_blocked ) : ?>
				<div class="message-container message-error" role="alert">
					<?php esc_html_e( 'Ticket sales are temporarily unavailable. Please check back later.', 'fair-events' ); ?>
				</div>
			<?php else : ?>
				<div class="wp-block-button">
					<button type="button" class="wp-block-button__link wp-element-button fair-events-get-tickets-callback-retry-button">
						<?php esc_html_e( 'Retry payment', 'fair-events' ); ?>
					</button>
				</div>
			<?php endif; ?>
			<p class="fair-events-get-tickets-callback-cancel">
				<a href="#" class="fair-events-get-tickets-callback-cancel-link"><?php esc_html_e( 'Cancel and start over', 'fair-events' ); ?></a>
			</p>
			<div class="fair-events-get-tickets-callback-message message-container" style="display: none;"></div>
		</div>
	<?php endif; ?>
<?php elseif ( $online_sales_closed && '' !== $closed_sales_pattern_html ) : ?>
	<div class="fair-events-get-tickets-closed-sales-pattern">
		<?php echo $closed_sales_pattern_html; // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- rendered by WordPress's core/block renderer, like any post content. ?>
	</div>
<?php elseif ( $online_sales_closed ) : ?>
	<div class="message-container message-neutral" role="status">
		<?php esc_html_e( 'Online ticket sales for this event have closed.', 'fair-events' ); ?>
	</div>
<?php elseif ( $all_purchases_blocked ) : ?>
	<div class="message-container message-error" role="alert">
		<?php esc_html_e( 'Ticket sales are temporarily unavailable. Please check back later.', 'fair-events' ); ?>
	</div>
<?php elseif ( $suppress_form ) : ?>
	<div class="fair-events-get-tickets-companion" data-event-date-id="<?php echo esc_attr( $event_date_id ); ?>">
		<?php
		/**
		 * Fires in place of the suppressed signup <form>. fair-audience uses
		 * this to render the signed-up/cancel card for a recognised viewer
		 * who already holds this signup.
		 *
		 * @param array $context Render context, see fair_events_signup_render_context.
		 */
		do_action( 'fair_events_signup_render_before_form', $context );
		?>
		<?php
		/**
		 * Fires in place of the suppressed signup <form>, after the
		 * before-form slot. fair-audience uses this for the add-activities
		 * section.
		 *
		 * @param array $context Render context, see fair_events_signup_render_context.
		 */
		do_action( 'fair_events_signup_render_after_form', $context );
		?>
	</div>
<?php else : ?>
	<?php
	// Site-wide blocks from Settings → Event Signup come first (#2577),
	// in the variant of the hosting post's Polylang language when it has
	// one (#2635). Their questions answer under prefixed keys; a key used
	// twice in this form stops the form from submitting
	// (data-question-key-conflict, read once by frontend.js) rather than
	// letting one answer overwrite another.
	$shared_blocks = \FairEvents\Services\SharedSignupBlocks::render(
		isset( $block->parsed_block['innerBlocks'] ) && is_array( $block->parsed_block['innerBlocks'] ) ? $block->parsed_block['innerBlocks'] : array(),
		\FairEvents\Services\SharedSignupBlocks::content_for_post( $shared_host_post_id )
	);
	// Names the post and event this form was rendered for, so the server
	// checks the answers against the same shared blocks (#2635).
	$signup_form_context = \FairEvents\Services\SignupFormContext::issue( $shared_host_post_id, $event_date_id );
	?>
	<form
		id="<?php echo esc_attr( $form_id ); ?>"
		class="fair-events-get-tickets-form"
		<?php if ( ! empty( $shared_blocks['conflicts'] ) ) : ?>
			data-question-key-conflict="1"
		<?php endif; ?>
		data-currency="<?php echo esc_attr( \FairEventsShared\Money::site_currency() ); ?>"
		data-event-date-id="<?php echo esc_attr( $event_date_id ); ?>"
		<?php if ( '' !== $signup_form_context ) : ?>
			data-form-context="<?php echo esc_attr( $signup_form_context ); ?>"
		<?php endif; ?>
		data-min-activities="<?php echo esc_attr( (string) $minimum_activities ); ?>"
		<?php if ( $series_coverage ) : ?>
			data-series-coverage="<?php echo esc_attr( wp_json_encode( $series_coverage ) ); ?>"
		<?php endif; ?>
		data-purchase-availability="<?php echo esc_attr( wp_json_encode( $purchase_availability ) ); ?>"
	>
		<?php
		/**
		 * Fires just inside the signup <form>, before the name/email fields.
		 * fair-audience uses this to contribute identity fragments (resume
		 * card, register-with-token prompt) without a parallel template.
		 *
		 * @param array $context Render context, see fair_events_signup_render_context.
		 */
		do_action( 'fair_events_signup_render_before_form', $context );
		?>

		<?php
		// Both fieldsets are rendered by the shared FairEvents\Services\SignupFieldsetRenderer
		// so the base render and the fair-events/v1/get-tickets/viewer-context
		// REST endpoint (personalized fragments, #1300) produce identical markup
		// for a given ticket-type/options set instead of templating it twice.
		$ticket_type_fieldset_html    = \FairEvents\Services\SignupFieldsetRenderer::ticket_type_fieldset(
			$ticket_types,
			$price_by_type_id,
			$active_sale_period,
			$sale_period_count,
			$show_ticket_price,
			$payments_unavailable,
			$form_id,
			(bool) $series_coverage,
			$sold_out_type_ids
		);
		$ticket_options_fieldset_html = \FairEvents\Services\SignupFieldsetRenderer::ticket_options_fieldset(
			$ticket_options,
			$ticket_types,
			$price_by_type_id,
			$minimum_activities,
			$show_option_prices,
			$payments_unavailable,
			$form_id,
			$sold_out_type_ids
		);
		echo $ticket_type_fieldset_html; // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- fully escaped inside the renderer.
		?>

		<?php
		// Shown, and checkout blocked, while nothing listed can be bought;
		// frontend.js keeps it current from the form's availability.
		?>
		<p class="form-row fair-events-sold-out-notice" role="status"<?php echo $purchase_availability['all_sold_out'] ? '' : ' hidden'; ?>>
			<?php esc_html_e( 'Sold out: no tickets are available right now.', 'fair-events' ); ?>
		</p>

		<?php
		// The date controls for the chosen ticket follow the ticket choices
		// directly; frontend.js shows the one that applies. Activities stay a
		// separate choice after them.
		?>
		<?php if ( $has_occurrence_dropdown ) : ?>
			<div class="form-row fair-events-occurrence-picker" style="display: none;">
				<label for="<?php echo esc_attr( $form_id ); ?>-occ" class="form-label">
					<?php esc_html_e( 'Choose a date', 'fair-events' ); ?>
				</label>
				<select id="<?php echo esc_attr( $form_id ); ?>-occ" name="event_date_id_single" class="form-input fair-events-occurrence-select">
					<?php foreach ( $occurrences_for_picker as $occ_index => $occ_row ) : ?>
						<?php
						$occ_label = \FairEvents\Helpers\DateRangeFormatter::format_timing( $occ_row['timing'] );
						$occ_full  = in_array( (int) $occ_row['id'], $full_date_ids, true );
						if ( $occ_full ) {
							$occ_label .= ' — ' . __( 'full', 'fair-events' );
						}
						if ( ! empty( $occ_row['signed_up'] ) ) {
							$occ_label .= ' — ' . __( 'already signed up', 'fair-events' );
						}
						?>
						<option value="<?php echo (int) $occ_row['id']; ?>" <?php echo $occ_index === $default_occurrence_index ? 'selected' : ''; ?> <?php echo $occ_full ? 'disabled' : ''; ?>>
							<?php echo esc_html( $occ_label ); ?>
						</option>
					<?php endforeach; ?>
				</select>
				<p class="fair-events-date-picker-note" hidden></p>
			</div>
		<?php endif; ?>

		<?php if ( $has_instance_picker ) : ?>
			<div class="form-row fair-events-instance-picker" style="display: none;">
				<fieldset class="fair-events-instance-fieldset">
					<legend class="form-label"><?php esc_html_e( 'Choose your dates', 'fair-events' ); ?></legend>
					<p class="fair-events-instance-picker-hint"></p>
					<?php foreach ( $occurrences_for_picker as $occ_row ) : ?>
						<?php
						$occ_label     = \FairEvents\Helpers\DateRangeFormatter::format_timing( $occ_row['timing'] );
						$occ_full      = in_array( (int) $occ_row['id'], $full_date_ids, true );
						$occ_signed_up = ! empty( $occ_row['signed_up'] );
						if ( $occ_full ) {
							$occ_label .= ' — ' . __( 'full', 'fair-events' );
						}
						if ( $occ_signed_up ) {
							$occ_label .= ' — ' . __( 'already signed up', 'fair-events' );
						}
						$checkbox_id = $form_id . '-inst-' . (int) $occ_row['id'];
						?>
						<label class="fair-events-instance-option" for="<?php echo esc_attr( $checkbox_id ); ?>">
							<input
								type="checkbox"
								name="event_date_ids[]"
								id="<?php echo esc_attr( $checkbox_id ); ?>"
								value="<?php echo (int) $occ_row['id']; ?>"
								class="form-checkbox"
								<?php echo $occ_full ? 'disabled' : ''; ?>
							/>
							<span class="fair-events-instance-option-text"><?php echo esc_html( $occ_label ); ?></span>
						</label>
					<?php endforeach; ?>
					<p class="fair-events-date-picker-note" hidden></p>
					<p class="fair-events-instance-limit-note" aria-live="polite" hidden></p>
				</fieldset>
			</div>
		<?php endif; ?>

		<?php if ( $series_coverage ) : ?>
			<div class="form-row fair-events-series-coverage" hidden>
				<span class="form-label"><?php esc_html_e( 'Dates included', 'fair-events' ); ?></span>
				<ul class="fair-events-series-coverage-list"></ul>
				<p class="fair-events-series-coverage-note" hidden></p>
			</div>
		<?php endif; ?>

		<?php
		echo $ticket_options_fieldset_html; // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- fully escaped inside the renderer.
		?>

		<?php // Name and optional surname, stored separately (#2215). ?>
		<div class="fair-events-name-fields">
			<div class="form-row">
				<label for="<?php echo esc_attr( $form_id ); ?>-name" class="form-label">
					<?php esc_html_e( 'Your Name', 'fair-events' ); ?>
					<span class="required-indicator" aria-hidden="true">*</span>
				</label>
				<input
					type="text"
					id="<?php echo esc_attr( $form_id ); ?>-name"
					name="name"
					class="form-input"
					value="<?php echo esc_attr( $prefill_name ); ?>"
					required
					maxlength="255"
					autocomplete="given-name"
				/>
			</div>

			<div class="form-row">
				<label for="<?php echo esc_attr( $form_id ); ?>-surname" class="form-label">
					<?php esc_html_e( 'Surname', 'fair-events' ); ?>
				</label>
				<input
					type="text"
					id="<?php echo esc_attr( $form_id ); ?>-surname"
					name="surname"
					class="form-input"
					value=""
					maxlength="255"
					autocomplete="family-name"
				/>
			</div>
		</div>

		<div class="form-row">
			<label for="<?php echo esc_attr( $form_id ); ?>-email" class="form-label">
				<?php esc_html_e( 'Your Email', 'fair-events' ); ?>
				<span class="required-indicator" aria-hidden="true">*</span>
			</label>
			<input
				type="email"
				id="<?php echo esc_attr( $form_id ); ?>-email"
				name="email"
				class="form-input"
				value="<?php echo esc_attr( $prefill_email ); ?>"
				required
				autocomplete="email"
			/>
		</div>

		<div class="form-row fair-events-quantity-row">
			<label for="<?php echo esc_attr( $form_id ); ?>-quantity" class="form-label">
				<?php esc_html_e( 'Quantity', 'fair-events' ); ?>
			</label>
			<input
				type="number"
				id="<?php echo esc_attr( $form_id ); ?>-quantity"
				name="quantity"
				class="form-input"
				value="1"
				min="1"
				max="<?php echo esc_attr( (string) \FairEvents\Services\PurchaseAvailability::MAX_TICKETS ); ?>"
				aria-describedby="<?php echo esc_attr( $form_id ); ?>-quantity-note"
			/>
			<p id="<?php echo esc_attr( $form_id ); ?>-quantity-note" class="fair-events-quantity-note" aria-live="polite" hidden></p>
		</div>

		<?php if ( $show_keep_informed ) : ?>
			<div class="form-row">
				<label class="form-checkbox-label">
					<input
						type="checkbox"
						name="mailing_opt_in"
						value="1"
						class="form-checkbox"
					/>
					<?php esc_html_e( 'Keep me informed about future events', 'fair-events' ); ?>
				</label>
			</div>
		<?php endif; ?>

		<?php if ( ! empty( $shared_blocks['conflicts'] ) ) : ?>
			<div class="form-row fair-events-signup-question-key-conflict" role="alert">
				<?php
				echo esc_html(
					sprintf(
						/* translators: %s: comma-separated question keys */
						_n(
							'This signup form can\'t be submitted: the question key %s is used by more than one question. Please let the organizer know.',
							'This signup form can\'t be submitted: the question keys %s are used by more than one question. Please let the organizer know.',
							count( $shared_blocks['conflicts'] ),
							'fair-events'
						),
						implode( ', ', $shared_blocks['conflicts'] )
					)
				);
				?>
			</div>
		<?php endif; ?>
		<?php if ( ! empty( $attributes['isEditorPreview'] ) ) : ?>
			<?php if ( '' !== trim( $shared_blocks['html'] ) ) : ?>
				<div class="fair-events-event-signup-shared-preview">
					<div class="fair-events-event-signup-shared-preview-label">
						<?php esc_html_e( 'Shown in every signup form (edit in Fair Events → Settings → Event Signup)', 'fair-events' ); ?>
					</div>
					<div class="fair-events-event-signup-questions fair-events-event-signup-shared-blocks" inert>
						<?php echo $shared_blocks['html']; // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- Rendered blocks, already escaped by their render callbacks. ?>
					</div>
				</div>
			<?php endif; ?>
			<div class="fair-events-event-signup-questions-slot"></div>
		<?php elseif ( '' !== trim( $content ) || '' !== trim( $shared_blocks['html'] ) ) : ?>
			<div class="fair-events-event-signup-questions">
				<?php if ( '' !== trim( $shared_blocks['html'] ) ) : ?>
					<div class="fair-events-event-signup-shared-blocks">
						<?php echo $shared_blocks['html']; // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- Rendered blocks, already escaped by their render callbacks. ?>
					</div>
				<?php endif; ?>
				<?php echo $content; // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- Inner blocks content is already escaped by WordPress. ?>
			</div>
		<?php endif; ?>

		<!-- Honeypot field (hidden from users, should remain empty) -->
		<input
			type="text"
			name="_honeypot"
			class="honeypot-field"
			tabindex="-1"
			autocomplete="off"
			aria-hidden="true"
		/>

		<?php
		/**
		 * Fires just inside the signup <form>, immediately before the submit
		 * button. fair-audience uses this to render a group discount note.
		 *
		 * @param array $context Render context, see fair_events_signup_render_context.
		 */
		do_action( 'fair_events_signup_render_before_submit', $context );
		?>

		<?php
		// The form's single checkout total, computed for the default state
		// (first enabled ticket type, quantity 1, no activities or occurrences
		// checked) so a paid default never paints as zero; frontend.js keeps it
		// in sync afterwards. .fair-events-signup-checkout-total with its
		// data-amount/data-currency is a documented tracking contract (see
		// readme.txt) — don't rename it. The row starts hidden and the submit
		// button disabled: frontend.js reveals the total together with an
		// enabled button once the viewer's pricing is known, so an amount is
		// never shown beside an action the visitor cannot take yet.
		$checkout_currency     = \FairEventsShared\Money::site_currency();
		$checkout_default_type = \FairEvents\Services\SignupFieldsetRenderer::resolve_first_enabled_type_id( $ticket_types, $price_by_type_id, $payments_unavailable, $sold_out_type_ids );
		$checkout_total        = 0.0;
		foreach ( $ticket_types as $ticket_type ) {
			if ( (int) $ticket_type->id === $checkout_default_type && ! $ticket_type->is_multiple_instances() ) {
				$checkout_total = max( 0.0, (float) ( $price_by_type_id[ $checkout_default_type ] ?? 0 ) );
			}
		}
		global $wp_locale;
		?>
		<?php if ( $series_coverage ) : ?>
			<?php
			// What the selected ticket covers, or why it can't be bought yet,
			// kept current by frontend.js from the form's state.
			?>
			<div class="form-row fair-events-signup-coverage-summary" role="status" aria-live="polite" hidden>
				<p class="fair-events-signup-coverage-summary-heading"></p>
				<ul class="fair-events-signup-coverage-summary-dates"></ul>
				<p class="fair-events-signup-coverage-summary-reason"></p>
			</div>
		<?php endif; ?>
		<div
			class="form-row fair-events-signup-checkout-total"
			data-amount="<?php echo esc_attr( \FairEventsShared\Money::format_value( $checkout_total ) ); ?>"
			data-currency="<?php echo esc_attr( $checkout_currency ); ?>"
			data-decimal-point="<?php echo esc_attr( $wp_locale->number_format['decimal_point'] ?? '.' ); ?>"
			data-thousands-sep="<?php echo esc_attr( $wp_locale->number_format['thousands_sep'] ?? ',' ); ?>"
			hidden
		>
			<span class="fair-events-signup-checkout-total-label"><?php esc_html_e( 'Total', 'fair-events' ); ?></span>
			<span class="fair-events-signup-checkout-total-amount" aria-live="polite" aria-atomic="true"><?php echo esc_html( \FairEventsShared\Money::format_display( $checkout_total, $checkout_currency ) ); ?></span>
		</div>

		<div class="form-row form-submit">
			<button type="submit" class="form-button wp-block-button__link wp-element-button is-disabled" disabled>
				<?php echo esc_html( $submit_button_text ); ?>
			</button>
		</div>

		<?php
		/**
		 * Fires just inside the signup <form>, after the submit button.
		 * fair-audience uses this to contribute identity fragments
		 * (request-link prompt, retry-payment card) without a parallel
		 * template.
		 *
		 * @param array $context Render context, see fair_events_signup_render_context.
		 */
		do_action( 'fair_events_signup_render_after_form', $context );
		?>
	</form>

	<div class="message-container" role="alert" aria-live="polite"></div>

	<?php echo wp_kses_post( \FairEvents\Services\Branding::block_html() ); ?>
<?php endif; ?>
</div>
