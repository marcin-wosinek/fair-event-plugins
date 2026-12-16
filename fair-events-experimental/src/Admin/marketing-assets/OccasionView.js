/**
 * One occasion: its name and team, the link for team members, and its
 * assets.
 *
 * @package FairEventsExperimental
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
	CheckboxControl,
	Notice,
	Spinner,
	TextControl,
	__experimentalVStack as VStack,
} from '@wordpress/components';
import ConfirmActionModal, {
	useConfirmAction,
} from '../components/ConfirmActionModal.js';
import AssetForm from './AssetForm.js';
import MarketingAssets from '../manage-event-marketing-assets/MarketingAssets.js';
import { occasionOwner } from '../manage-event-marketing-assets/owner.js';
import {
	createAsset,
	deleteAsset,
	deleteOccasion,
	fetchImage,
	loadOccasion,
	loadTeamMembers,
	updateAsset,
	updateOccasion,
} from './api.js';
import {
	copyAssetText,
	hasMeaningfulText,
	memberName,
	occasionUrl,
	saveBlob,
} from './utils.js';

const settings = () => window.fairEventsMarketingAssetsData || {};

const sameIds = ( a, b ) =>
	a.length === b.length && a.every( ( id ) => b.includes( id ) );

function AssetCard( { occasionId, asset, onEdit, onDelete } ) {
	const [ message, setMessage ] = useState( null );

	const copy = async () => {
		try {
			await copyAssetText( asset );
			setMessage( {
				status: 'success',
				text: __( 'Text copied.', 'fair-events-experimental' ),
			} );
		} catch {
			setMessage( {
				status: 'error',
				text: __(
					'Copying is not available in this browser.',
					'fair-events-experimental'
				),
			} );
		}
	};

	const download = async () => {
		try {
			saveBlob(
				await fetchImage( occasionId, asset.id, true ),
				asset.image.name
			);
		} catch ( err ) {
			setMessage( {
				status: 'error',
				text:
					err?.message ||
					__(
						'The image could not be downloaded.',
						'fair-events-experimental'
					),
			} );
		}
	};

	return (
		<li className="fair-events-marketing-assets__asset">
			<h3>{ asset.label }</h3>
			{ hasMeaningfulText( asset.text ) && (
				<p className="fair-events-marketing-assets__text">
					{ 'html' === asset.text_format
						? new window.DOMParser().parseFromString(
								asset.text,
								'text/html'
							).body.textContent
						: asset.text }
				</p>
			) }
			{ asset.image && (
				<p className="description">
					{ sprintf(
						/* translators: %s: image file name */
						__( 'Image: %s', 'fair-events-experimental' ),
						asset.image.name
					) }
				</p>
			) }
			{ message && (
				<Notice
					status={ message.status }
					onRemove={ () => setMessage( null ) }
				>
					{ message.text }
				</Notice>
			) }
			<div className="fair-events-marketing-assets__buttons">
				<Button variant="secondary" onClick={ () => onEdit( asset ) }>
					{ __( 'Edit', 'fair-events-experimental' ) }
				</Button>
				{ hasMeaningfulText( asset.text ) && (
					<Button variant="secondary" onClick={ copy }>
						{ __( 'Copy text', 'fair-events-experimental' ) }
					</Button>
				) }
				{ asset.image && (
					<Button variant="secondary" onClick={ download }>
						{ __( 'Download image', 'fair-events-experimental' ) }
					</Button>
				) }
				<Button
					variant="tertiary"
					isDestructive
					onClick={ ( event ) =>
						onDelete( asset, event.currentTarget )
					}
				>
					{ __( 'Delete', 'fair-events-experimental' ) }
				</Button>
			</div>
		</li>
	);
}

export default function OccasionView( {
	occasionId,
	onBack,
	onChanged,
	onDirtyChange,
} ) {
	const [ occasion, setOccasion ] = useState( null );
	const [ loadError, setLoadError ] = useState( '' );
	const [ directory, setDirectory ] = useState( [] );
	const [ name, setName ] = useState( '' );
	const [ memberIds, setMemberIds ] = useState( [] );
	const [ detailsError, setDetailsError ] = useState( '' );
	const [ savingDetails, setSavingDetails ] = useState( false );
	const [ notice, setNotice ] = useState( null );
	const [ editing, setEditing ] = useState( null );
	const [ assetError, setAssetError ] = useState( '' );
	const [ savingAsset, setSavingAsset ] = useState( false );
	const [ detailsDirtyFlag, setDetailsDirtyFlag ] = useState( false );
	const [ formDirty, setFormDirty ] = useState( false );
	const [ workDirty, setWorkDirty ] = useState( false );
	const inFlight = useRef( false );
	const headingRef = useRef( null );
	const removeOccasion = useConfirmAction();
	const removeAsset = useConfirmAction();
	const {
		teamMembersAvailable,
		teamMembersUrl,
		occasionUrlBase,
		occasionQueryVar,
	} = settings();

	const apply = useCallback( ( next ) => {
		setOccasion( next );
		setName( next.name );
		setMemberIds( ( next.members || [] ).map( ( member ) => member.id ) );
	}, [] );

	useEffect( () => {
		let active = true;
		setOccasion( null );
		setLoadError( '' );
		loadOccasion( occasionId )
			.then( ( next ) => active && apply( next ) )
			.catch(
				( err ) =>
					active &&
					setLoadError(
						err?.message ||
							__(
								'The occasion could not be loaded. Reload the page to try again.',
								'fair-events-experimental'
							)
					)
			);
		if ( teamMembersAvailable ) {
			loadTeamMembers()
				.then( ( members ) => active && setDirectory( members ) )
				.catch( () => active && setDirectory( [] ) );
		}
		return () => {
			active = false;
		};
	}, [ occasionId, apply, teamMembersAvailable ] );

	const savedIds = ( occasion?.members || [] ).map( ( member ) => member.id );
	const detailsDirty =
		!! occasion &&
		( name !== occasion.name || ! sameIds( memberIds, savedIds ) );

	useEffect( () => {
		setDetailsDirtyFlag( detailsDirty );
	}, [ detailsDirty ] );
	useEffect( () => {
		onDirtyChange?.( detailsDirtyFlag || formDirty || workDirty );
		return () => onDirtyChange?.( false );
	}, [ detailsDirtyFlag, formDirty, workDirty, onDirtyChange ] );

	// The workflow editor reports unsaved work per tab name.
	const trackWork = useCallback(
		( tab, dirty ) => setWorkDirty( !! dirty ),
		[]
	);
	const owner = useMemo( () => occasionOwner( occasionId ), [ occasionId ] );

	const saveDetails = async () => {
		if ( inFlight.current ) {
			return;
		}
		inFlight.current = true;
		setSavingDetails( true );
		setDetailsError( '' );
		try {
			const data = { name };
			if ( teamMembersAvailable ) {
				data.member_ids = memberIds;
			}
			apply( await updateOccasion( occasionId, data ) );
			setNotice( __( 'Occasion saved.', 'fair-events-experimental' ) );
			onChanged?.();
		} catch ( err ) {
			setDetailsError(
				err?.message ||
					__(
						'The occasion could not be saved. Your changes are still here.',
						'fair-events-experimental'
					)
			);
		} finally {
			inFlight.current = false;
			setSavingDetails( false );
		}
	};

	const refresh = async () => apply( await loadOccasion( occasionId ) );

	const saveAsset = async ( form ) => {
		if ( inFlight.current ) {
			return;
		}
		inFlight.current = true;
		setSavingAsset( true );
		setAssetError( '' );
		try {
			if ( editing?.id ) {
				await updateAsset( occasionId, editing.id, form );
			} else {
				await createAsset( occasionId, form );
			}
			await refresh();
			setEditing( null );
			setNotice( __( 'Asset saved.', 'fair-events-experimental' ) );
			onChanged?.();
		} catch ( err ) {
			setAssetError(
				err?.message ||
					__(
						'The asset could not be saved. Your changes are still here.',
						'fair-events-experimental'
					)
			);
		} finally {
			inFlight.current = false;
			setSavingAsset( false );
		}
	};

	if ( loadError ) {
		return (
			<Notice status="error" isDismissible={ false }>
				{ loadError }
			</Notice>
		);
	}
	if ( ! occasion ) {
		return <Spinner />;
	}

	const link = occasionUrl(
		occasionUrlBase || '',
		occasionQueryVar || '',
		occasion.id
	);
	const shareCopy = async () => {
		try {
			await window.navigator.clipboard.writeText( link );
			setNotice( __( 'Link copied.', 'fair-events-experimental' ) );
		} catch {
			setNotice(
				__( 'Select the link and copy it.', 'fair-events-experimental' )
			);
		}
	};

	return (
		<div className="wrap fair-events-marketing-assets-page">
			<VStack spacing={ 3 }>
				<div>
					<Button variant="link" onClick={ onBack }>
						{ __( '← All occasions', 'fair-events-experimental' ) }
					</Button>
				</div>
				<h1
					ref={ headingRef }
					tabIndex={ -1 }
					style={ { margin: 0, overflowWrap: 'anywhere' } }
				>
					{ sprintf(
						/* translators: %s: occasion name */
						__( 'Occasion: %s', 'fair-events-experimental' ),
						occasion.name
					) }
				</h1>
				<hr className="wp-header-end" />
				{ notice && (
					<Notice
						status="success"
						onRemove={ () => setNotice( null ) }
					>
						{ notice }
					</Notice>
				) }

				<section aria-labelledby="fair-occasion-details">
					<VStack spacing={ 3 }>
						<h2 id="fair-occasion-details">
							{ __(
								'Occasion and team',
								'fair-events-experimental'
							) }
						</h2>
						{ detailsError && (
							<Notice status="error" isDismissible={ false }>
								{ detailsError }
							</Notice>
						) }
						<TextControl
							label={ __(
								'Occasion name',
								'fair-events-experimental'
							) }
							value={ name }
							onChange={ setName }
							__nextHasNoMarginBottom
						/>
						{ teamMembersAvailable ? (
							<fieldset>
								<legend>
									{ __(
										'Team members who can view these assets',
										'fair-events-experimental'
									) }
								</legend>
								{ 0 === directory.length ? (
									<p className="description">
										{ __(
											'There are no team member profiles yet.',
											'fair-events-experimental'
										) }{ ' ' }
										{ teamMembersUrl && (
											<a href={ teamMembersUrl }>
												{ __(
													'Add team members',
													'fair-events-experimental'
												) }
											</a>
										) }
									</p>
								) : (
									<ul className="fair-events-marketing-assets__members">
										{ directory.map( ( member ) => (
											<li key={ member.id }>
												<CheckboxControl
													label={
														memberName( member ) +
														( member.user_id
															? ''
															: ' — ' +
																__(
																	'no WordPress account linked, cannot sign in to view',
																	'fair-events-experimental'
																) )
													}
													checked={ memberIds.includes(
														member.id
													) }
													onChange={ ( checked ) =>
														setMemberIds(
															( ids ) =>
																checked
																	? [
																			...ids,
																			member.id,
																		]
																	: ids.filter(
																			(
																				id
																			) =>
																				id !==
																				member.id
																		)
														)
													}
													__nextHasNoMarginBottom
												/>
											</li>
										) ) }
									</ul>
								) }
							</fieldset>
						) : (
							<p className="description">
								{ __(
									'Team Members is turned off. Assigned team members keep their assignment but cannot view this occasion until it is turned on again.',
									'fair-events-experimental'
								) }
							</p>
						) }
						{ detailsDirty && (
							<p className="description" style={ { margin: 0 } }>
								{ __(
									'Unsaved changes',
									'fair-events-experimental'
								) }
							</p>
						) }
						{ ! hasMeaningfulText( name ) && (
							<p className="description" style={ { margin: 0 } }>
								{ __(
									'A name is required.',
									'fair-events-experimental'
								) }
							</p>
						) }
						<div className="fair-events-marketing-assets__buttons">
							<Button
								variant="primary"
								isBusy={ savingDetails }
								disabled={
									savingDetails ||
									! detailsDirty ||
									! hasMeaningfulText( name )
								}
								accessibleWhenDisabled
								onClick={ saveDetails }
							>
								{ __(
									'Save occasion',
									'fair-events-experimental'
								) }
							</Button>
						</div>
						{ teamMembersAvailable && (
							<div className="fair-events-marketing-assets__share">
								<p style={ { margin: '0 0 4px' } }>
									{ __(
										'Link for signed-in team members (read-only):',
										'fair-events-experimental'
									) }
								</p>
								<p style={ { margin: '0 0 8px' } }>
									<code>{ link }</code>
								</p>
								<Button
									variant="secondary"
									onClick={ shareCopy }
								>
									{ __(
										'Copy link',
										'fair-events-experimental'
									) }
								</Button>
							</div>
						) }
					</VStack>
				</section>

				{ occasion.workflow ? (
					<section
						aria-label={ __(
							'Marketing work',
							'fair-events-experimental'
						) }
					>
						<MarketingAssets
							owner={ owner }
							setTabDirty={ trackWork }
						/>
					</section>
				) : (
					<section aria-labelledby="fair-occasion-assets">
						<VStack spacing={ 3 }>
							<h2 id="fair-occasion-assets">
								{ __( 'Assets', 'fair-events-experimental' ) }
							</h2>
							<Notice status="warning" isDismissible={ false }>
								{ __(
									'This occasion still uses the earlier asset editor: its assets could not be moved to Production and Ready to publish yet. They move automatically on a later page load; the team keeps seeing them meanwhile.',
									'fair-events-experimental'
								) }
							</Notice>
							{ editing ? (
								<div>
									<h3>
										{ editing.id
											? __(
													'Edit asset',
													'fair-events-experimental'
												)
											: __(
													'New asset',
													'fair-events-experimental'
												) }
									</h3>
									<AssetForm
										key={ editing.id || 'new' }
										occasionId={ occasion.id }
										asset={ editing.id ? editing : null }
										isSaving={ savingAsset }
										error={ assetError }
										onSave={ saveAsset }
										onCancel={ () => {
											setEditing( null );
											setAssetError( '' );
										} }
										onDirtyChange={ setFormDirty }
									/>
								</div>
							) : (
								<div>
									<Button
										variant="primary"
										onClick={ () => setEditing( {} ) }
									>
										{ __(
											'Add asset',
											'fair-events-experimental'
										) }
									</Button>
								</div>
							) }
							{ 0 === occasion.assets.length ? (
								<p className="description">
									{ __(
										'This occasion has no assets yet.',
										'fair-events-experimental'
									) }
								</p>
							) : (
								<ul
									style={ {
										margin: 0,
										padding: 0,
										listStyle: 'none',
										display: 'grid',
										gap: 16,
									} }
								>
									{ occasion.assets.map( ( asset ) => (
										<AssetCard
											key={ asset.id }
											occasionId={ occasion.id }
											asset={ asset }
											onEdit={ ( target ) => {
												setAssetError( '' );
												setEditing( target );
											} }
											onDelete={ removeAsset.open }
										/>
									) ) }
								</ul>
							) }
						</VStack>
					</section>
				) }

				<div>
					<Button
						variant="secondary"
						isDestructive
						onClick={ ( event ) =>
							removeOccasion.open( occasion, event.currentTarget )
						}
					>
						{ __( 'Delete occasion', 'fair-events-experimental' ) }
					</Button>
				</div>
			</VStack>

			{ removeAsset.target && (
				<ConfirmActionModal
					title={ sprintf(
						/* translators: %s: asset label */
						__( 'Delete asset — %s', 'fair-events-experimental' ),
						removeAsset.target.label
					) }
					confirmLabel={ __(
						'Delete asset',
						'fair-events-experimental'
					) }
					busyLabel={ __( 'Deleting…', 'fair-events-experimental' ) }
					isDestructive
					isBusy={ removeAsset.isBusy }
					error={ removeAsset.error }
					onConfirm={ () =>
						removeAsset.run(
							async ( asset ) => {
								await deleteAsset( occasionId, asset.id );
								await refresh();
								setNotice(
									__(
										'Asset deleted.',
										'fair-events-experimental'
									)
								);
								onChanged?.();
							},
							__(
								'The asset could not be deleted. Try again.',
								'fair-events-experimental'
							)
						)
					}
					onCancel={ removeAsset.close }
				>
					<p>
						{ __(
							'The text and image of this asset are deleted for the organizers and the team. The occasion and its other assets stay. This cannot be undone.',
							'fair-events-experimental'
						) }
					</p>
				</ConfirmActionModal>
			) }

			{ removeOccasion.target && (
				<ConfirmActionModal
					title={ sprintf(
						/* translators: %s: occasion name */
						__(
							'Delete occasion — %s',
							'fair-events-experimental'
						),
						removeOccasion.target.name
					) }
					confirmLabel={ __(
						'Delete occasion',
						'fair-events-experimental'
					) }
					busyLabel={ __( 'Deleting…', 'fair-events-experimental' ) }
					isDestructive
					isBusy={ removeOccasion.isBusy }
					error={ removeOccasion.error }
					onConfirm={ () =>
						removeOccasion.run(
							async () => {
								await deleteOccasion( occasionId );
								onChanged?.();
								onBack( true );
							},
							__(
								'The occasion could not be deleted. Try again.',
								'fair-events-experimental'
							)
						)
					}
					onCancel={ removeOccasion.close }
				>
					<p>
						{ occasion.workflow
							? __(
									'The occasion is deleted with its deliverables, revisions, feedback, review requests, image brief and Ready to publish items, and the team loses access to them. The files stay in the Media Library, and anyone with a file’s link can still open it. Team member profiles and event marketing are not changed. This cannot be undone.',
									'fair-events-experimental'
								)
							: sprintf(
									/* translators: %d: number of assets */
									__(
										'The occasion and its %d assets, with their images, are deleted, and the team loses access to them. Team member profiles and event assets are not changed. This cannot be undone.',
										'fair-events-experimental'
									),
									occasion.assets.length
								) }
					</p>
				</ConfirmActionModal>
			) }
		</div>
	);
}
