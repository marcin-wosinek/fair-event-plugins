/**
 * Marketing admin page: the overview of occasions and event dates, the
 * occasion view and the publication history.
 *
 * @package FairEventsExperimental
 */

import { __, _n, sprintf } from '@wordpress/i18n';
import { useCallback, useEffect, useRef, useState } from '@wordpress/element';
import {
	Button,
	Notice,
	TextControl,
	__experimentalVStack as VStack,
} from '@wordpress/components';
import {
	AdminTable,
	AdminTableCell,
	AdminTableHeaderCell,
	ItemIdentity,
	ListHeader,
	RowActions,
	TableMessage,
} from 'fair-events-shared/src/admin-table/index.js';
import EventsSection, { phaseSummary } from './EventsSection.js';
import OccasionView from './OccasionView.js';
import PublicationHistory from './PublicationHistory.js';
import { createOccasion, listOccasions } from './api.js';
import { hasMeaningfulText } from './utils.js';

const PARAM = 'occasion';

const VIEW_PARAM = 'view';
/** The publication history (#2746), selected instead of an occasion. */
const HISTORY = 'publications';

const selectedFromUrl = () => {
	const params = new window.URLSearchParams( window.location.search );
	const value = params.get( PARAM );
	if ( value && /^\d+$/.test( value ) ) {
		return Number( value );
	}
	return HISTORY === params.get( VIEW_PARAM ) ? HISTORY : null;
};

const writeUrl = ( selected ) => {
	const url = new window.URL( window.location.href );
	url.searchParams.delete( PARAM );
	url.searchParams.delete( VIEW_PARAM );
	if ( HISTORY === selected ) {
		url.searchParams.set( VIEW_PARAM, HISTORY );
	} else if ( selected ) {
		url.searchParams.set( PARAM, String( selected ) );
	}
	window.history.pushState( {}, '', url );
};

export default function MarketingAssetsPage() {
	const [ selected, setSelected ] = useState( selectedFromUrl );
	const [ occasions, setOccasions ] = useState( null );
	const [ loadError, setLoadError ] = useState( '' );
	const [ name, setName ] = useState( '' );
	const [ createError, setCreateError ] = useState( '' );
	const [ creating, setCreating ] = useState( false );
	const dirty = useRef( false );
	const inFlight = useRef( false );
	const headingRef = useRef( null );

	const load = useCallback( () => {
		setLoadError( '' );
		return listOccasions()
			.then( setOccasions )
			.catch( ( err ) =>
				setLoadError(
					err?.message ||
						__(
							'The occasions could not be loaded. Check your connection and try again.',
							'fair-events-experimental'
						)
				)
			);
	}, [] );

	useEffect( () => {
		void load();
	}, [ load ] );

	useEffect( () => {
		const onPop = () => setSelected( selectedFromUrl() );
		const onBeforeUnload = ( event ) => {
			if ( dirty.current ) {
				event.preventDefault();
				event.returnValue = '';
			}
		};
		window.addEventListener( 'popstate', onPop );
		window.addEventListener( 'beforeunload', onBeforeUnload );
		return () => {
			window.removeEventListener( 'popstate', onPop );
			window.removeEventListener( 'beforeunload', onBeforeUnload );
		};
	}, [] );

	const open = ( id ) => {
		writeUrl( id );
		setSelected( id );
	};

	const create = async () => {
		if ( inFlight.current ) {
			return;
		}
		inFlight.current = true;
		setCreating( true );
		setCreateError( '' );
		try {
			const created = await createOccasion( { name } );
			setName( '' );
			await load();
			open( created.id );
		} catch ( err ) {
			setCreateError(
				err?.message ||
					__(
						'The occasion could not be created. What you typed is still here.',
						'fair-events-experimental'
					)
			);
		} finally {
			inFlight.current = false;
			setCreating( false );
		}
	};

	if ( HISTORY === selected ) {
		return (
			<PublicationHistory
				onBack={ () => {
					open( null );
					void load();
				} }
			/>
		);
	}

	if ( selected ) {
		return (
			<OccasionView
				occasionId={ selected }
				onBack={ () => {
					open( null );
					void load();
				} }
				onChanged={ load }
				onDirtyChange={ ( value ) => {
					dirty.current = value;
				} }
			/>
		);
	}

	const renderRows = () => {
		if ( loadError ) {
			return (
				<TableMessage
					status="error"
					onRetry={ load }
					retryLabel={ __( 'Try again', 'fair-events-experimental' ) }
				>
					{ loadError }
				</TableMessage>
			);
		}
		if ( ! occasions ) {
			return (
				<TableMessage status="loading">
					{ __( 'Loading occasions…', 'fair-events-experimental' ) }
				</TableMessage>
			);
		}
		if ( 0 === occasions.length ) {
			return (
				<TableMessage status="empty">
					{ __(
						'No occasions yet. Create one above, for example “Summer promotion”.',
						'fair-events-experimental'
					) }
				</TableMessage>
			);
		}
		return (
			<AdminTable
				caption={ __(
					'Marketing occasions',
					'fair-events-experimental'
				) }
			>
				<thead>
					<tr>
						<AdminTableHeaderCell variant="identity">
							{ __( 'Occasion', 'fair-events-experimental' ) }
						</AdminTableHeaderCell>
						<AdminTableHeaderCell>
							{ __( 'Marketing', 'fair-events-experimental' ) }
						</AdminTableHeaderCell>
						<AdminTableHeaderCell>
							{ __( 'Team members', 'fair-events-experimental' ) }
						</AdminTableHeaderCell>
						<AdminTableHeaderCell variant="actions">
							{ __( 'Actions', 'fair-events-experimental' ) }
						</AdminTableHeaderCell>
					</tr>
				</thead>
				<tbody>
					{ occasions.map( ( occasion ) => (
						<tr key={ occasion.id }>
							<AdminTableCell
								variant="identity"
								label={ __(
									'Occasion',
									'fair-events-experimental'
								) }
							>
								<ItemIdentity
									title={ occasion.name }
									fallback={ __(
										'(unnamed occasion)',
										'fair-events-experimental'
									) }
									href={ `?page=fair-events-marketing&${ PARAM }=${ occasion.id }` }
									onClick={ ( event ) => {
										event.preventDefault();
										open( occasion.id );
									} }
								/>
							</AdminTableCell>
							<AdminTableCell
								label={ __(
									'Marketing',
									'fair-events-experimental'
								) }
							>
								{ occasion.workflow
									? phaseSummary(
											occasion,
											occasion.unpublished
										)
									: sprintf(
											/* translators: %d: number of assets */
											_n(
												'%d asset',
												'%d assets',
												occasion.asset_count,
												'fair-events-experimental'
											),
											occasion.asset_count
										) }
							</AdminTableCell>
							<AdminTableCell
								label={ __(
									'Team members',
									'fair-events-experimental'
								) }
							>
								{ occasion.member_count }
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
											'Open',
											'fair-events-experimental'
										),
										accessibleLabel: sprintf(
											/* translators: %s: occasion name */
											__(
												'Open “%s”',
												'fair-events-experimental'
											),
											occasion.name
										),
										onClick: () => open( occasion.id ),
									} }
								/>
							</AdminTableCell>
						</tr>
					) ) }
				</tbody>
			</AdminTable>
		);
	};

	return (
		<div className="wrap fair-events-marketing-assets-page">
			<ListHeader
				ref={ headingRef }
				title={ __( 'Marketing', 'fair-events-experimental' ) }
				actions={
					<Button
						variant="secondary"
						href={ `?page=fair-events-marketing&${ VIEW_PARAM }=${ HISTORY }` }
						onClick={ ( event ) => {
							event.preventDefault();
							open( HISTORY );
						} }
					>
						{ __(
							'Publication history',
							'fair-events-experimental'
						) }
					</Button>
				}
			/>
			<VStack spacing={ 3 }>
				<h2 style={ { margin: 0 } }>
					{ __( 'Occasions', 'fair-events-experimental' ) }
				</h2>
				<p className="description" style={ { margin: 0 } }>
					{ __(
						'Promotional text and images for occasions that are not events, such as a summer promotion or a website launch. Event assets stay in the Marketing tab of Manage Event.',
						'fair-events-experimental'
					) }
				</p>
				{ createError && (
					<Notice status="error" isDismissible={ false }>
						{ createError }
					</Notice>
				) }
				<form
					onSubmit={ ( event ) => {
						event.preventDefault();
						if ( hasMeaningfulText( name ) ) {
							void create();
						}
					} }
				>
					<VStack spacing={ 2 }>
						<TextControl
							label={ __(
								'New occasion name',
								'fair-events-experimental'
							) }
							value={ name }
							onChange={ setName }
							__nextHasNoMarginBottom
						/>
						{ ! hasMeaningfulText( name ) && (
							<p className="description" style={ { margin: 0 } }>
								{ __(
									'Enter a name to create the occasion.',
									'fair-events-experimental'
								) }
							</p>
						) }
						<div>
							<Button
								type="submit"
								variant="primary"
								isBusy={ creating }
								disabled={
									creating || ! hasMeaningfulText( name )
								}
								accessibleWhenDisabled
							>
								{ __(
									'Create occasion',
									'fair-events-experimental'
								) }
							</Button>
						</div>
					</VStack>
				</form>
				{ renderRows() }
				<EventsSection />
			</VStack>
		</div>
	);
}
