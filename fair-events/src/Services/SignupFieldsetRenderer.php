<?php
/**
 * Signup ticket-type / ticket-options fieldset renderer.
 *
 * @package FairEvents
 */

namespace FairEvents\Services;

defined( 'WPINC' ) || die;

/**
 * Renders the Event Signup form's two ticket-selection fieldsets as
 * self-contained HTML fragments, shared between the block's base render
 * (render.php, cache-safe baseline) and the viewer-context REST endpoint
 * (GetTicketsController::get_viewer_context(), personalized fragments) so
 * both produce identical markup for a given ticket-type/options set instead
 * of maintaining the templating logic twice.
 */
class SignupFieldsetRenderer {

	/**
	 * Resolve the first ticket type that can be chosen: not blocked by a
	 * payments-unavailable price and not sold out, matching the radio
	 * pre-selection shown on first paint.
	 *
	 * @param object[] $ticket_types         Ticket type objects.
	 * @param float[]  $price_by_type_id     Ticket-type ID => resolved price.
	 * @param bool     $payments_unavailable Whether online payments can't be collected right now.
	 * @param int[]    $sold_out_type_ids    Ticket types with no place left (see PurchaseAvailability).
	 * @return int|null
	 */
	public static function resolve_first_enabled_type_id( array $ticket_types, array $price_by_type_id, $payments_unavailable, array $sold_out_type_ids = array() ) {
		$sold_out = array_map( 'intval', $sold_out_type_ids );
		foreach ( $ticket_types as $ticket_type ) {
			$type_id    = (int) $ticket_type->id;
			$type_price = $price_by_type_id[ $type_id ] ?? null;
			if ( in_array( $type_id, $sold_out, true ) ) {
				continue;
			}
			if ( ! ( $payments_unavailable && null !== $type_price && $type_price > 0 ) ) {
				return $type_id;
			}
		}
		return null;
	}

	/**
	 * Render the tickets of one purchase for its payment confirmation: each
	 * ticket's type with the activities chosen for it. frontend.js builds the
	 * same markup when the confirmation arrives while the page is open.
	 *
	 * @param array $tickets One entry per ticket: 'ticket_type' (name, may be '')
	 *                       and 'activities' (names), see SignupPaymentState::purchase_tickets().
	 * @return string HTML, or '' when the purchase has no tickets to describe.
	 */
	public static function purchase_summary( array $tickets ) {
		if ( empty( $tickets ) ) {
			return '';
		}

		$html  = '<div class="fair-events-get-tickets-callback-purchase">';
		$html .= '<p class="fair-events-get-tickets-callback-purchase-label">' . esc_html__( 'This purchase:', 'fair-events' ) . '</p>';
		$html .= '<ul class="fair-events-get-tickets-callback-purchase-tickets">';
		foreach ( $tickets as $ticket ) {
			$type_name = (string) ( $ticket['ticket_type'] ?? '' );
			$html     .= '<li>' . esc_html( '' !== $type_name ? $type_name : __( 'Ticket', 'fair-events' ) );
			if ( ! empty( $ticket['activities'] ) ) {
				$html .= '<ul>';
				foreach ( $ticket['activities'] as $activity_name ) {
					$html .= '<li>' . esc_html( $activity_name ) . '</li>';
				}
				$html .= '</ul>';
			}
			$html .= '</li>';
		}
		$html .= '</ul></div>';

		return $html;
	}

	/**
	 * Render the "Choose ticket type" fieldset.
	 *
	 * @param object[]    $ticket_types         Ticket type objects for this event date.
	 * @param float[]     $price_by_type_id     Ticket-type ID => resolved price.
	 * @param object|null $active_sale_period   Active sale period row, or null.
	 * @param int         $sale_period_count    Number of configured sale periods.
	 * @param bool        $show_ticket_price    Whether to show the price in each option's label.
	 * @param bool        $payments_unavailable Whether online payments can't be collected right now.
	 * @param string      $form_id              Unique prefix for input/label IDs.
	 * @param bool        $is_series            Whether the form offers series dates: each option then says which dates it covers and what its price is for.
	 * @param int[]       $sold_out_type_ids    Ticket types with no place left: listed with a Sold out label, and not selectable.
	 * @return string HTML, or '' when there are no ticket types.
	 */
	public static function ticket_type_fieldset( array $ticket_types, array $price_by_type_id, $active_sale_period, $sale_period_count, $show_ticket_price, $payments_unavailable, $form_id, $is_series = false, array $sold_out_type_ids = array() ) {
		if ( empty( $ticket_types ) ) {
			return '';
		}

		$sold_out              = array_map( 'intval', $sold_out_type_ids );
		$first_enabled_type_id = self::resolve_first_enabled_type_id( $ticket_types, $price_by_type_id, $payments_unavailable, $sold_out );

		ob_start();
		?>
		<div class="form-row">
			<fieldset class="fair-events-ticket-fieldset">
				<legend class="form-label"><?php esc_html_e( 'Choose ticket type', 'fair-events' ); ?></legend>
				<?php if ( $active_sale_period && $sale_period_count > 1 ) : ?>
					<p class="fair-events-sale-period-context">
						<?php
						printf(
							/* translators: %s: active ticket sale period name. */
							esc_html__( 'You’re seeing %s prices.', 'fair-events' ),
							esc_html( $active_sale_period->name )
						);
						?>
					</p>
				<?php endif; ?>
				<?php foreach ( $ticket_types as $ticket_type ) : ?>
					<?php
					$type_id          = (int) $ticket_type->id;
					$type_price       = $price_by_type_id[ $type_id ] ?? null;
					$type_unavailable = $payments_unavailable && null !== $type_price && $type_price > 0;
					$label            = $ticket_type->name;
					// A series ticket's price is explained beside its coverage
					// below instead of in the name line.
					if ( $show_ticket_price && null !== $type_price && ! $is_series ) {
						$label .= ' — ' . \FairEventsShared\Money::format_inline( $type_price );
					}
					if ( $type_unavailable ) {
						$label .= ' — ' . __( 'ticket sales temporarily unavailable', 'fair-events' );
					}
					$coverage      = $is_series ? self::scope_description( $ticket_type, $show_ticket_price ? $type_price : null ) : null;
					$radio_id      = $form_id . '-ticket-type-' . $type_id;
					$type_sold_out = in_array( $type_id, $sold_out, true );
					// frontend.js keeps the label and the radio current from
					// the form's availability; this is the first paint.
					$sold_out_tag = '<span class="fair-events-ticket-option-sold-out"' . ( $type_sold_out ? '' : ' hidden' ) . '> — ' . esc_html__( 'Sold out', 'fair-events' ) . '</span>';
					?>
					<label class="fair-events-ticket-option<?php echo $coverage ? ' has-scope' : ''; ?><?php echo $type_sold_out ? ' is-sold-out' : ''; ?>" for="<?php echo esc_attr( $radio_id ); ?>">
						<input
							type="radio"
							id="<?php echo esc_attr( $radio_id ); ?>"
							name="ticket_type_id"
							value="<?php echo esc_attr( $type_id ); ?>"
							data-ticket-name="<?php echo esc_attr( $ticket_type->name ); ?>"
							data-ticket-price="<?php echo esc_attr( null !== $type_price ? \FairEventsShared\Money::format_value( $type_price ) : '' ); ?>"
							data-recurrence-scope="<?php echo esc_attr( $ticket_type->recurrence_scope ); ?>"
							data-min-instances="<?php echo esc_attr( (string) $ticket_type->minimum_instances ); ?>"
							data-min-activities="<?php echo esc_attr( (string) $ticket_type->minimum_activities ); ?>"
							data-activities-enabled="<?php echo ! isset( $ticket_type->activities_enabled ) || $ticket_type->activities_enabled ? '1' : '0'; ?>"
							data-kind="<?php echo esc_attr( $ticket_type->kind ?? 'standard' ); ?>"
							data-max-activities="<?php echo esc_attr( ! isset( $ticket_type->maximum_activities ) ? '' : (string) $ticket_type->maximum_activities ); ?>"
							<?php echo $type_unavailable ? 'data-payments-unavailable="1"' : ''; ?>
							<?php echo $type_unavailable || $type_sold_out ? 'disabled' : ''; ?>
							<?php echo $type_id === $first_enabled_type_id ? 'checked' : ''; ?>
						/>
						<?php if ( $coverage ) : ?>
							<span class="fair-events-ticket-option-details">
								<span class="fair-events-ticket-option-name"><?php echo esc_html( $label ); ?><?php echo $sold_out_tag; // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- built from escaped parts above. ?></span>
								<span class="fair-events-ticket-option-scope">
									<strong><?php echo esc_html( $coverage['scope'] ); ?></strong>
									<?php if ( '' !== $coverage['price'] ) : ?>
										<span class="fair-events-ticket-option-scope-price"><?php echo esc_html( $coverage['price'] ); ?></span>
									<?php endif; ?>
								</span>
							</span>
						<?php else : ?>
							<span class="fair-events-ticket-option-label"><?php echo esc_html( $label ); ?><?php echo $sold_out_tag; // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- built from escaped parts above. ?></span>
						<?php endif; ?>
					</label>
				<?php endforeach; ?>
			</fieldset>
		</div>
		<?php
		return ob_get_clean();
	}

	/**
	 * What a series ticket covers, and what its price is for.
	 *
	 * @param object     $ticket_type Ticket type.
	 * @param float|null $price       Price to explain, or null when prices are not shown.
	 * @return array{scope: string, price: string}
	 */
	private static function scope_description( $ticket_type, $price ) {
		$formatted = null !== $price ? \FairEventsShared\Money::format_inline( $price ) : null;

		if ( 'whole_series' === ( $ticket_type->recurrence_scope ?? '' ) ) {
			return array(
				'scope' => __( 'Whole series', 'fair-events' ),
				/* translators: %s: formatted ticket price */
				'price' => null !== $formatted ? sprintf( __( '%s for the whole series', 'fair-events' ), $formatted ) : '',
			);
		}

		if ( 'multiple_instances' === ( $ticket_type->recurrence_scope ?? '' ) ) {
			return array(
				'scope' => __( 'Selected dates', 'fair-events' ),
				/* translators: %s: formatted ticket price */
				'price' => null !== $formatted ? sprintf( __( '%s per date', 'fair-events' ), $formatted ) : '',
			);
		}

		return array(
			'scope' => __( 'One date', 'fair-events' ),
			/* translators: %s: formatted ticket price */
			'price' => null !== $formatted ? sprintf( __( '%s per date', 'fair-events' ), $formatted ) : '',
		);
	}

	/**
	 * Render the "Select activities" fieldset.
	 *
	 * @param array    $ticket_options       Activity option rows ([ id, name, short_name, price, is_full ]).
	 * @param object[] $ticket_types         Ticket type objects, used to resolve the preselected type's own minimum-activities.
	 * @param float[]  $price_by_type_id     Ticket-type ID => resolved price.
	 * @param int      $minimum_activities   Event-date global minimum-activities requirement.
	 * @param bool     $show_option_prices   Whether to show each option's add-on price tag.
	 * @param bool     $payments_unavailable Whether online payments can't be collected right now.
	 * @param string   $form_id              Unique prefix for input/label IDs.
	 * @param int[]    $sold_out_type_ids    Ticket types with no place left, never preselected.
	 * @return string HTML, or '' when there are no activity options.
	 */
	public static function ticket_options_fieldset( array $ticket_options, array $ticket_types, array $price_by_type_id, $minimum_activities, $show_option_prices, $payments_unavailable, $form_id, array $sold_out_type_ids = array() ) {
		if ( empty( $ticket_options ) ) {
			return '';
		}

		$first_enabled_type_id = self::resolve_first_enabled_type_id( $ticket_types, $price_by_type_id, $payments_unavailable, $sold_out_type_ids );

		$preselected_type = null;
		if ( ! empty( $first_enabled_type_id ) ) {
			foreach ( $ticket_types as $tt_preselected ) {
				if ( (int) $tt_preselected->id === $first_enabled_type_id ) {
					$preselected_type = $tt_preselected;
					break;
				}
			}
		}

		$initial_enabled        = ! $preselected_type || ( ( ! isset( $preselected_type->activities_enabled ) || $preselected_type->activities_enabled ) && 'multiple_instances' !== ( $preselected_type->recurrence_scope ?? '' ) );
		$initial_min_activities = $preselected_type ? (int) $preselected_type->minimum_activities : (int) $minimum_activities;
		$initial_impossible     = $initial_enabled && $initial_min_activities > count( array_filter( $ticket_options, fn( $option ) => empty( $option['is_full'] ) ) );

		ob_start();
		?>
		<div class="form-row"<?php echo $initial_enabled ? '' : ' style="display: none;"'; // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- static literal. ?>>
			<fieldset class="fair-events-ticket-options">
				<legend class="form-label"><?php esc_html_e( 'Select activities', 'fair-events' ); ?></legend>
				<?php
					$hint_text = $initial_min_activities > 0
						? sprintf(
							/* translators: %d: minimum number of activities required */
							_n(
								'Please select at least %d activity to sign up.',
								'Please select at least %d activities to sign up.',
								$initial_min_activities,
								'fair-events'
							),
							$initial_min_activities
						)
						: '';
					$hint_style = $initial_min_activities > 0 ? '' : ' style="display: none;"';
				?>
					<p class="fair-events-ticket-options-min-hint"<?php echo $hint_style; // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- static literal. ?>>
						<?php echo esc_html( $hint_text ); ?>
					</p>
				<p class="fair-events-ticket-options-max-hint" style="display: none;"></p>
				<p class="fair-events-ticket-options-unavailable"<?php echo $initial_impossible ? '' : ' style="display: none;"'; // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- static literal. ?>>
					<?php esc_html_e( 'Signup is unavailable because too few extensions can currently be selected.', 'fair-events' ); ?>
				</p>
				<?php foreach ( $ticket_options as $opt ) : ?>
					<?php
					$opt_label   = $opt['name'];
					$opt_is_full = ! empty( $opt['is_full'] );
					if ( $opt_is_full ) {
						$opt_label .= ' — ' . __( 'full', 'fair-events' );
					}
					$opt_checkbox_id = $form_id . '-opt-' . (int) $opt['id'];
					$opt_classes     = 'fair-events-ticket-option-item';
					if ( $opt_is_full ) {
						$opt_classes .= ' fair-events-ticket-option-full';
					}
					?>
					<label class="<?php echo esc_attr( $opt_classes ); ?>" for="<?php echo esc_attr( $opt_checkbox_id ); ?>">
						<input
							type="checkbox"
							name="ticket_option_ids[]"
							id="<?php echo esc_attr( $opt_checkbox_id ); ?>"
							value="<?php echo (int) $opt['id']; ?>"
							class="form-checkbox"
							data-option-price="<?php echo esc_attr( \FairEventsShared\Money::format_value( $opt['price'] ) ); ?>"
							data-option-name="<?php echo esc_attr( $opt['name'] ); ?>"
							data-legacy-offered="<?php echo ! isset( $opt['legacy'] ) || $opt['legacy'] ? '1' : '0'; ?>"
							data-option-short-name="<?php echo esc_attr( $opt['short_name'] ?? '' ); ?>"
							<?php echo $opt_is_full ? 'disabled' : ''; ?>
						/>
						<span class="fair-events-ticket-option-text">
							<?php echo esc_html( $opt_label ); ?>
							<?php if ( $show_option_prices && 0.0 !== (float) $opt['price'] ) : ?>
								<span class="fair-events-ticket-option-addon" style="display: none;">
									<?php if ( $opt['price'] > 0 ) : ?>
										<?php
										printf(
											/* translators: %s: formatted add-on price */
											esc_html__( '+%s', 'fair-events' ),
											esc_html( \FairEventsShared\Money::format_inline( $opt['price'] ) )
										);
										?>
									<?php else : ?>
										<?php
										printf(
											/* translators: %s: formatted add-on price */
											esc_html__( '-%s', 'fair-events' ),
											esc_html( \FairEventsShared\Money::format_inline( abs( $opt['price'] ) ) )
										);
										?>
									<?php endif; ?>
								</span>
							<?php endif; ?>
						</span>
					</label>
				<?php endforeach; ?>
			</fieldset>
		</div>
		<?php
		return ob_get_clean();
	}
}
