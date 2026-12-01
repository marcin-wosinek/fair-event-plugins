/**
 * Event Signup settings tab: blocks shown in every signup form (#2577).
 *
 * @package FairEvents
 */

/**
 * WordPress dependencies
 */
import { __ } from '@wordpress/i18n';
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
import { loadSharedSignupBlocks, saveSharedSignupBlocks } from './api.js';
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

/**
 * The Event Signup tab.
 *
 * @return {JSX.Element} Tab content.
 */
export default function SharedSignupBlocksTab() {
	const [ status, setStatus ] = useState( 'loading' );
	const [ loadError, setLoadError ] = useState( null );
	const [ blocks, setBlocks ] = useState( [] );
	// What the server holds, as this editor serializes it, so an untouched
	// editor never counts as changed.
	const [ savedContent, setSavedContent ] = useState( '' );
	const [ questionsAvailable, setQuestionsAvailable ] = useState( true );
	const [ isSaving, setIsSaving ] = useState( false );
	const [ saveError, setSaveError ] = useState( null );
	const [ savedNotice, setSavedNotice ] = useState( false );
	const savingRef = useRef( false );

	const applyServerState = useCallback( ( response ) => {
		const editorBlocks = toEditorBlocks( response.content );
		setBlocks( editorBlocks );
		setSavedContent( toContent( editorBlocks ) );
		setQuestionsAvailable( response.questions_available !== false );
	}, [] );

	useEffect( () => {
		loadSharedSignupBlocks()
			.then( ( response ) => {
				applyServerState( response );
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
	}, [ applyServerState ] );

	const content = useMemo( () => toContent( blocks ), [ blocks ] );
	const isDirty = status === 'ready' && content !== savedContent;

	// Warn before leaving with unsaved edits.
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

	const onEdit = useCallback( ( next ) => {
		setBlocks( next );
		setSavedNotice( false );
	}, [] );

	const handleSave = () => {
		if ( savingRef.current ) {
			return;
		}
		savingRef.current = true;
		setIsSaving( true );
		setSaveError( null );
		setSavedNotice( false );

		saveSharedSignupBlocks( content )
			.then( ( response ) => {
				applyServerState( response );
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

	return (
		<div className="fair-events-shared-signup-tab">
			<p className="fair-events-shared-signup-intro">
				{ __(
					'These blocks appear at the top of the form content in every Event Signup form on this site, before each event’s own blocks. Changes apply to all forms when you save.',
					'fair-events'
				) }
			</p>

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

			<Card>
				<CardBody>
					<SlotFillProvider>
						<BlockEditorProvider
							value={ blocks }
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

			<div className="fair-events-shared-signup-actions">
				<Button
					variant="primary"
					onClick={ handleSave }
					isBusy={ isSaving }
					disabled={ isSaving || ! isDirty }
					accessibleWhenDisabled
				>
					{ isSaving
						? __( 'Saving…', 'fair-events' )
						: __( 'Save shared signup blocks', 'fair-events' ) }
				</Button>
				<span className="fair-events-shared-signup-status">
					{ isDirty
						? __( 'You have unsaved changes.', 'fair-events' )
						: __( 'No unsaved changes.', 'fair-events' ) }
				</span>
			</div>
		</div>
	);
}
