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
 * Inspector control choosing the closed-sales pattern.
 *
 * @param {Object}   props
 * @param {number}   props.value    Selected pattern ID, 0 for the standard notice.
 * @param {Function} props.onChange Called with the new pattern ID.
 * @return {Element} The control.
 */
export default function ClosedSalesPatternControl( { value, onChange } ) {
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
		{ label: __( 'Standard notice', 'fair-events' ), value: '0' },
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
	// instead of letting the dropdown silently show "Standard notice".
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
				label={ __( 'Closed sales pattern', 'fair-events' ) }
				value={ String( selectedId ) }
				options={ options }
				onChange={ ( next ) => onChange( Number( next ) || 0 ) }
				help={ __(
					'Shown instead of the standard notice once online ticket sales for this event have closed. Choose a published synced pattern; edits to the pattern appear on every page that uses it.',
					'fair-events'
				) }
			/>
			{ isUnavailable && (
				<Notice status="warning" isDismissible={ false }>
					{ __(
						'The selected pattern is no longer available, so visitors see the standard notice. Choose another pattern or the standard notice.',
						'fair-events'
					) }
				</Notice>
			) }
		</>
	);
}
