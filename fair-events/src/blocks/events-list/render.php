<?php
/**
 * Events List Block - Server-side rendering
 *
 * @package FairEvents
 *
 * @var array    $attributes Block attributes.
 * @var string   $content    Block default content.
 * @var WP_Block $block      Block instance.
 */

defined( 'WPINC' ) || die;

use FairEvents\Helpers\EventsListSeries;
use FairEvents\Helpers\EventsListTimeFilters;
use FairEvents\Helpers\OccurrenceFields;
use FairEvents\Helpers\PatternResolver;
use FairEvents\Helpers\QueryHelper;
use FairEvents\Settings\Settings;
use FairEvents\Services\EventFeedProvider;

// Get block attributes.
$time_periods       = EventsListTimeFilters::normalize( $attributes );
$time_filter        = EventsListTimeFilters::mode( $time_periods );
$categories         = $attributes['categories'] ?? array();
$display_pattern    = $attributes['displayPattern'] ?? 'default';
$event_source_slugs = $attributes['eventSources'] ?? array();
$show_untranslated  = (bool) ( $attributes['showUntranslatedEvents'] ?? true );

$current_time = current_time( 'Y-m-d H:i:s' );

// Selected periods → [ range_start, range_end ] for the per-event provider
// path, and the equivalent fair_events_date_query args for the Query Loop
// path. Both read the canonical timing through EventTimingSql: Future
// ("upcoming") is start >= now, Current ("ongoing") is start <= now <= end,
// Past is end < now. A date without an end time ends with its end date, so
// it stays current through that day, and the Query Loop's Future keeps a
// date missing a time until then too. Several periods are their union (see
// EventsListTimeFilters); none selected shows no events without a query.
$has_time_periods = EventsListTimeFilters::MODE_NONE !== $time_filter;
if ( $has_time_periods ) {
	list( $range_start, $range_end ) = EventsListTimeFilters::provider_range( $time_periods, $current_time );
	$query_args_date_filter          = EventsListTimeFilters::query_date_filter( $time_periods, $current_time );
} else {
	$range_start            = null;
	$range_end              = null;
	$query_args_date_filter = true;
}
$query_order = EventsListTimeFilters::order( $time_periods );

$resolved = PatternResolver::resolve( $display_pattern );

// Hook in the QueryHelper filters for the Query Loop path. Registered
// unconditionally (and always removed below) so a Query Loop pattern nested
// inside another block on the page never picks up a stale filter left behind
// by an earlier, differently-configured events-list block.
add_filter( 'posts_join', array( 'FairEvents\\Helpers\\QueryHelper', 'join_dates_table' ), 10, 2 );
add_filter( 'posts_where', array( 'FairEvents\\Helpers\\QueryHelper', 'filter_by_dates' ), 10, 2 );
add_filter( 'posts_groupby', array( 'FairEvents\\Helpers\\QueryHelper', 'group_by_post' ), 10, 2 );
add_filter( 'posts_orderby', array( 'FairEvents\\Helpers\\QueryHelper', 'order_by_dates' ), 10, 2 );
// Polylang: each event resolves to its linked post in the page's language
// (#2796), or to its original post when the block shows untranslated events
// (#2877).
add_action( 'pre_get_posts', array( 'FairEvents\\Helpers\\QueryHelper', 'apply_translation_links' ), 20 );
// Polylang: unassigned event posts count as default-language posts (#2786).
add_action( 'pre_get_posts', array( 'FairEvents\\Helpers\\QueryHelper', 'apply_language_fallback' ), 20 );
add_filter( 'posts_where', array( 'FairEvents\\Helpers\\QueryHelper', 'filter_language_fallback_types' ), 10, 2 );

$query_args = array(
	'post_type'                        => Settings::get_enabled_post_types(),
	'posts_per_page'                   => -1,
	'fair_events_date_query'           => $query_args_date_filter,
	'fair_events_order'                => $query_order,
	QueryHelper::LANGUAGE_FALLBACK_VAR => true,
	QueryHelper::SHOW_UNTRANSLATED_VAR => $show_untranslated,
);

if ( ! empty( $categories ) ) {
	// phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_tax_query
	$query_args['tax_query'] = array(
		array(
			'taxonomy'         => 'category',
			'field'            => 'term_id',
			'terms'            => QueryHelper::resolve_categories( (array) $categories ),
			'include_children' => false,
		),
	);
}

$query_loop_filter_callback = function ( $query, $block ) use ( $query_args ) { // phpcs:ignore Generic.CodeAnalysis.UnusedFunctionParameter.FoundAfterLastUsed -- $block is part of the query_loop_block_query_vars filter signature.
	$enabled_post_types = Settings::get_enabled_post_types();
	$query_post_type    = $query['post_type'] ?? '';

	$is_event_query = is_array( $query_post_type )
		? ! empty( array_intersect( $query_post_type, $enabled_post_types ) )
		: in_array( $query_post_type, $enabled_post_types, true );

	if ( $is_event_query ) {
		$query['fair_events_date_query']             = $query_args['fair_events_date_query'];
		$query['fair_events_order']                  = $query_args['fair_events_order'];
		$query[ QueryHelper::LANGUAGE_FALLBACK_VAR ] = true;
		$query[ QueryHelper::SHOW_UNTRANSLATED_VAR ] = $query_args[ QueryHelper::SHOW_UNTRANSLATED_VAR ];
		if ( isset( $query_args['tax_query'] ) ) {
			// phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_tax_query
			$query['tax_query'] = $query_args['tax_query'];
		}
	}

	return $query;
};

add_filter( 'query_loop_block_query_vars', $query_loop_filter_callback, 10, 2 );

$events_query = null;
$occurrences  = array();

// With no periods selected, neither path queries and the block shows its
// empty state.
if ( $has_time_periods && PatternResolver::TYPE_QUERY_LOOP === $resolved['type'] ) {
	$events_query = new WP_Query( $query_args );
} elseif ( $has_time_periods && PatternResolver::TYPE_PER_EVENT === $resolved['type'] ) {
	$occurrences = ( new EventFeedProvider() )->get_occurrences(
		$range_start,
		$range_end,
		array(
			'categories'           => $categories,
			'event_source_slugs'   => is_array( $event_source_slugs ) ? $event_source_slugs : array(),
			'follow_page_language' => true,
			'show_untranslated'    => $show_untranslated,
		)
	);

	// The provider sorts ascending; 'past' displays most recent first. Its
	// range is an overlap check, so it also returns dates that have started
	// but not ended; those are not past yet (SessionStatus::has_ended()).
	if ( 'past' === $time_filter ) {
		$now         = new \DateTimeImmutable( $current_time, wp_timezone() );
		$occurrences = array_reverse(
			array_values(
				array_filter(
					$occurrences,
					static function ( $occurrence ) use ( $now ) {
						return empty( $occurrence['timing'] ) || \FairEvents\Helpers\SessionStatus::has_ended( $occurrence['timing'], $now );
					}
				)
			)
		);
	}

	if ( 'upcoming' === $time_filter ) {
		$occurrences = EventsListSeries::upcoming( $occurrences, $current_time );
	}

	// A combination narrows the provider's candidate range once per date,
	// so a date matching two periods appears once.
	if ( EventsListTimeFilters::MODE_COMBINED === $time_filter ) {
		$occurrences = array_values(
			array_filter(
				$occurrences,
				static function ( $occurrence ) use ( $time_periods, $current_time ) {
					return EventsListTimeFilters::matches( $occurrence, $time_periods, $current_time );
				}
			)
		);
	}
}
?>

<div <?php echo wp_kses_post( get_block_wrapper_attributes() ); ?>>
	<?php if ( PatternResolver::TYPE_UNAVAILABLE === $resolved['type'] ) : ?>
		<p class="events-list-unavailable-pattern">
			<?php esc_html_e( 'The selected display pattern is no longer available. Choose a different pattern to display these events.', 'fair-events' ); ?>
		</p>
	<?php elseif ( PatternResolver::TYPE_QUERY_LOOP === $resolved['type'] ) : ?>
		<?php if ( $events_query && $events_query->have_posts() ) : ?>
			<?php
			EventsListSeries::push_context(
				array(
					'mode'        => EventsListSeries::MODE_QUERY_LOOP,
					'time_filter' => $time_filter,
					'now'         => $current_time,
				)
			);
			// Load the date rows of the posts the layout's Query Loop renders
			// together, instead of once per post.
			add_filter( 'the_posts', array( EventsListSeries::class, 'preload_for_query' ), 10, 2 );
			$parsed_blocks = parse_blocks( $resolved['content'] );
			foreach ( $parsed_blocks as $parsed_block ) {
				echo wp_kses_post( render_block( $parsed_block ) );
			}
			remove_filter( 'the_posts', array( EventsListSeries::class, 'preload_for_query' ), 10 );
			EventsListSeries::pop_context();
			?>
		<?php else : ?>
			<p class="no-events">
				<?php esc_html_e( 'No events found.', 'fair-events' ); ?>
			</p>
		<?php endif; ?>
	<?php elseif ( empty( $occurrences ) ) : ?>
		<p class="no-events">
			<?php esc_html_e( 'No events found.', 'fair-events' ); ?>
		</p>
	<?php else : ?>
		<?php
		foreach ( $occurrences as $occurrence ) {
			$is_external_source = in_array( $occurrence['source'], array( 'ical', 'api' ), true );

			$event_classes = array( 'event-list-item' );
			$event_style   = '';

			if ( $is_external_source ) {
				$event_classes[] = 'is-ical';
				$event_color     = ! empty( $occurrence['source_color'] ) ? $occurrence['source_color'] : '#4caf50';

				if ( preg_match( '/^#[0-9A-Fa-f]{3,6}$/', $event_color ) ) {
					$bg_color_value = $event_color;
				} else {
					$bg_color_value = 'var(--wp--preset--color--' . esc_attr( $event_color ) . ')';
				}

				$event_style = '--event-bg-color: ' . $bg_color_value . '; --event-text-color: #ffffff;';
			} elseif ( 'standalone' === $occurrence['source'] ) {
				$event_classes[] = 'is-standalone';
			} else {
				$event_classes[] = 'is-wordpress';
			}

			if ( ! empty( $occurrence['is_draft'] ) ) {
				$event_classes[] = 'is-draft';
			}

			echo '<div class="' . esc_attr( implode( ' ', $event_classes ) ) . '"' . ( '' !== $event_style ? ' style="' . esc_attr( $event_style ) . '"' : '' ) . '>';

			$is_post_occurrence = 'post' === $occurrence['source'] && ! empty( $occurrence['event_id'] );

			if ( $is_post_occurrence ) {
				// Retain post context so a per-event pattern can also use
				// native post blocks (wp:post-title, wp:post-featured-image, …)
				// alongside the {{token}} placeholders.
				// phpcs:ignore WordPress.WP.GlobalVariablesOverride.Prohibited
				$GLOBALS['post'] = get_post( $occurrence['event_id'] );
				setup_postdata( $GLOBALS['post'] );
			}

			EventsListSeries::push_context(
				array(
					'mode'        => EventsListSeries::MODE_OCCURRENCE,
					'time_filter' => $time_filter,
					'occurrence'  => $occurrence,
				)
			);
			$occurrence_content = OccurrenceFields::render( $occurrence, $resolved['content'] );
			$parsed_blocks      = parse_blocks( $occurrence_content );
			foreach ( $parsed_blocks as $parsed_block ) {
				echo wp_kses_post( render_block( $parsed_block ) );
			}
			EventsListSeries::pop_context();

			if ( $is_post_occurrence ) {
				wp_reset_postdata();
			}

			echo '</div>';
		}
		?>
	<?php endif; ?>
</div>

<?php
remove_filter( 'posts_join', array( 'FairEvents\\Helpers\\QueryHelper', 'join_dates_table' ), 10 );
remove_filter( 'posts_where', array( 'FairEvents\\Helpers\\QueryHelper', 'filter_by_dates' ), 10 );
remove_filter( 'posts_groupby', array( 'FairEvents\\Helpers\\QueryHelper', 'group_by_post' ), 10 );
remove_filter( 'posts_orderby', array( 'FairEvents\\Helpers\\QueryHelper', 'order_by_dates' ), 10 );
remove_action( 'pre_get_posts', array( 'FairEvents\\Helpers\\QueryHelper', 'apply_translation_links' ), 20 );
remove_action( 'pre_get_posts', array( 'FairEvents\\Helpers\\QueryHelper', 'apply_language_fallback' ), 20 );
remove_filter( 'posts_where', array( 'FairEvents\\Helpers\\QueryHelper', 'filter_language_fallback_types' ), 10 );
remove_filter( 'query_loop_block_query_vars', $query_loop_filter_callback, 10 );

wp_reset_postdata();
