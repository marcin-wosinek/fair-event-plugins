/**
 * Event Signup settings tab: blocks shown in every signup form (#2577), and
 * each Polylang language's own variant of them (#2635).
 *
 * @package
 */

/**
 * WordPress dependencies
 */
import { __, sprintf } from '@wordpress/i18n';
import {
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from '@wordpress/element';
import {
	Button,
	Card,
	CardBody,
	Notice,
	Popover,
	SelectControl,
	SlotFillProvider,
	Spinner,
} from '@wordpress/components';
import {
	BlockEditorProvider,
	BlockInspector,
	BlockList,
	BlockTools,
	ObserveTyping,
	WritingFlow,
} from '@wordpress/block-editor';
import { createBlock, parse, serialize } from '@wordpress/blocks';

/**
 * Internal dependencies
 */
import {
	clearLanguageSharedSignupBlocks,
	loadSharedSignupBlocks,
	saveLanguageSharedSignupBlocks,
	saveSharedSignupBlocks,
} from './api.js';
import { PARENT_BLOCK_NAME } from './parent-block.js';

// The block toolbar floats beside the selected block (BlockTools), giving
// move up/down and delete without a host-rendered fixed toolbar.
const EDITOR_SETTINGS = {
	__experimentalBlockPatterns: [],
	__experimentalBlockPatternCategories: [],
};

/**
 * Wrap stored markup in the Settings-only parent block.
 *
 * @param {string} content Serialized block markup.
 * @return {Array} Editor blocks: the parent with the shared blocks inside.
 */
export function toEditorBlocks( content ) {
	const inner = parse( content || '' );
	return [ createBlock( PARENT_BLOCK_NAME, {}, inner ) ];
}

/**
 * Serialize the shared blocks inside the parent block.
 *
 * @param {Array} blocks Editor blocks.
 * @return {string} Serialized markup of the shared blocks.
 */
export function toContent( blocks ) {
	const root = blocks[ 0 ];
	return root && root.innerBlocks.length > 0
		? serialize( root.innerBlocks )
		: '';
}

// Selection key of the site-wide blocks; languages use their slug.
const SITE = '';

/**
 * Saved state of one selection, as this editor serializes it, so an
 * untouched editor never counts as changed.
 *
 * @param {string|null} content Stored markup; null when a language has no variant.
 * @return {{mode: string, content: string}} 'inherit' (uses the site-wide blocks) or 'custom'.
 */
function savedEntry( content ) {
	if ( content === null || content === undefined ) {
		return { mode: 'inherit', content: '' };
	}
	return { mode: 'custom', content: toContent( toEditorBlocks( content ) ) };
}

/**
 * Editor draft of one selection, starting from its stored markup.
 *
 * @param {string|null} content Stored markup; null when a language has no variant.
 * @return {{mode: string, blocks: Array}} Draft.
 */
function draftEntry( content ) {
	return {
		mode: content === null || content === undefined ? 'inherit' : 'custom',
		blocks: toEditorBlocks( content || '' ),
	};
}

/**
 * Whether a draft differs from what is saved.
 *
 * @param {{mode: string, blocks: Array}}   draft Draft.
 * @param {{mode: string, content: string}} saved Saved state.
 * @return {boolean} True with unsaved changes.
 */
function isDraftDirty( draft, saved ) {
	if ( ! draft || ! saved ) {
		return false;
	}
	if ( draft.mode !== saved.mode ) {
		return true;
	}
	return (
		draft.mode === 'custom' && toContent( draft.blocks ) !== saved.content
	);
}

/**
 * The Event Signup tab.
 *
 * @return {JSX.Element} Tab content.
 */
export default function SharedSignupBlocksTab() {
	const [ status, setStatus ] = useState( 'loading' );
	const [ loadError, setLoadError ] = useState( null );
	// Polylang languages, in Polylang's order: [{ slug, name }].
	const [ languages, setLanguages ] = useState( [] );
	// What the server holds and what the editor has, by selection (SITE or
	// a language slug), so switching languages keeps every draft.
	const [ saved, setSaved ] = useState( {} );
	const [ drafts, setDrafts ] = useState( {} );
	const [ selection, setSelection ] = useState( SITE );
	const [ questionsAvailable, setQuestionsAvailable ] = useState( true );
	const [ isSaving, setIsSaving ] = useState( false );
	const [ saveError, setSaveError ] = useState( null );
	const [ savedNotice, setSavedNotice ] = useState( false );
	const savingRef = useRef( false );

	const applyEntry = useCallback( ( key, content ) => {
		setSaved( ( previous ) => ( {
			...previous,
			[ key ]: savedEntry( content ),
		} ) );
		setDrafts( ( previous ) => ( {
			...previous,
			[ key ]: draftEntry( content ),
		} ) );
	}, [] );

	useEffect( () => {
		loadSharedSignupBlocks()
			.then( ( response ) => {
				const list = Array.isArray( response.languages )
					? response.languages
					: [];
				const nextSaved = { [ SITE ]: savedEntry( response.content ) };
				const nextDrafts = { [ SITE ]: draftEntry( response.content ) };
				list.forEach( ( language ) => {
					nextSaved[ language.slug ] = savedEntry( language.content );
					nextDrafts[ language.slug ] = draftEntry(
						language.content
					);
				} );
				setLanguages(
					list.map( ( { slug, name } ) => ( { slug, name } ) )
				);
				setSaved( nextSaved );
				setDrafts( nextDrafts );
				setQuestionsAvailable( response.questions_available !== false );
				setStatus( 'ready' );
			} )
			.catch( ( error ) => {
				setLoadError(
					error?.message ||
						__(
							'The shared signup blocks could not be loaded. Reload the page to try again.',
							'fair-events'
						)
				);
				setStatus( 'error' );
			} );
	}, [] );

	const dirtyKeys = useMemo(
		() =>
			Object.keys( drafts ).filter( ( key ) =>
				isDraftDirty( drafts[ key ], saved[ key ] )
			),
		[ drafts, saved ]
	);
	const isDirty = status === 'ready' && dirtyKeys.includes( selection );
	const hasAnyDirty = status === 'ready' && dirtyKeys.length > 0;

	// Warn before leaving with unsaved edits in any selection.
	useEffect( () => {
		if ( ! hasAnyDirty ) {
			return undefined;
		}
		const onBeforeUnload = ( event ) => {
			event.preventDefault();
			event.returnValue = '';
		};
		window.addEventListener( 'beforeunload', onBeforeUnload );
		return () =>
			window.removeEventListener( 'beforeunload', onBeforeUnload );
	}, [ hasAnyDirty ] );

	const updateDraft = useCallback(
		( changes ) => {
			setDrafts( ( previous ) => ( {
				...previous,
				[ selection ]: { ...previous[ selection ], ...changes },
			} ) );
			setSavedNotice( false );
		},
		[ selection ]
	);

	const onEdit = useCallback(
		( next ) => updateDraft( { blocks: next } ),
		[ updateDraft ]
	);

	const selectedLanguage = languages.find(
		( language ) => language.slug === selection
	);
	const draft = drafts[ selection ] || draftEntry( '' );
	const savedState = saved[ selection ] || savedEntry( '' );
	const content = toContent( draft.blocks );

	// A language starts its own blocks from the site-wide ones (or, when a
	// pending switch to the site-wide blocks is undone, from its own).
	const customize = () => {
		const source =
			savedState.mode === 'custom'
				? savedState.content
				: saved[ SITE ]?.content || '';
		updateDraft( { mode: 'custom', blocks: toEditorBlocks( source ) } );
	};

	const switchToSiteWide = () => {
		updateDraft( { mode: 'inherit' } );
	};

	const changeSelection = ( next ) => {
		setSelection( next );
		setSaveError( null );
		setSavedNotice( false );
	};

	const handleSave = () => {
		if ( savingRef.current ) {
			return;
		}
		savingRef.current = true;
		setIsSaving( true );
		setSaveError( null );
		setSavedNotice( false );

		const key = selection;
		let request;
		if ( key === SITE ) {
			request = saveSharedSignupBlocks( content );
		} else if ( draft.mode === 'inherit' ) {
			request = clearLanguageSharedSignupBlocks( key );
		} else {
			request = saveLanguageSharedSignupBlocks( key, content );
		}

		request
			.then( ( response ) => {
				// Only the saved selection changes; other drafts stay.
				applyEntry( key, response.content );
				setQuestionsAvailable( response.questions_available !== false );
				setSavedNotice( true );
			} )
			.catch( ( error ) => {
				// Edits stay in the editor for another try.
				setSaveError(
					error?.message ||
						__(
							'The shared signup blocks could not be saved. Please try again.',
							'fair-events'
						)
				);
			} )
			.finally( () => {
				savingRef.current = false;
				setIsSaving( false );
			} );
	};

	if ( status === 'loading' ) {
		return <Spinner />;
	}

	if ( status === 'error' ) {
		return (
			<Notice status="error" isDismissible={ false }>
				{ loadError }
			</Notice>
		);
	}

	// A selection holding unsaved changes says so in the list.
	const optionLabel = ( key, name ) =>
		dirtyKeys.includes( key )
			? sprintf(
					/* translators: %s: what the blocks are for, e.g. a language name */
					__( '%s (unsaved changes)', 'fair-events' ),
					name
				)
			: name;
	const selectionOptions = [
		{
			value: SITE,
			label: optionLabel(
				SITE,
				__( 'Site-wide default', 'fair-events' )
			),
		},
		...languages.map( ( language ) => ( {
			value: language.slug,
			label: optionLabel( language.slug, language.name ),
		} ) ),
	];

	const showEditor = ! selectedLanguage || draft.mode === 'custom';

	let intro = __(
		'These blocks appear at the top of the form content in every Event Signup form on this site, before each event’s own blocks. Changes apply to all forms when you save.',
		'fair-events'
	);
	if ( languages.length > 0 && ! selectedLanguage ) {
		intro = __(
			'These blocks appear at the top of the form content in every Event Signup form, before each event’s own blocks, on pages whose language has no blocks of its own. Changes apply to those forms when you save.',
			'fair-events'
		);
	} else if ( selectedLanguage ) {
		intro = sprintf(
			/* translators: %s: language name */
			__(
				'These blocks appear at the top of the form content in Event Signup forms on %s pages, before each event’s own blocks. Changes apply to those forms when you save.',
				'fair-events'
			),
			selectedLanguage.name
		);
	}

	let saveLabel = __( 'Save shared signup blocks', 'fair-events' );
	if ( selectedLanguage ) {
		saveLabel = sprintf(
			/* translators: %s: language name */
			__( 'Save shared signup blocks for %s', 'fair-events' ),
			selectedLanguage.name
		);
	}

	return (
		<div className="fair-events-shared-signup-tab">
			{ languages.length > 0 && (
				<div className="fair-events-shared-signup-language">
					<SelectControl
						label={ __( 'Edit shared blocks for', 'fair-events' ) }
						value={ selection }
						options={ selectionOptions }
						onChange={ changeSelection }
						disabled={ isSaving }
						__next40pxDefaultSize
						__nextHasNoMarginBottom
					/>
				</div>
			) }

			<p className="fair-events-shared-signup-intro">{ intro }</p>

			{ ! questionsAvailable && (
				<Notice status="warning" isDismissible={ false }>
					{ __(
						'Fair Form is inactive, so shared questions are hidden from signup forms and can’t be added here. Text blocks still show. Saved questions are kept: activate Fair Form to show them again.',
						'fair-events'
					) }{ ' ' }
					<a href="plugins.php">
						{ __( 'Manage plugins', 'fair-events' ) }
					</a>
				</Notice>
			) }

			{ saveError && (
				<Notice status="error" isDismissible={ false }>
					{ saveError }
				</Notice>
			) }

			{ savedNotice && (
				<Notice
					status="success"
					isDismissible={ true }
					onRemove={ () => setSavedNotice( false ) }
				>
					{ __( 'Shared signup blocks saved.', 'fair-events' ) }
				</Notice>
			) }

			{ selectedLanguage && draft.mode === 'inherit' && (
				<Notice
					status="info"
					isDismissible={ false }
					className="fair-events-shared-signup-fallback"
				>
					<p>
						<strong>
							{ __(
								'Using site-wide shared blocks',
								'fair-events'
							) }
						</strong>
					</p>
					<p>
						{ savedState.mode === 'custom'
							? sprintf(
									/* translators: %s: language name */
									__(
										'When you save, signup forms on %s pages show the site-wide shared blocks and follow later changes to them. This language’s own blocks are removed.',
										'fair-events'
									),
									selectedLanguage.name
								)
							: sprintf(
									/* translators: %s: language name */
									__(
										'Signup forms on %s pages show the site-wide shared blocks and follow later changes to them.',
										'fair-events'
									),
									selectedLanguage.name
								) }
					</p>
					<Button variant="secondary" onClick={ customize }>
						{ savedState.mode === 'custom'
							? __(
									'Keep this language’s own blocks',
									'fair-events'
								)
							: __(
									'Customize for this language',
									'fair-events'
								) }
					</Button>
				</Notice>
			) }

			{ selectedLanguage && draft.mode === 'custom' && content === '' && (
				<Notice
					status="info"
					isDismissible={ false }
					className="fair-events-shared-signup-empty"
				>
					<p>
						<strong>
							{ __(
								'No shared blocks for this language',
								'fair-events'
							) }
						</strong>
					</p>
					<p>
						{ sprintf(
							/* translators: %s: language name */
							__(
								'Signup forms on %s pages show only each event’s own blocks.',
								'fair-events'
							),
							selectedLanguage.name
						) }
					</p>
				</Notice>
			) }

			{ showEditor && (
				<Card>
					<CardBody>
						<SlotFillProvider>
							<BlockEditorProvider
								// One editor per selection: switching
								// languages never mixes their histories.
								key={ selection }
								value={ draft.blocks }
								onInput={ onEdit }
								onChange={ onEdit }
								settings={ EDITOR_SETTINGS }
							>
								<div className="fair-events-shared-signup-editor">
									<div className="fair-events-shared-signup-editor__canvas editor-styles-wrapper">
										<BlockTools>
											<WritingFlow>
												<ObserveTyping>
													<BlockList />
												</ObserveTyping>
											</WritingFlow>
										</BlockTools>
									</div>
									<div
										className="fair-events-shared-signup-editor__sidebar"
										aria-label={ __(
											'Block settings',
											'fair-events'
										) }
										role="region"
									>
										<BlockInspector />
									</div>
								</div>
								<Popover.Slot />
							</BlockEditorProvider>
						</SlotFillProvider>
					</CardBody>
				</Card>
			) }

			<div className="fair-events-shared-signup-actions">
				<Button
					variant="primary"
					onClick={ handleSave }
					isBusy={ isSaving }
					disabled={ isSaving || ! isDirty }
					accessibleWhenDisabled
				>
					{ isSaving ? __( 'Saving…', 'fair-events' ) : saveLabel }
				</Button>
				{ selectedLanguage && draft.mode === 'custom' && (
					<Button
						variant="secondary"
						onClick={ switchToSiteWide }
						disabled={ isSaving }
						accessibleWhenDisabled
					>
						{ __( 'Use site-wide shared blocks', 'fair-events' ) }
					</Button>
				) }
				<span className="fair-events-shared-signup-status">
					{ isDirty
						? __( 'You have unsaved changes.', 'fair-events' )
						: __( 'No unsaved changes.', 'fair-events' ) }
				</span>
			</div>
		</div>
	);
}
