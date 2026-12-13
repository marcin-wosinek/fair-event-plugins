/**
 * Event Signup settings: default closed-sales patterns (#2672).
 *
 * One site-wide default and one per Polylang language, shown by Event Signup
 * blocks without their own pattern once online sales have closed. A single
 * save button submits only the changed choices, one request each; a choice
 * that fails to save stays in its selector for another try.
 *
 * @package
 */

/**
 * WordPress dependencies
 */
import { __, sprintf } from '@wordpress/i18n';
import { useEffect, useRef, useState } from '@wordpress/element';
import { Button, Card, CardBody, Notice, Spinner } from '@wordpress/components';

/**
 * Internal dependencies
 */
import ClosedSalesPatternControl from '../../blocks/event-signup/closed-sales-pattern-control.js';
import { loadClosedSalesPatterns, saveClosedSalesPattern } from './api.js';

// Key of the site-wide choice; languages use their slug.
export const SITE = '';

/**
 * Saved choices by key, from an API response.
 *
 * @param {{pattern_id: number, languages: Array<{slug: string, pattern_id: number}>}} response API response.
 * @return {Object<string, number>} Pattern ID by key (0 for none).
 */
export function choicesFromResponse( response ) {
	const choices = { [ SITE ]: Number( response?.pattern_id ) || 0 };
	( Array.isArray( response?.languages ) ? response.languages : [] ).forEach(
		( language ) => {
			choices[ language.slug ] = Number( language.pattern_id ) || 0;
		}
	);
	return choices;
}

/**
 * Keys whose draft differs from what is saved, site-wide first.
 *
 * @param {Object<string, number>} drafts Draft choices.
 * @param {Object<string, number>} saved  Saved choices.
 * @return {string[]} Changed keys.
 */
export function changedKeys( drafts, saved ) {
	return Object.keys( drafts ).filter(
		( key ) => ( drafts[ key ] || 0 ) !== ( saved[ key ] || 0 )
	);
}

/**
 * The closed sales patterns section.
 *
 * @return {JSX.Element} Section.
 */
export default function ClosedSalesPatternsSection() {
	const [ status, setStatus ] = useState( 'loading' );
	const [ loadError, setLoadError ] = useState( null );
	// Polylang languages, in Polylang's order: [{ slug, name }].
	const [ languages, setLanguages ] = useState( [] );
	const [ saved, setSaved ] = useState( {} );
	const [ drafts, setDrafts ] = useState( {} );
	const [ isSaving, setIsSaving ] = useState( false );
	const [ saveErrors, setSaveErrors ] = useState( [] );
	const [ savedNotice, setSavedNotice ] = useState( false );
	const savingRef = useRef( false );

	useEffect( () => {
		loadClosedSalesPatterns()
			.then( ( response ) => {
				const choices = choicesFromResponse( response );
				setLanguages(
					( Array.isArray( response.languages )
						? response.languages
						: []
					).map( ( { slug, name } ) => ( { slug, name } ) )
				);
				setSaved( choices );
				setDrafts( choices );
				setStatus( 'ready' );
			} )
			.catch( ( error ) => {
				setLoadError(
					error?.message ||
						__(
							'The closed sales patterns could not be loaded. Reload the page to try again.',
							'fair-events'
						)
				);
				setStatus( 'error' );
			} );
	}, [] );

	const dirty = status === 'ready' ? changedKeys( drafts, saved ) : [];
	const isDirty = dirty.length > 0;

	// Warn before leaving with unsaved choices.
	useEffect( () => {
		if ( ! isDirty ) {
			return undefined;
		}
		const onBeforeUnload = ( event ) => {
			event.preventDefault();
			event.returnValue = '';
		};
		window.addEventListener( 'beforeunload', onBeforeUnload );
		return () =>
			window.removeEventListener( 'beforeunload', onBeforeUnload );
	}, [ isDirty ] );

	const nameOf = ( key ) =>
		key === SITE
			? __( 'Site-wide default', 'fair-events' )
			: languages.find( ( language ) => language.slug === key )?.name ||
				key;

	const choose = ( key, patternId ) => {
		setDrafts( ( previous ) => ( { ...previous, [ key ]: patternId } ) );
		setSavedNotice( false );
	};

	const handleSave = async () => {
		if ( savingRef.current || ! isDirty ) {
			return;
		}
		savingRef.current = true;
		setIsSaving( true );
		setSaveErrors( [] );
		setSavedNotice( false );

		const keys = dirty;
		try {
			// allSettled never rejects: each choice succeeds or fails alone.
			const results = await Promise.allSettled(
				keys.map( ( key ) =>
					saveClosedSalesPattern( key, drafts[ key ] )
				)
			);
			const errors = [];
			const stored = {};
			results.forEach( ( result, index ) => {
				const key = keys[ index ];
				if ( result.status === 'fulfilled' ) {
					stored[ key ] =
						choicesFromResponse( result.value )[ key ] || 0;
					return;
				}
				// The draft stays in its selector for another try.
				errors.push(
					sprintf(
						/* translators: 1: "Site-wide default" or a language name, 2: error message */
						__( '%1$s: %2$s', 'fair-events' ),
						nameOf( key ),
						result.reason?.message ||
							__(
								'The closed sales pattern could not be saved. Please try again.',
								'fair-events'
							)
					)
				);
			} );
			setSaved( ( previous ) => ( { ...previous, ...stored } ) );
			setDrafts( ( previous ) => ( { ...previous, ...stored } ) );
			setSaveErrors( errors );
			setSavedNotice( errors.length === 0 );
		} finally {
			savingRef.current = false;
			setIsSaving( false );
		}
	};

	let body;
	if ( status === 'loading' ) {
		body = <Spinner />;
	} else if ( status === 'error' ) {
		body = (
			<Notice status="error" isDismissible={ false }>
				{ loadError }
			</Notice>
		);
	} else {
		body = (
			<>
				<ClosedSalesPatternControl
					label={ __( 'Site-wide default', 'fair-events' ) }
					emptyLabel={ __( 'Standard notice', 'fair-events' ) }
					help={
						languages.length > 0
							? __(
									'Applies to pages whose language has no pattern of its own, and to pages without a language.',
									'fair-events'
								)
							: __(
									'Applies to every Event Signup block without its own pattern.',
									'fair-events'
								)
					}
					unavailableMessage={ __(
						'The selected pattern is no longer available, so these blocks show the standard notice. Choose another pattern or the standard notice.',
						'fair-events'
					) }
					value={ drafts[ SITE ] }
					onChange={ ( next ) => choose( SITE, next ) }
					disabled={ isSaving }
				/>
				{ languages.map( ( language ) => (
					<ClosedSalesPatternControl
						key={ language.slug }
						label={ sprintf(
							/* translators: %s: language name */
							__( '%s pages', 'fair-events' ),
							language.name
						) }
						emptyLabel={ __(
							'Use site-wide default',
							'fair-events'
						) }
						help={ sprintf(
							/* translators: %s: language name */
							__(
								'Applies to Event Signup blocks without their own pattern on %s pages.',
								'fair-events'
							),
							language.name
						) }
						unavailableMessage={ sprintf(
							/* translators: %s: language name */
							__(
								'The selected pattern is no longer available, so %s pages use the site-wide default. Choose another pattern or use the site-wide default.',
								'fair-events'
							),
							language.name
						) }
						value={ drafts[ language.slug ] }
						onChange={ ( next ) => choose( language.slug, next ) }
						disabled={ isSaving }
					/>
				) ) }

				{ saveErrors.length > 0 && (
					<Notice status="error" isDismissible={ false }>
						<p>
							{ __(
								'Some closed sales patterns could not be saved. Your choices are kept so you can try again.',
								'fair-events'
							) }
						</p>
						<ul>
							{ saveErrors.map( ( message ) => (
								<li key={ message }>{ message }</li>
							) ) }
						</ul>
					</Notice>
				) }

				{ savedNotice && (
					<Notice
						status="success"
						isDismissible={ true }
						onRemove={ () => setSavedNotice( false ) }
					>
						{ __( 'Closed sales patterns saved.', 'fair-events' ) }
					</Notice>
				) }

				<div className="fair-events-shared-signup-actions">
					<Button
						variant="primary"
						onClick={ () => void handleSave() }
						isBusy={ isSaving }
						disabled={ isSaving || ! isDirty }
						accessibleWhenDisabled
					>
						{ isSaving
							? __( 'Saving…', 'fair-events' )
							: __(
									'Save closed sales patterns',
									'fair-events'
								) }
					</Button>
					<span className="fair-events-closed-sales-patterns-status">
						{ isDirty
							? __( 'You have unsaved changes.', 'fair-events' )
							: __( 'No unsaved changes.', 'fair-events' ) }
					</span>
				</div>
			</>
		);
	}

	return (
		<section
			className="fair-events-closed-sales-patterns"
			aria-labelledby="fair-events-closed-sales-patterns-title"
		>
			<h2 id="fair-events-closed-sales-patterns-title">
				{ __( 'Closed sales patterns', 'fair-events' ) }
			</h2>
			<p>
				{ __(
					'Once online ticket sales for an event have closed, Event Signup blocks show the pattern chosen in the block. Blocks without one show the pattern for the page’s language, then the site-wide default, then the standard notice. Choose published synced patterns; edits to a pattern appear everywhere it is used.',
					'fair-events'
				) }
			</p>
			<Card>
				<CardBody>{ body }</CardBody>
			</Card>
		</section>
	);
}
