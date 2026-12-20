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
import { unpublishedText } from '../../utils/marketingChannels.js';
import { listOverviewEvents } from './api.js';

/**
 * Text of an event date's marketing column: its deliverables per phase
 * (#2733), with the same wording as the date's Marketing tab. Each
 * deliverable counts at most once in each phase and can be in both.
 *
 * @param {Object} phases                  Deliverables per phase.
 * @param {number} phases.production       In Production.
 * @param {number} phases.ready_to_publish Ready to publish.
 * @param {number} unpublished             Ready items whose approved version has no publication record (#2746).
 * @return {string} Counts, or "Nothing prepared".
 */
export const phaseSummary = ( phases, unpublished = 0 ) => {
	const production = phases?.production || 0;
	const ready = phases?.ready_to_publish || 0;
	if ( ! production && ! ready ) {
		return __( 'Nothing prepared', 'fair-events-experimental' );
	}
	return [
		sprintf(
			/* translators: %d: number of deliverables in production */
			_n(
				'%d in Production',
				'%d in Production',
				production,
				'fair-events-experimental'
			),
			production
		),
		sprintf(
			/* translators: %d: number of deliverables ready to publish */
			_n(
				'%d ready to publish',
				'%d ready to publish',
				ready,
				'fair-events-experimental'
			),
			ready
		),
		unpublished > 0 && unpublishedText( unpublished ),
	]
		.filter( Boolean )
		.join( ' · ' );
};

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
							{ __( 'Marketing', 'fair-events-experimental' ) }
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
									'Marketing',
									'fair-events-experimental'
								) }
							>
								{ phaseSummary(
									event.phases,
									event.unpublished
								) }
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
