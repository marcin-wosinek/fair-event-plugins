/**
 * Closed sales pattern selector for the Event Signup block (#2621).
 *
 * Lists the site's published, unprotected synced patterns. render.php
 * applies the same eligibility rules on the server, so a pattern that is
 * offered here is one visitors can actually see.
 *
 * @package FairEvents
 */

import { Notice, SelectControl } from '@wordpress/components';
import { useSelect } from '@wordpress/data';
import { __, sprintf } from '@wordpress/i18n';

const PATTERN_QUERY = { per_page: -1, status: 'publish' };

/**
 * Whether a `wp_block` REST record is a pattern render.php will show.
 *
 * @param {Object} pattern REST record (edit context).
 * @return {boolean} True for a published, unprotected, synced pattern.
 */
export function isEligibleClosedSalesPattern( pattern ) {
	const syncStatus =
		pattern.wp_pattern_sync_status ??
		pattern.meta?.wp_pattern_sync_status ??
		'';
	return (
		pattern.status === 'publish' &&
		! pattern.password &&
		! pattern.content?.protected &&
		syncStatus !== 'unsynced'
	);
}

/**
 * Control choosing a closed-sales pattern: in the block inspector, and for
 * the defaults in Settings → Event Signup (#2672).
 *
 * @param {Object}   props
 * @param {number}   props.value                Selected pattern ID, 0 for none.
 * @param {Function} props.onChange             Called with the new pattern ID.
 * @param {string}   [props.label]              Control label.
 * @param {string}   [props.emptyLabel]         Label of the "no pattern" choice: what applies without one.
 * @param {string}   [props.help]               Help text.
 * @param {string}   [props.unavailableMessage] Warning for a saved pattern that is no longer available, naming what visitors see instead.
 * @param {boolean}  [props.disabled]           Whether the control is disabled.
 * @return {Element} The control.
 */
export default function ClosedSalesPatternControl( {
	value,
	onChange,
	label = __( 'Closed sales pattern', 'fair-events' ),
	emptyLabel = __( 'Use defaults', 'fair-events' ),
	help = __(
		'Shown instead of the standard notice once online ticket sales for this event have closed. Choose a published synced pattern; edits to the pattern appear on every page that uses it. Without a choice, the default from Settings → Event Signup applies, or the standard notice.',
		'fair-events'
	),
	unavailableMessage = __(
		'The selected pattern is no longer available, so visitors see the default from Settings → Event Signup, or the standard notice. Choose another pattern or use the defaults.',
		'fair-events'
	),
	disabled = false,
} ) {
	const selectedId = Number( value ) || 0;

	const { patterns, isResolved } = useSelect( ( select ) => {
		const core = select( 'core' );
		return {
			patterns:
				core.getEntityRecords(
					'postType',
					'wp_block',
					PATTERN_QUERY
				) || [],
			isResolved: core.hasFinishedResolution( 'getEntityRecords', [
				'postType',
				'wp_block',
				PATTERN_QUERY,
			] ),
		};
	}, [] );

	const options = [
		{ label: emptyLabel, value: '0' },
		...patterns
			.filter( isEligibleClosedSalesPattern )
			.map( ( pattern ) => ( {
				label:
					pattern.title?.raw ||
					pattern.title?.rendered ||
					sprintf(
						/* translators: %d: pattern ID. */
						__( 'Untitled pattern (#%d)', 'fair-events' ),
						pattern.id
					),
				value: String( pattern.id ),
			} ) ),
	];

	// Keep a saved choice visible when it is not (or not yet) in the list,
	// instead of letting the dropdown silently show the empty choice.
	const isListed = options.some(
		( option ) => option.value === String( selectedId )
	);
	const isUnavailable = selectedId > 0 && ! isListed && isResolved;
	if ( selectedId > 0 && ! isListed ) {
		options.push( {
			label: isUnavailable
				? sprintf(
						/* translators: %d: pattern ID. */
						__( 'Unavailable pattern (#%d)', 'fair-events' ),
						selectedId
					)
				: sprintf(
						/* translators: %d: pattern ID. */
						__( 'Pattern #%d', 'fair-events' ),
						selectedId
					),
			value: String( selectedId ),
		} );
	}

	return (
		<>
			<SelectControl
				label={ label }
				value={ String( selectedId ) }
				options={ options }
				onChange={ ( next ) => onChange( Number( next ) || 0 ) }
				help={ help }
				disabled={ disabled }
			/>
			{ isUnavailable && (
				<Notice status="warning" isDismissible={ false }>
					{ unavailableMessage }
				</Notice>
			) }
		</>
	);
}
