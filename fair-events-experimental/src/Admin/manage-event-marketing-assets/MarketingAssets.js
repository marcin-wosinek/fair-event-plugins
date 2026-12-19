/**
 * Manage Event Marketing tab (#2396, #2733)
 *
 * One tab for an event date's marketing work, in two phases:
 *
 * - **Production**: deliverables (a single image, ordered frames or a
 *   video with its stills), their alternative designs and numbered
 *   revisions, with the feedback reviewers wrote on each revision.
 * - **Ready to publish**: the version an organizer approved for each
 *   deliverable, with its text and usage days. Only this section is on the
 *   date's public page.
 *
 * Feedback requests on exact revisions sit below Production.
 *
 * The image brief stays at the top. Unsaved editors are kept in the host's
 * tab draft, so switching tabs does not lose them.
 *
 * Marketing occasions (#2745) use the same component with an occasion
 * `owner`: their Ready to publish items are on the occasion's private team
 * page instead of a public one. Their reviewers get personal links (#2805)
 * and can also review signed in.
 *
 * @package FairEventsExperimental
 */

import { useCallback, useEffect, useMemo, useState } from '@wordpress/element';
import {
	Button,
	Card,
	CardBody,
	Notice,
	Spinner,
	__experimentalVStack as VStack,
} from '@wordpress/components';
import { __, _n, sprintf } from '@wordpress/i18n';
import apiFetch from '@wordpress/api-fetch';
import ConfirmActionModal, {
	useConfirmAction,
} from '../components/ConfirmActionModal.js';
import CopyUrlButton from '../components/CopyUrlButton.js';
import {
	PublicationDialogs,
	usePublicationDialogs,
} from '../components/PublicationRecords.js';
import { unpublishedText } from '../../utils/marketingChannels.js';
import ImageBrief, { useImageBrief } from './ImageBrief.js';
import ReviewRequests, { useMarketingReviews } from './ReviewRequests.js';
import WorkEditor from './WorkEditor.js';
import DetailsEditor from './DetailsEditor.js';
import PublishModal from './PublishModal.js';
import MediaModal from './MediaModal.js';
import { ProductionCard, ReadyCard } from './DeliverableCards.js';
import { alternativeName } from './WorkflowViews.js';
import { eventDateOwner, isOccasion } from './owner.js';
import {
	allRevisions,
	detailsFormFor,
	detailsPayload,
	emptyWorkForm,
	inProduction,
	isDetailsDirty,
	isWorkDirty,
	mediaFormFor,
	newerRevisions,
	publicationMediaPayload,
	publishFormFor,
	publishPayload,
	readyToPublish,
	restoreEditor,
	workFormFor,
	workPayload,
} from './workflowModel.js';

export const TAB_NAME = 'marketing-assets';

const errorOf = ( err, fallback ) => ( {
	message: err?.message || fallback,
	params: err?.data?.params || null,
} );

const isEditorDirty = ( editor ) => {
	if ( ! editor ) {
		return false;
	}
	return 'details' === editor.mode
		? isDetailsDirty( editor.form, editor.original )
		: isWorkDirty( editor.form, editor.original );
};

export default function MarketingAssets( {
	eventDateId,
	owner: ownerProp,
	setTabDirty,
	getTabDraft,
	setTabDraft,
} ) {
	const owner = useMemo(
		() => ownerProp || eventDateOwner( eventDateId ),
		[ ownerProp, eventDateId ]
	);
	const occasion = isOccasion( owner );
	const listPath = owner.paths.deliverables;
	const optionsPath = owner.paths.options;
	const itemPath = ( id ) => `${ listPath }/${ id }`;
	const [ loading, setLoading ] = useState( true );
	const [ loadError, setLoadError ] = useState( null );
	const [ reloadKey, setReloadKey ] = useState( 0 );
	const [ options, setOptions ] = useState( null );
	const [ items, setItems ] = useState( [] );
	// Deliverables per phase, and what a publication record starts with.
	const [ summary, setSummary ] = useState( {} );
	const counts = summary.counts || { production: 0, ready_to_publish: 0 };
	const [ editor, setEditor ] = useState( null );
	const [ saving, setSaving ] = useState( false );
	const [ saveError, setSaveError ] = useState( null );
	const [ notice, setNotice ] = useState( null );
	const [ publishing, setPublishing ] = useState( null );
	const [ publishBusy, setPublishBusy ] = useState( false );
	const [ publishError, setPublishError ] = useState( null );
	const [ mediaEdit, setMediaEdit ] = useState( null );
	const [ mediaBusy, setMediaBusy ] = useState( false );
	const [ mediaError, setMediaError ] = useState( null );
	const deletion = useConfirmAction();
	const publications = usePublicationDialogs();
	const brief = useImageBrief(
		owner.paths.imageBrief,
		getTabDraft?.( TAB_NAME )?.imageBrief
	);
	const reviewsAvailable = !! options?.reviews_available;
	const reviews = useMarketingReviews( owner, reviewsAvailable );

	const loadItems = useCallback( async () => {
		const list = await apiFetch( {
			path: listPath,
		} );
		setItems( list.items || [] );
		setSummary( list );
		return list.items || [];
	}, [ listPath ] );

	useEffect( () => {
		let cancelled = false;
		setLoading( true );
		setLoadError( null );
		Promise.all( [
			apiFetch( { path: optionsPath } ),
			apiFetch( { path: listPath } ),
		] )
			.then( ( [ loadedOptions, list ] ) => {
				if ( cancelled ) {
					return;
				}
				setOptions( loadedOptions );
				setItems( list.items || [] );
				setSummary( list );
				const restored = restoreEditor(
					getTabDraft?.( TAB_NAME )?.editor,
					list.items
				);
				if ( restored ) {
					setEditor( restored );
				}
			} )
			.catch( ( err ) => {
				if ( ! cancelled ) {
					setLoadError(
						err?.message ||
							__(
								'The marketing work could not be loaded.',
								'fair-events-experimental'
							)
					);
				}
			} )
			.finally( () => {
				if ( ! cancelled ) {
					setLoading( false );
				}
			} );
		return () => {
			cancelled = true;
		};
	}, [ optionsPath, listPath, getTabDraft, reloadKey ] );

	const editorDirty = isEditorDirty( editor );
	const dirty = editorDirty || brief.dirty;

	useEffect( () => {
		setTabDirty?.( TAB_NAME, dirty );
	}, [ dirty, setTabDirty ] );

	// One draft holds every unsaved edit. While the work loads, a parked
	// editor is kept as it was.
	const briefDraft = brief.draft;
	useEffect( () => {
		let editorDraft;
		if ( loading ) {
			editorDraft = getTabDraft?.( TAB_NAME )?.editor;
		} else {
			editorDraft = editorDirty ? editor : undefined;
		}
		setTabDraft?.(
			TAB_NAME,
			editorDraft || undefined !== briefDraft
				? { editor: editorDraft, imageBrief: briefDraft }
				: undefined
		);
	}, [ loading, editorDirty, editor, briefDraft, getTabDraft, setTabDraft ] );

	// The save already succeeded: a failed reload must not hide it.
	const refresh = useCallback( async () => {
		try {
			await loadItems();
		} catch {
			setNotice( {
				status: 'warning',
				message: __(
					'Saved, but the list could not be reloaded. Reload the page to see it.',
					'fair-events-experimental'
				),
			} );
		}
	}, [ loadItems ] );

	if ( loading || loadError ) {
		return (
			<VStack
				spacing={ 4 }
				className="fair-events-marketing"
				style={ { marginTop: '16px' } }
			>
				<ImageBrief brief={ brief } isOccasion={ occasion } />
				{ loading ? (
					<Card>
						<CardBody>
							<Spinner />
						</CardBody>
					</Card>
				) : (
					<Notice status="error" isDismissible={ false }>
						{ loadError }{ ' ' }
						<Button
							variant="link"
							onClick={ () => setReloadKey( ( key ) => key + 1 ) }
						>
							{ __( 'Try again', 'fair-events-experimental' ) }
						</Button>
					</Notice>
				) }
			</VStack>
		);
	}

	const findItem = ( id ) => items.find( ( item ) => item.id === id );
	const actionsDisabled = !! editor || saving;

	const openEditor = ( next ) => {
		setNotice( null );
		setSaveError( null );
		setEditor( { ...next, original: next.form } );
	};

	const openCreate = () =>
		openEditor( {
			mode: 'create',
			form: emptyWorkForm(),
			title: __( 'New deliverable', 'fair-events-experimental' ),
		} );

	const openAlternative = ( deliverable ) =>
		openEditor( {
			mode: 'alternative',
			deliverableId: deliverable.id,
			form: workFormFor( deliverable, null ),
			title: sprintf(
				/* translators: %s: deliverable name */
				__( 'New alternative of %s', 'fair-events-experimental' ),
				deliverable.label
			),
		} );

	const openRevision = ( deliverable, alternative ) => {
		const index = deliverable.alternatives.indexOf( alternative );
		openEditor( {
			mode: 'revision',
			deliverableId: deliverable.id,
			alternativeId: alternative.id,
			form: workFormFor( deliverable, alternative ),
			title: sprintf(
				/* translators: 1: deliverable name, 2: alternative name */
				__( 'New revision of %1$s – %2$s', 'fair-events-experimental' ),
				deliverable.label,
				alternativeName( alternative, index )
			),
		} );
	};

	const openDetails = ( deliverable, place ) =>
		openEditor( {
			mode: 'details',
			place,
			deliverableId: deliverable.id,
			form: detailsFormFor( deliverable ),
		} );

	const closeEditor = () => {
		setSaveError( null );
		setEditor( null );
	};

	const libraryError = () => ( {
		message: __(
			'The Media Library could not be opened. Reload the page and try again.',
			'fair-events-experimental'
		),
	} );

	const saveEditor = async () => {
		if ( saving || ! editor ) {
			return;
		}
		setSaving( true );
		setSaveError( null );
		const { mode, form, deliverableId, alternativeId } = editor;
		try {
			let request;
			if ( 'details' === mode ) {
				request = {
					path: itemPath( deliverableId ),
					method: 'PATCH',
					data: detailsPayload( form, editor.original ),
				};
			} else if ( 'create' === mode ) {
				request = {
					path: listPath,
					method: 'POST',
					data: workPayload( form, mode ),
				};
			} else if ( 'alternative' === mode ) {
				request = {
					path: `${ itemPath( deliverableId ) }/alternatives`,
					method: 'POST',
					data: workPayload( form, mode ),
				};
			} else {
				request = {
					path: `${ itemPath(
						deliverableId
					) }/alternatives/${ alternativeId }/revisions`,
					method: 'POST',
					data: workPayload( form, mode ),
				};
			}
			const saved = await apiFetch( request );
			const messages = {
				create: /* translators: %s: deliverable name */ __(
					'“%s” was created in Production.',
					'fair-events-experimental'
				),
				alternative: /* translators: %s: deliverable name */ __(
					'An alternative of “%s” was added.',
					'fair-events-experimental'
				),
				revision: /* translators: %s: deliverable name */ __(
					'A new revision of “%s” was saved. Earlier revisions and their feedback are kept.',
					'fair-events-experimental'
				),
				details: /* translators: %s: deliverable name */ __(
					'The details of “%s” were saved.',
					'fair-events-experimental'
				),
			};
			setEditor( null );
			setNotice( {
				status: 'success',
				message: sprintf( messages[ mode ], saved.label ),
			} );
			await refresh();
		} catch ( err ) {
			setSaveError(
				errorOf(
					err,
					__(
						'The changes could not be saved. Nothing was changed — try again.',
						'fair-events-experimental'
					)
				)
			);
		} finally {
			setSaving( false );
		}
	};

	const openPublish = ( deliverable, revisionId ) => {
		setNotice( null );
		setPublishError( null );
		setPublishing( {
			deliverableId: deliverable.id,
			form: publishFormFor( deliverable, revisionId ),
		} );
	};

	const publishLatest = ( deliverable ) => {
		const [ newest ] = allRevisions( deliverable );
		openPublish( deliverable, newest?.revision.id );
	};

	const confirmPublish = async () => {
		const deliverable = findItem( publishing.deliverableId );
		/* translators: %s: deliverable name */
		const updatedText = __(
			'The Ready to publish item of “%s” was updated.',
			'fair-events-experimental'
		);
		/* translators: %s: deliverable name */
		const readyText = __(
			'“%s” is ready to publish.',
			'fair-events-experimental'
		);
		setPublishBusy( true );
		setPublishError( null );
		try {
			const saved = await apiFetch( {
				path: `${ itemPath( publishing.deliverableId ) }/publication`,
				method: 'PUT',
				data: publishPayload( publishing.form ),
			} );
			setPublishing( null );
			setNotice( {
				status: 'success',
				message: sprintf(
					deliverable?.publication ? updatedText : readyText,
					saved.label
				),
			} );
			await refresh();
		} catch ( err ) {
			setPublishError(
				errorOf(
					err,
					__(
						'The approval could not be saved. Nothing was changed — try again.',
						'fair-events-experimental'
					)
				)
			);
		} finally {
			setPublishBusy( false );
		}
	};

	const openMediaEdit = ( deliverable ) => {
		const form = mediaFormFor( deliverable );
		setNotice( null );
		setMediaError( null );
		setMediaEdit( {
			deliverableId: deliverable.id,
			publicationId: deliverable.publication.id,
			form,
			original: form,
		} );
	};

	const saveMedia = async () => {
		setMediaBusy( true );
		setMediaError( null );
		try {
			const saved = await apiFetch( {
				path: `${ itemPath( mediaEdit.deliverableId ) }/publication`,
				method: 'PUT',
				data: publicationMediaPayload(
					mediaEdit.form,
					mediaEdit.publicationId
				),
			} );
			setMediaEdit( null );
			setNotice( {
				status: 'success',
				message: sprintf(
					/* translators: %s: deliverable name */
					__(
						'The media of “%s” was updated.',
						'fair-events-experimental'
					),
					saved.label
				),
			} );
			await refresh();
		} catch ( err ) {
			setMediaError(
				errorOf(
					err,
					__(
						'The media could not be saved. Nothing was changed — try again.',
						'fair-events-experimental'
					)
				)
			);
			if ( 'marketing_publication_changed' === err?.code ) {
				// Reopening the editor then starts from the current version.
				await loadItems().catch( () => {} );
			}
		} finally {
			setMediaBusy( false );
		}
	};

	const confirmDelete = () =>
		deletion.run(
			async ( target ) => {
				await apiFetch( {
					path: itemPath( target.id ),
					method: 'DELETE',
				} );
				setNotice( {
					status: 'success',
					message: sprintf(
						/* translators: %s: deliverable name */
						__( '“%s” was deleted.', 'fair-events-experimental' ),
						target.label
					),
				} );
				await refresh();
				if ( target.legacy ) {
					reviews.reload?.();
				}
			},
			__(
				'The deliverable could not be deleted. Nothing was changed — try again.',
				'fair-events-experimental'
			)
		);

	const renderEditor = () =>
		'details' === editor.mode ? (
			<DetailsEditor
				editor={ {
					...editor,
					deliverable: findItem( editor.deliverableId ),
				} }
				options={ options }
				saving={ saving }
				error={ saveError }
				onChange={ ( form ) => setEditor( { ...editor, form } ) }
				onSave={ saveEditor }
				onCancel={ closeEditor }
			/>
		) : (
			<WorkEditor
				owner={ owner }
				editor={ editor }
				options={ options }
				saving={ saving }
				error={ saveError }
				onChange={ ( form ) => setEditor( { ...editor, form } ) }
				onSave={ saveEditor }
				onCancel={ closeEditor }
				onMediaUnavailable={ () => setSaveError( libraryError() ) }
			/>
		);

	const editorAfter = ( deliverable, place ) =>
		editor &&
		editor.deliverableId === deliverable.id &&
		( 'details' !== editor.mode || editor.place === place ) &&
		( 'details' === editor.mode || 'production' === place ) &&
		findItem( editor.deliverableId )
			? renderEditor()
			: null;

	const productionItems = inProduction( items );
	const readyItems = readyToPublish( items );
	// A revision editor whose deliverable left Production (it was only
	// ready to publish) is shown under its Ready to publish card instead.
	const orphanEditor =
		editor &&
		'details' !== editor.mode &&
		'create' !== editor.mode &&
		! productionItems.some( ( item ) => item.id === editor.deliverableId );
	const publishTarget = publishing
		? findItem( publishing.deliverableId )
		: null;
	const mediaTarget = mediaEdit ? findItem( mediaEdit.deliverableId ) : null;

	return (
		<VStack
			spacing={ 4 }
			className="fair-events-marketing"
			style={ { marginTop: '16px' } }
		>
			<ImageBrief brief={ brief } isOccasion={ occasion } />

			<Card>
				<CardBody>
					<div className="fair-events-marketing-intro">
						<div>
							<h2>
								{ __(
									'Marketing',
									'fair-events-experimental'
								) }
							</h2>
							<p>
								{ occasion
									? __(
											'The marketing work for this occasion, from the first draft to the approved version. Assigned team members see what is ready to publish on the occasion page while signed in.',
											'fair-events-experimental'
										)
									: __(
											'The marketing work for this date, from the first draft to the approved version. It belongs to this date only: other dates of a series have their own.',
											'fair-events-experimental'
										) }
							</p>
							<p className="fair-events-workflow-counts">
								{ [
									sprintf(
										/* translators: %d: number of deliverables in production */
										_n(
											'%d in Production',
											'%d in Production',
											counts.production,
											'fair-events-experimental'
										),
										counts.production
									),
									sprintf(
										/* translators: %d: number of deliverables ready to publish */
										_n(
											'%d ready to publish',
											'%d ready to publish',
											counts.ready_to_publish,
											'fair-events-experimental'
										),
										counts.ready_to_publish
									),
									summary.unpublished > 0 &&
										unpublishedText( summary.unpublished ),
								]
									.filter( Boolean )
									.join( ' · ' ) }
							</p>
							{ options.team_page_url && (
								<div className="fair-events-marketing-buttons">
									<Button
										variant="link"
										href={ options.team_page_url }
										target="_blank"
										rel="noopener noreferrer"
									>
										{ __(
											'Open team page',
											'fair-events-experimental'
										) }
									</Button>
									<CopyUrlButton
										url={ options.team_page_url }
										label={ __(
											'Copy team page link',
											'fair-events-experimental'
										) }
									/>
								</div>
							) }
							{ options.share_url && (
								<div className="fair-events-marketing-buttons">
									<Button
										variant="link"
										href={ options.share_url }
										target="_blank"
										rel="noopener noreferrer"
									>
										{ __(
											'Open public page',
											'fair-events-experimental'
										) }
									</Button>
									<CopyUrlButton
										url={ options.share_url }
										label={ __(
											'Copy public page link',
											'fair-events-experimental'
										) }
									/>
									{ options.index_url && (
										<Button
											variant="link"
											href={ options.index_url }
											target="_blank"
											rel="noopener noreferrer"
										>
											{ __(
												'All events’ public pages',
												'fair-events-experimental'
											) }
										</Button>
									) }
								</div>
							) }
						</div>
					</div>
				</CardBody>
			</Card>

			{ notice && (
				<Notice
					status={ notice.status }
					isDismissible
					onRemove={ () => setNotice( null ) }
				>
					{ notice.message }
				</Notice>
			) }

			<section
				className="fair-events-workflow-section"
				aria-labelledby="fair-events-workflow-production"
			>
				<VStack spacing={ 4 }>
					<div className="fair-events-workflow-section-header">
						<div>
							<h2 id="fair-events-workflow-production">
								{ __(
									'Production',
									'fair-events-experimental'
								) }
							</h2>
							<p className="fair-events-marketing-hint">
								{ __(
									'Work in progress: each deliverable with its alternative designs and numbered revisions. Feedback stays with the revision it was written on.',
									'fair-events-experimental'
								) }
							</p>
						</div>
						<Button
							variant="primary"
							onClick={ openCreate }
							disabled={ actionsDisabled }
							accessibleWhenDisabled
						>
							{ __(
								'New deliverable',
								'fair-events-experimental'
							) }
						</Button>
					</div>
					{ editor && (
						<p className="fair-events-marketing-hint">
							{ __(
								'Save or cancel the open editor to start other work.',
								'fair-events-experimental'
							) }
						</p>
					) }
					{ editor && 'create' === editor.mode && renderEditor() }
					{ 0 === productionItems.length && (
						<p className="fair-events-marketing-empty">
							{ __(
								'Nothing in production. Start with New deliverable.',
								'fair-events-experimental'
							) }
						</p>
					) }
					{ productionItems.map( ( deliverable ) => (
						<VStack key={ deliverable.id } spacing={ 4 }>
							<ProductionCard
								deliverable={ deliverable }
								options={ options }
								actionsDisabled={ actionsDisabled }
								onRevise={ ( alternative ) =>
									openRevision( deliverable, alternative )
								}
								onAlternative={ () =>
									openAlternative( deliverable )
								}
								onPublish={ () => publishLatest( deliverable ) }
								onDetails={ () =>
									openDetails( deliverable, 'production' )
								}
								onDelete={ () => deletion.open( deliverable ) }
							/>
							{ editorAfter( deliverable, 'production' ) }
						</VStack>
					) ) }

					{ reviewsAvailable && (
						<ReviewRequests
							owner={ owner }
							options={ options }
							deliverables={ items }
							reviews={ reviews }
						/>
					) }
				</VStack>
			</section>

			<section
				className="fair-events-workflow-section"
				aria-labelledby="fair-events-workflow-ready"
			>
				<VStack spacing={ 4 }>
					<div className="fair-events-workflow-section-header">
						<div>
							<h2 id="fair-events-workflow-ready">
								{ __(
									'Ready to publish',
									'fair-events-experimental'
								) }
							</h2>
							<p className="fair-events-marketing-hint">
								{ occasion
									? __(
											'The approved version of each deliverable, with the text and days to use it. Assigned team members see only these on the occasion page. Each stays as approved when new revisions are saved, until you update it.',
											'fair-events-experimental'
										)
									: __(
											'The approved version of each deliverable, with the text and days to use it. Only these are on the public page. Each stays as approved when new revisions are saved, until you update it.',
											'fair-events-experimental'
										) }
							</p>
						</div>
					</div>
					{ 0 === readyItems.length && (
						<p className="fair-events-marketing-empty">
							{ __(
								'Nothing is ready to publish yet. Move a revision here from Production when you approve it.',
								'fair-events-experimental'
							) }
						</p>
					) }
					{ readyItems.map( ( deliverable ) => (
						<VStack key={ deliverable.id } spacing={ 4 }>
							<ReadyCard
								deliverable={ deliverable }
								options={ options }
								actionsDisabled={ actionsDisabled }
								onUpdate={ () =>
									openPublish(
										deliverable,
										newerRevisions( deliverable )[ 0 ]
											?.revision.id
									)
								}
								onEdit={ () =>
									openPublish(
										deliverable,
										deliverable.publication.source
											.revision_id
									)
								}
								onEditMedia={
									occasion
										? () => openMediaEdit( deliverable )
										: undefined
								}
								onDetails={ () =>
									openDetails( deliverable, 'ready' )
								}
								onRecord={ () =>
									publications.record( deliverable )
								}
								onCorrect={ publications.correct }
								onRemove={ publications.remove }
								onRevise={ ( alternative ) =>
									openRevision( deliverable, alternative )
								}
								onAlternative={ () =>
									openAlternative( deliverable )
								}
							/>
							{ editorAfter( deliverable, 'ready' ) }
							{ orphanEditor &&
								editor.deliverableId === deliverable.id &&
								renderEditor() }
						</VStack>
					) ) }
				</VStack>
			</section>

			<PublicationDialogs
				dialogs={ publications }
				recording={ summary.recording }
				pathOf={ ( deliverable ) =>
					`${ itemPath( deliverable.id ) }/publication-records`
				}
				onDone={ async ( message ) => {
					setNotice( { status: 'success', message } );
					await refresh();
				} }
			/>

			{ publishing && publishTarget && (
				<PublishModal
					deliverable={ publishTarget }
					form={ publishing.form }
					options={ options }
					busy={ publishBusy }
					error={ publishError }
					onChange={ ( form ) =>
						setPublishing( { ...publishing, form } )
					}
					onConfirm={ confirmPublish }
					onCancel={ () => {
						setPublishError( null );
						setPublishing( null );
					} }
				/>
			) }

			{ mediaEdit && mediaTarget && (
				<MediaModal
					owner={ owner }
					deliverable={ mediaTarget }
					form={ mediaEdit.form }
					original={ mediaEdit.original }
					saving={ mediaBusy }
					error={ mediaError }
					onFiles={ ( files ) =>
						setMediaEdit(
							( current ) =>
								current && {
									...current,
									form: { ...current.form, files },
								}
						)
					}
					onSave={ saveMedia }
					onCancel={ () => {
						setMediaError( null );
						setMediaEdit( null );
					} }
					onMediaUnavailable={ () => setMediaError( libraryError() ) }
				/>
			) }

			{ deletion.target && (
				<ConfirmActionModal
					title={ sprintf(
						/* translators: %s: deliverable name */
						__(
							'Delete deliverable — %s',
							'fair-events-experimental'
						),
						deletion.target.label
					) }
					confirmLabel={ __(
						'Delete deliverable',
						'fair-events-experimental'
					) }
					busyLabel={ __( 'Deleting…', 'fair-events-experimental' ) }
					isDestructive
					isBusy={ deletion.isBusy }
					error={ deletion.error }
					onConfirm={ confirmDelete }
					onCancel={ deletion.close }
				>
					<p>
						{ sprintf(
							/* translators: 1: deliverable name, 2: number of revisions */
							_n(
								'“%1$s” is deleted with its %2$d revision and all feedback on it, and leaves any review request. The files stay in the Media Library. This cannot be undone.',
								'“%1$s” is deleted with its %2$d revisions and all feedback on them, and leaves any review request. The files stay in the Media Library. This cannot be undone.',
								allRevisions( deletion.target ).length,
								'fair-events-experimental'
							),
							deletion.target.label,
							allRevisions( deletion.target ).length
						) }
					</p>
				</ConfirmActionModal>
			) }
		</VStack>
	);
}
