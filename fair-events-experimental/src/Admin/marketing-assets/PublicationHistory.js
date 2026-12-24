/**
 * Publication history (#2746): every record of every item, including items,
 * event dates and occasions removed since.
 *
 * @package FairEventsExperimental
 */

import { __, _n, sprintf } from '@wordpress/i18n';
import { useCallback, useEffect, useRef, useState } from '@wordpress/element';
import {
	Button,
	Notice,
	Panel,
	PanelBody,
	__experimentalVStack as VStack,
} from '@wordpress/components';
import {
	AdminTable,
	AdminTableCell,
	AdminTableHeaderCell,
	ItemIdentity,
	ListHeader,
	ListPagination,
	ListToolbar,
	ResultCount,
	RowActions,
	StatusLabel,
	TableMessage,
	pageRange,
} from 'fair-events-shared/src/admin-table/index.js';
import { formatDateOnly } from 'fair-events-shared/src/dateTime.js';
import {
	PublicationDialogs,
	RecordedVersion,
	usePublicationDialogs,
} from '../components/PublicationRecords.js';
import { channelName } from '../../utils/marketingChannels.js';
import { listPublications } from './api.js';

export const PER_PAGE = 20;

/**
 * Event date or occasion of a record, as it was named when recorded.
 *
 * @param {Object} owner Owner.
 * @return {string} Name, with the day of an event date.
 */
const ownerText = ( owner ) =>
	[
		owner.name || __( '(untitled)', 'fair-events-experimental' ),
		owner.date && formatDateOnly( owner.date ),
	]
		.filter( Boolean )
		.join( ' · ' );

export default function PublicationHistory( { onBack } ) {
	const [ page, setPage ] = useState( 1 );
	const [ list, setList ] = useState( null );
	const [ error, setError ] = useState( '' );
	const [ notice, setNotice ] = useState( '' );
	const dialogs = usePublicationDialogs();
	const headingRef = useRef( null );
	// Only the latest request may change the list.
	const latest = useRef( 0 );

	const load = useCallback( () => {
		const token = ++latest.current;
		setError( '' );
		return listPublications( page, PER_PAGE )
			.then( ( next ) => {
				if ( token !== latest.current ) {
					return;
				}
				// Removing the last record of the last page leaves it empty.
				if ( ! next.items.length && next.total > 0 && page > 1 ) {
					setPage( Math.ceil( next.total / PER_PAGE ) );
					return;
				}
				setList( next );
			} )
			.catch( ( err ) => {
				if ( token === latest.current ) {
					setError(
						err?.message ||
							__(
								'The publication history could not be loaded. Check your connection and try again.',
								'fair-events-experimental'
							)
					);
				}
			} );
	}, [ page ] );

	useEffect( () => {
		void load();
	}, [ load ] );

	useEffect( () => {
		headingRef.current?.focus();
	}, [] );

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
		if ( ! list ) {
			return (
				<TableMessage status="loading">
					{ __(
						'Loading publication history…',
						'fair-events-experimental'
					) }
				</TableMessage>
			);
		}
		if ( ! list.items.length ) {
			return (
				<TableMessage status="empty">
					{ __(
						'Nothing recorded yet. Use Record publication on a Ready to publish item after you post it.',
						'fair-events-experimental'
					) }
				</TableMessage>
			);
		}
		return (
			<AdminTable
				caption={ __(
					'Publication history',
					'fair-events-experimental'
				) }
			>
				<thead>
					<tr>
						<AdminTableHeaderCell variant="identity">
							{ __( 'Item', 'fair-events-experimental' ) }
						</AdminTableHeaderCell>
						<AdminTableHeaderCell>
							{ __( 'Channel', 'fair-events-experimental' ) }
						</AdminTableHeaderCell>
						<AdminTableHeaderCell>
							{ __( 'Date', 'fair-events-experimental' ) }
						</AdminTableHeaderCell>
						<AdminTableHeaderCell>
							{ __( 'Published by', 'fair-events-experimental' ) }
						</AdminTableHeaderCell>
						<AdminTableHeaderCell variant="actions">
							{ __( 'Actions', 'fair-events-experimental' ) }
						</AdminTableHeaderCell>
					</tr>
				</thead>
				<tbody>
					{ list.items.map( ( record ) => (
						<tr key={ record.id }>
							<AdminTableCell
								variant="identity"
								label={ __(
									'Item',
									'fair-events-experimental'
								) }
							>
								<ItemIdentity
									title={ record.item.label }
									meta={ ownerText( record.owner ) }
								>
									{ ! record.item.exists && (
										<StatusLabel>
											{ __(
												'Item removed',
												'fair-events-experimental'
											) }
										</StatusLabel>
									) }
									<Panel className="fair-events-workflow-history">
										<PanelBody
											title={ sprintf(
												/* translators: %d: revision number */
												__(
													'Published version (revision %d)',
													'fair-events-experimental'
												),
												record.revision.number
											) }
											initialOpen={ false }
										>
											<RecordedVersion
												record={ record }
											/>
										</PanelBody>
									</Panel>
								</ItemIdentity>
							</AdminTableCell>
							<AdminTableCell
								label={ __(
									'Channel',
									'fair-events-experimental'
								) }
							>
								{ record.url ? (
									<a
										href={ record.url }
										target="_blank"
										rel="noopener noreferrer"
									>
										{ channelName( record.channel ) }
									</a>
								) : (
									channelName( record.channel )
								) }
							</AdminTableCell>
							<AdminTableCell
								label={ __(
									'Date',
									'fair-events-experimental'
								) }
							>
								{ formatDateOnly( record.published_on ) }
							</AdminTableCell>
							<AdminTableCell
								label={ __(
									'Published by',
									'fair-events-experimental'
								) }
							>
								{ record.published_by }
							</AdminTableCell>
							<AdminTableCell
								variant="actions"
								label={ __(
									'Actions',
									'fair-events-experimental'
								) }
							>
								<RowActions
									primary={ {
										label: __(
											'Correct',
											'fair-events-experimental'
										),
										accessibleLabel: sprintf(
											/* translators: %s: item name */
											__(
												'Correct the publication of “%s”',
												'fair-events-experimental'
											),
											record.item.label
										),
										onClick: () =>
											dialogs.correct( record ),
									} }
									secondary={ [
										{
											label: __(
												'Remove',
												'fair-events-experimental'
											),
											isDestructive: true,
											onClick: () =>
												dialogs.remove( record ),
										},
									] }
									moreLabel={ sprintf(
										/* translators: %s: item name */
										__(
											'More actions for the publication of “%s”',
											'fair-events-experimental'
										),
										record.item.label
									) }
								/>
							</AdminTableCell>
						</tr>
					) ) }
				</tbody>
			</AdminTable>
		);
	};

	const total = list?.total || 0;
	const totalPages = Math.max( 1, Math.ceil( total / PER_PAGE ) );
	const range = pageRange( page, PER_PAGE, total );

	return (
		<div className="wrap fair-events-marketing-assets-page">
			<div>
				<Button variant="link" onClick={ onBack }>
					{ __( '← Marketing', 'fair-events-experimental' ) }
				</Button>
			</div>
			<ListHeader
				ref={ headingRef }
				title={ __(
					'Publication history',
					'fair-events-experimental'
				) }
			/>
			<VStack spacing={ 3 }>
				<p className="description" style={ { margin: 0 } }>
					{ __(
						'Where and when Ready to publish items were published, with the text and files of that moment. Records stay when an item, its event date or its occasion is removed.',
						'fair-events-experimental'
					) }
				</p>
				{ notice && (
					<Notice status="success" onRemove={ () => setNotice( '' ) }>
						{ notice }
					</Notice>
				) }
				{ total > 0 && (
					<ListToolbar
						count={
							<ResultCount>
								{ sprintf(
									/* translators: 1: first shown record, 2: last shown record, 3: number of records */
									_n(
										'%1$d–%2$d of %3$d record',
										'%1$d–%2$d of %3$d records',
										total,
										'fair-events-experimental'
									),
									range.first,
									range.last,
									total
								) }
							</ResultCount>
						}
					/>
				) }
				{ renderBody() }
				<ListPagination
					page={ page }
					totalPages={ totalPages }
					label={ __(
						'Publication history pages',
						'fair-events-experimental'
					) }
					positionLabel={ sprintf(
						/* translators: 1: current page number, 2: number of pages */
						__( 'Page %1$d of %2$d', 'fair-events-experimental' ),
						page,
						totalPages
					) }
					previousLabel={ __(
						'Previous page',
						'fair-events-experimental'
					) }
					nextLabel={ __( 'Next page', 'fair-events-experimental' ) }
					onChange={ setPage }
				/>
			</VStack>
			<PublicationDialogs
				dialogs={ dialogs }
				recording={ list?.recording }
				onDone={ async ( message ) => {
					setNotice( message );
					await load();
				} }
			/>
		</div>
	);
}
