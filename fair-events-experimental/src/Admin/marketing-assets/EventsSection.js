/**
 * Marketing overview: the event dates that need marketing attention.
 *
 * Loads on its own, so the occasions above stay usable when this list
 * fails.
 *
 * @package FairEventsExperimental
 */

import { __, _n, sprintf } from '@wordpress/i18n';
import { useCallback, useEffect, useState } from '@wordpress/element';
import {
	AdminTable,
	AdminTableCell,
	AdminTableHeaderCell,
	ItemIdentity,
	TableMessage,
} from 'fair-events-shared/src/admin-table/index.js';
import { decodeEntityText } from 'fair-events-shared/src/event-utils.js';
import { formatSiteLocalDate } from 'fair-events-shared/src/dateTime.js';
import { listOverviewEvents } from './api.js';

/**
 * Text of an event date's asset column.
 *
 * @param {number} count Saved marketing and production assets.
 * @return {string} Pluralized count, or "Nothing prepared".
 */
export const assetSummary = ( count ) =>
	count > 0
		? sprintf(
				/* translators: %d: number of saved marketing and production assets */
				_n(
					'%d asset',
					'%d assets',
					count,
					'fair-events-experimental'
				),
				count
			)
		: __( 'Nothing prepared', 'fair-events-experimental' );

export default function EventsSection() {
	const [ events, setEvents ] = useState( null );
	const [ error, setError ] = useState( '' );

	const load = useCallback( () => {
		setError( '' );
		return listOverviewEvents()
			.then( setEvents )
			.catch( ( err ) =>
				setError(
					err?.message ||
						__(
							'The events could not be loaded. Check your connection and try again.',
							'fair-events-experimental'
						)
				)
			);
	}, [] );

	useEffect( () => {
		void load();
	}, [ load ] );

	const renderBody = () => {
		if ( error ) {
			return (
				<TableMessage
					status="error"
					onRetry={ load }
					retryLabel={ __( 'Try again', 'fair-events-experimental' ) }
				>
					{ error }
				</TableMessage>
			);
		}
		if ( ! events ) {
			return (
				<TableMessage status="loading">
					{ __( 'Loading events…', 'fair-events-experimental' ) }
				</TableMessage>
			);
		}
		if ( 0 === events.length ) {
			return (
				<TableMessage status="empty">
					{ __(
						'No event dates need marketing right now. Dates with saved assets, and dates in the next 30 days, appear here.',
						'fair-events-experimental'
					) }
				</TableMessage>
			);
		}
		return (
			<AdminTable
				caption={ __(
					'Event dates for marketing',
					'fair-events-experimental'
				) }
			>
				<thead>
					<tr>
						<AdminTableHeaderCell variant="identity">
							{ __( 'Event', 'fair-events-experimental' ) }
						</AdminTableHeaderCell>
						<AdminTableHeaderCell>
							{ __( 'Date', 'fair-events-experimental' ) }
						</AdminTableHeaderCell>
						<AdminTableHeaderCell>
							{ __( 'Assets', 'fair-events-experimental' ) }
						</AdminTableHeaderCell>
					</tr>
				</thead>
				<tbody>
					{ events.map( ( event ) => (
						<tr key={ event.id }>
							<AdminTableCell
								variant="identity"
								label={ __(
									'Event',
									'fair-events-experimental'
								) }
							>
								<ItemIdentity
									title={ decodeEntityText(
										event.title
									).trim() }
									fallback={ __(
										'(untitled event)',
										'fair-events-experimental'
									) }
									href={ event.manage_url }
								/>
							</AdminTableCell>
							<AdminTableCell
								label={ __(
									'Date',
									'fair-events-experimental'
								) }
							>
								{ event.start_date
									? formatSiteLocalDate( event.start_date )
									: __(
											'No date',
											'fair-events-experimental'
										) }
							</AdminTableCell>
							<AdminTableCell
								label={ __(
									'Assets',
									'fair-events-experimental'
								) }
							>
								{ assetSummary( event.asset_count ) }
							</AdminTableCell>
						</tr>
					) ) }
				</tbody>
			</AdminTable>
		);
	};

	return (
		<section aria-labelledby="fair-events-marketing-events-heading">
			<h2 id="fair-events-marketing-events-heading">
				{ __( 'Events', 'fair-events-experimental' ) }
			</h2>
			<p className="description">
				{ __(
					'Event dates with saved marketing or production assets, and dates starting in the next 30 days that have nothing prepared yet. Open a date to work on its marketing.',
					'fair-events-experimental'
				) }
			</p>
			{ renderBody() }
		</section>
	);
}
