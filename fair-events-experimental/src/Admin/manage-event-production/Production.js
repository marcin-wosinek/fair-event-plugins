/**
 * Production - Manage Event tab
 *
 * Keeps the final video and the stills of this date, and shows the team's
 * written feedback beside each asset (#2633). Files upload to the Media
 * Library first and are saved as an asset only once they validate; a still
 * can also reuse an exact marketing version of the same date. The page
 * signed-in team members review on is linked from the intro; personal
 * links for teammates without an account are issued by the review request
 * card, shared with the Marketing tab.
 *
 * @package FairEventsExperimental
 */

import { useState, useEffect, useCallback, useRef } from '@wordpress/element';
import {
	Card,
	CardBody,
	Button,
	Spinner,
	Notice,
	SelectControl,
	TextControl,
	__experimentalVStack as VStack,
} from '@wordpress/components';
import { __, sprintf } from '@wordpress/i18n';
import apiFetch from '@wordpress/api-fetch';
import ConfirmActionModal, {
	useConfirmAction,
} from '../components/ConfirmActionModal.js';
import CopyUrlButton from '../components/CopyUrlButton.js';
import ReviewRequestsCard from '../components/ReviewRequestsCard.js';
import {
	basePath,
	canAddStill,
	reviewItems,
	reviewsPath,
	errorText,
	formatBytes,
	linkableVersions,
	ofKind,
	rememberUpload,
} from './productionModel.js';

export const TAB_NAME = 'production';

const marketingPath = ( eventDateId ) =>
	`/fair-events/v1/event-dates/${ eventDateId }/marketing-assets?per_page=100`;

const teamPath = ( eventDateId ) =>
	`/fair-events/v1/event-dates/${ eventDateId }/marketing-assets/options`;

/**
 * Wording of the review request card for production.
 */
const reviewCopy = {
	title: __( 'Review links', 'fair-events-experimental' ),
	description: __(
		'Send teammates a personal link to the video and stills you select. They can play and download them and leave written feedback without a WordPress account. Copy each link and send it yourself.',
		'fair-events-experimental'
	),
	teamHint: __(
		'Team members who are signed in with an account linked in Team members can review every asset on the team review page above.',
		'fair-events-experimental'
	),
	legend: __( 'Production assets', 'fair-events-experimental' ),
	noItems: __(
		'Add the final video or a still before asking for feedback.',
		'fair-events-experimental'
	),
	selectBlocker: __(
		'Select the video or at least one still.',
		'fair-events-experimental'
	),
	modalIntro: __(
		'Each selected team member gets a personal link. With it they can play and download only the selected assets and leave feedback, without a WordPress account.',
		'fair-events-experimental'
	),
	deletedItem: __( '(removed asset)', 'fair-events-experimental' ),
	requestedItems: ( labels ) =>
		sprintf(
			/* translators: %s: comma-separated production assets */
			__( 'Assets: %s', 'fair-events-experimental' ),
			labels.join( ', ' ) ||
				__( '(every asset was removed)', 'fair-events-experimental' )
		),
	replaceBody: __(
		'%s gets a new link to the same assets. Their current link stops working. The feedback they already sent stays.',
		'fair-events-experimental'
	),
};

/**
 * Upload one file to the Media Library through the production route.
 *
 * @param {number} eventDateId Event date ID.
 * @param {string} kind        `video`, `png` or `svg`.
 * @param {File}   file        File.
 * @return {Promise<number>} Attachment ID.
 */
async function uploadFile( eventDateId, kind, file ) {
	const body = new window.FormData();
	body.append( 'kind', kind );
	body.append( 'file', file );
	const result = await apiFetch( {
		path: `${ basePath( eventDateId ) }/files`,
		method: 'POST',
		body,
	} );
	return result.attachment_id;
}

export default function Production( { eventDateId, eventTitle } ) {
	const [ loading, setLoading ] = useState( true );
	const [ loadError, setLoadError ] = useState( null );
	const [ data, setData ] = useState( null );
	const [ versions, setVersions ] = useState( [] );
	const [ team, setTeam ] = useState( [] );
	const [ notice, setNotice ] = useState( null );
	const removal = useConfirmAction();

	const load = useCallback( async () => {
		const [ production, marketing, options ] = await Promise.all( [
			apiFetch( { path: basePath( eventDateId ) } ),
			apiFetch( { path: marketingPath( eventDateId ) } ).catch( () => ( {
				items: [],
			} ) ),
			apiFetch( { path: teamPath( eventDateId ) } ).catch( () => ( {} ) ),
		] );
		setData( production );
		setVersions( marketing.items || [] );
		setTeam( options.team?.members || [] );
	}, [ eventDateId ] );

	useEffect( () => {
		let cancelled = false;
		setLoading( true );
		setLoadError( null );
		load()
			.catch( ( err ) => {
				if ( ! cancelled ) {
					setLoadError(
						errorText(
							err,
							__(
								'The production assets could not be loaded.',
								'fair-events-experimental'
							)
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
	}, [ load ] );

	const refresh = useCallback( async () => {
		// The save already succeeded: a failed reload must not hide it.
		try {
			await load();
		} catch {
			setNotice( {
				status: 'warning',
				text: __(
					'Saved, but the list could not be reloaded. Reload the page to see it.',
					'fair-events-experimental'
				),
			} );
		}
	}, [ load ] );

	const confirmRemove = () =>
		removal.run(
			async ( target ) => {
				await apiFetch( {
					path: `${ basePath( eventDateId ) }/${ target.id }`,
					method: 'DELETE',
				} );
				setNotice( {
					status: 'success',
					text: sprintf(
						/* translators: %s: asset name */
						__(
							'Removed “%s” from production.',
							'fair-events-experimental'
						),
						target.title
					),
				} );
				await refresh();
			},
			__(
				'The asset could not be removed. Nothing was changed — try again.',
				'fair-events-experimental'
			)
		);

	if ( loading ) {
		return <Spinner />;
	}
	if ( loadError ) {
		return (
			<Notice status="error" isDismissible={ false }>
				{ loadError }
			</Notice>
		);
	}

	const video = ofKind( data.assets, 'video' )[ 0 ] || null;
	const stills = ofKind( data.assets, 'still' );
	const limit = formatBytes( data.max_upload_bytes );

	return (
		<VStack spacing={ 4 }>
			<Card>
				<CardBody>
					<div className="fair-events-production-intro">
						<div>
							<h2>
								{ __(
									'Production',
									'fair-events-experimental'
								) }
							</h2>
							<p>
								{ sprintf(
									/* translators: %s: event title */
									__(
										'The final video and the stills used to produce “%s”. Team members can play and download them on the review page, signed in or with a personal link, and leave written feedback, shown beside each asset here.',
										'fair-events-experimental'
									),
									eventTitle || ''
								) }
							</p>
						</div>
						<div>
							<Button
								variant="secondary"
								href={ data.review_url }
								target="_blank"
								rel="noopener noreferrer"
							>
								{ __(
									'Open team review page',
									'fair-events-experimental'
								) }
							</Button>
							<CopyUrlButton
								url={ data.review_url }
								label={ __(
									'Copy review page link',
									'fair-events-experimental'
								) }
							/>
						</div>
					</div>
				</CardBody>
			</Card>

			{ notice && (
				<Notice
					status={ notice.status }
					onRemove={ () => setNotice( null ) }
				>
					{ notice.text }
				</Notice>
			) }

			<ReviewRequestsCard
				config={ {
					requestsPath: reviewsPath( eventDateId ),
					items: reviewItems( data.assets ),
					team,
					copy: reviewCopy,
				} }
				data={ { reviews: data.reviews || [] } }
				loading={ false }
				error={ null }
				reload={ refresh }
			/>

			<section aria-labelledby="fair-events-production-video">
				<VStack spacing={ 3 }>
					<h3 id="fair-events-production-video">
						{ __( 'Final video', 'fair-events-experimental' ) }
					</h3>
					{ video ? (
						<AssetCard
							asset={ video }
							onRemove={ () => removal.open( video ) }
						/>
					) : (
						<VideoUpload
							eventDateId={ eventDateId }
							limit={ limit }
							onSaved={ async () => {
								setNotice( {
									status: 'success',
									text: __(
										'The final video was added.',
										'fair-events-experimental'
									),
								} );
								await refresh();
							} }
						/>
					) }
				</VStack>
			</section>

			<section aria-labelledby="fair-events-production-stills">
				<VStack spacing={ 3 }>
					<h3 id="fair-events-production-stills">
						{ __( 'Stills', 'fair-events-experimental' ) }
					</h3>
					{ 0 === stills.length && (
						<p>
							{ __(
								'No stills yet. Add a poster or other still below.',
								'fair-events-experimental'
							) }
						</p>
					) }
					{ stills.map( ( still ) => (
						<AssetCard
							key={ still.id }
							asset={ still }
							onRemove={ () => removal.open( still ) }
						/>
					) ) }
					<StillUpload
						eventDateId={ eventDateId }
						limit={ limit }
						onSaved={ async () => {
							setNotice( {
								status: 'success',
								text: __(
									'The still was added.',
									'fair-events-experimental'
								),
							} );
							await refresh();
						} }
					/>
					<MarketingStill
						eventDateId={ eventDateId }
						versions={ linkableVersions( versions, data.assets ) }
						onSaved={ async () => {
							setNotice( {
								status: 'success',
								text: __(
									'The marketing version is now a production still.',
									'fair-events-experimental'
								),
							} );
							await refresh();
						} }
					/>
				</VStack>
			</section>

			{ removal.target && (
				<ConfirmActionModal
					title={ sprintf(
						/* translators: %s: asset name */
						__(
							'Remove from production — %s',
							'fair-events-experimental'
						),
						removal.target.title
					) }
					confirmLabel={ __( 'Remove', 'fair-events-experimental' ) }
					busyLabel={ __( 'Removing…', 'fair-events-experimental' ) }
					isDestructive
					isBusy={ removal.isBusy }
					error={ removal.error }
					onConfirm={ confirmRemove }
					onCancel={ removal.close }
				>
					<p>
						{ sprintf(
							/* translators: %s: asset name */
							__(
								"“%s” leaves this event's production and its production feedback is deleted. The files stay in the Media Library and any marketing version keeps its files and feedback.",
								'fair-events-experimental'
							),
							removal.target.title
						) }
					</p>
					{ removal.target.comments.length > 0 && (
						<p>
							{ sprintf(
								/* translators: %d: number of comments */
								__(
									'%d comment(s) will be deleted.',
									'fair-events-experimental'
								),
								removal.target.comments.length
							) }
						</p>
					) }
				</ConfirmActionModal>
			) }
		</VStack>
	);
}

function FileLinks( { asset } ) {
	const { video, image, source } = asset;
	const links = [];
	if ( video?.available ) {
		links.push(
			<a
				key="video"
				href={ video.url }
				download={ video.filename || true }
			>
				{ __( 'Download video', 'fair-events-experimental' ) }
			</a>
		);
	}
	if ( image?.available ) {
		links.push(
			<a key="png" href={ image.url } download={ image.filename || true }>
				{ __( 'Download PNG', 'fair-events-experimental' ) }
			</a>
		);
	}
	if ( source?.available ) {
		links.push(
			<a
				key="svg"
				href={ source.url }
				download={ source.filename || true }
			>
				{ __( 'Download SVG source', 'fair-events-experimental' ) }
			</a>
		);
	}
	return links.length ? (
		<p className="fair-events-production-links">{ links }</p>
	) : null;
}

function AssetCard( { asset, onRemove } ) {
	const { video, image, source } = asset;
	const missing = [ video, image, source ].filter(
		( file ) => file && ! file.available
	);

	return (
		<Card className="fair-events-production-card">
			<CardBody>
				<div className="fair-events-production-card-header">
					<h4>{ asset.title }</h4>
					<Button
						variant="secondary"
						isDestructive
						onClick={ onRemove }
						aria-label={ sprintf(
							/* translators: %s: asset name */
							__(
								'Remove %s from production',
								'fair-events-experimental'
							),
							asset.title
						) }
					>
						{ __( 'Remove', 'fair-events-experimental' ) }
					</Button>
				</div>
				{ asset.marketing_asset_id && (
					<p>
						{ __(
							'Shared with a marketing version: both use the same files.',
							'fair-events-experimental'
						) }
					</p>
				) }
				{ video?.available && (
					// eslint-disable-next-line jsx-a11y/media-has-caption -- The final cut has no caption track to offer.
					<video
						className="fair-events-production-media"
						controls
						preload="metadata"
						src={ video.url }
					/>
				) }
				{ image?.available && (
					<img
						className="fair-events-production-media"
						src={ image.url }
						alt={ image.alt || asset.title }
					/>
				) }
				{ missing.length > 0 && (
					<Notice status="warning" isDismissible={ false }>
						{ __(
							'A file of this asset is no longer in the Media Library. Remove the asset and add it again.',
							'fair-events-experimental'
						) }
					</Notice>
				) }
				<FileLinks asset={ asset } />
				<div className="fair-events-production-comments">
					<h4>
						{ sprintf(
							/* translators: %d: number of comments */
							__( 'Feedback (%d)', 'fair-events-experimental' ),
							asset.comments.length
						) }
					</h4>
					{ 0 === asset.comments.length ? (
						<p>
							{ __(
								'No feedback yet.',
								'fair-events-experimental'
							) }
						</p>
					) : (
						<ul>
							{ asset.comments.map( ( comment ) => (
								<li key={ comment.id }>
									<span className="fair-events-production-comment-meta">
										{ comment.author }
										{ ' · ' }
										{ new Date(
											comment.created_at
										).toLocaleString() }
									</span>
									{ comment.body }
								</li>
							) ) }
						</ul>
					) }
				</div>
			</CardBody>
		</Card>
	);
}

/**
 * Save guard shared by the three add forms: ignore a second submit while
 * one is in flight, before the re-render disables the button.
 */
function useSubmit() {
	const [ saving, setSaving ] = useState( false );
	const [ error, setError ] = useState( null );
	const inFlight = useRef( false );

	const submit = async ( action, fallback ) => {
		if ( inFlight.current ) {
			return false;
		}
		inFlight.current = true;
		setSaving( true );
		setError( null );
		try {
			await action();
			return true;
		} catch ( err ) {
			setError( errorText( err, fallback ) );
			return false;
		} finally {
			inFlight.current = false;
			setSaving( false );
		}
	};

	return { saving, error, submit };
}

function VideoUpload( { eventDateId, limit, onSaved } ) {
	const [ file, setFile ] = useState( null );
	const [ uploadedId, setUploadedId ] = useState( null );
	const [ inputKey, setInputKey ] = useState( 0 );
	const { saving, error, submit } = useSubmit();

	const save = async () => {
		const ok = await submit(
			async () => {
				let id = uploadedId;
				if ( ! id ) {
					id = await uploadFile( eventDateId, 'video', file );
					setUploadedId( id );
				}
				await apiFetch( {
					path: basePath( eventDateId ),
					method: 'POST',
					data: { kind: 'video', video_attachment_id: id },
				} );
			},
			__(
				'The video was not saved. Nothing was changed — try again.',
				'fair-events-experimental'
			)
		);
		if ( ok ) {
			setFile( null );
			setUploadedId( null );
			setInputKey( ( key ) => key + 1 );
			await onSaved();
		}
	};

	return (
		<Card>
			<CardBody>
				<div className="fair-events-production-form">
					<label htmlFor="fair-events-production-video-file">
						{ __(
							'Upload the final video',
							'fair-events-experimental'
						) }
					</label>
					<input
						key={ inputKey }
						id="fair-events-production-video-file"
						type="file"
						accept="video/mp4,video/webm,video/quicktime,video/ogg,.mp4,.webm,.mov,.ogv"
						disabled={ saving }
						onChange={ ( event ) => {
							setFile( event.target.files?.[ 0 ] || null );
							setUploadedId( null );
						} }
					/>
					<p className="description">
						{ limit
							? sprintf(
									/* translators: %s: upload limit, such as 64 MB */
									__(
										'MP4, WebM, MOV or OGV, up to %s. One final video per event.',
										'fair-events-experimental'
									),
									limit
								)
							: __(
									'MP4, WebM, MOV or OGV. One final video per event.',
									'fair-events-experimental'
								) }
					</p>
					{ error && (
						<Notice status="error" isDismissible={ false }>
							{ error }
						</Notice>
					) }
					<div>
						<Button
							variant="primary"
							isBusy={ saving }
							disabled={ saving || ! ( file || uploadedId ) }
							accessibleWhenDisabled
							onClick={ save }
						>
							{ saving
								? __( 'Uploading…', 'fair-events-experimental' )
								: __(
										'Add video',
										'fair-events-experimental'
									) }
						</Button>
					</div>
				</div>
			</CardBody>
		</Card>
	);
}

function StillUpload( { eventDateId, limit, onSaved } ) {
	const [ title, setTitle ] = useState( '' );
	const [ png, setPng ] = useState( null );
	const [ svg, setSvg ] = useState( null );
	const [ uploaded, setUploaded ] = useState( {} );
	const [ inputKey, setInputKey ] = useState( 0 );
	const { saving, error, submit } = useSubmit();
	const form = { title, png: png || uploaded.png, svg: svg || uploaded.svg };

	const save = async () => {
		const ok = await submit(
			async () => {
				// Files already in the Media Library are kept for a retry.
				let done = uploaded;
				for ( const [ kind, file ] of [
					[ 'png', png ],
					[ 'svg', svg ],
				] ) {
					if ( file && ! done[ kind ] ) {
						const id = await uploadFile( eventDateId, kind, file );
						done = rememberUpload( done, kind, id );
						setUploaded( done );
					}
				}
				await apiFetch( {
					path: basePath( eventDateId ),
					method: 'POST',
					data: {
						kind: 'still',
						title,
						attachment_id: done.png || null,
						source_attachment_id: done.svg || null,
					},
				} );
			},
			__(
				'The still was not saved. Nothing was changed — try again.',
				'fair-events-experimental'
			)
		);
		if ( ok ) {
			setTitle( '' );
			setPng( null );
			setSvg( null );
			setUploaded( {} );
			setInputKey( ( key ) => key + 1 );
			await onSaved();
		}
	};

	const pick = ( kind, setter ) => ( event ) => {
		setter( event.target.files?.[ 0 ] || null );
		setUploaded( ( current ) => ( { ...current, [ kind ]: undefined } ) );
	};

	return (
		<Card>
			<CardBody>
				<div className="fair-events-production-form">
					<h4>{ __( 'Add a still', 'fair-events-experimental' ) }</h4>
					<TextControl
						__nextHasNoMarginBottom
						__next40pxDefaultSize
						label={ __( 'Name', 'fair-events-experimental' ) }
						help={ __(
							'For example “Poster” or “Cover frame”.',
							'fair-events-experimental'
						) }
						value={ title }
						maxLength={ 255 }
						disabled={ saving }
						onChange={ setTitle }
					/>
					<label htmlFor="fair-events-production-png-file">
						{ __( 'Rendered PNG', 'fair-events-experimental' ) }
					</label>
					<input
						key={ `png-${ inputKey }` }
						id="fair-events-production-png-file"
						type="file"
						accept="image/png,.png"
						disabled={ saving }
						onChange={ pick( 'png', setPng ) }
					/>
					<label htmlFor="fair-events-production-svg-file">
						{ __( 'SVG source', 'fair-events-experimental' ) }
					</label>
					<input
						key={ `svg-${ inputKey }` }
						id="fair-events-production-svg-file"
						type="file"
						accept="image/svg+xml,.svg"
						disabled={ saving }
						onChange={ pick( 'svg', setSvg ) }
					/>
					<p className="description">
						{ limit
							? sprintf(
									/* translators: %s: upload limit, such as 64 MB */
									__(
										'Add a PNG, an SVG, or both; they are shown together as one still. Files up to %s.',
										'fair-events-experimental'
									),
									limit
								)
							: __(
									'Add a PNG, an SVG, or both; they are shown together as one still.',
									'fair-events-experimental'
								) }
					</p>
					{ error && (
						<Notice status="error" isDismissible={ false }>
							{ error }
						</Notice>
					) }
					<div>
						<Button
							variant="primary"
							isBusy={ saving }
							disabled={ saving || ! canAddStill( form ) }
							accessibleWhenDisabled
							onClick={ save }
						>
							{ saving
								? __( 'Uploading…', 'fair-events-experimental' )
								: __(
										'Add still',
										'fair-events-experimental'
									) }
						</Button>
					</div>
				</div>
			</CardBody>
		</Card>
	);
}

function MarketingStill( { eventDateId, versions, onSaved } ) {
	const [ versionId, setVersionId ] = useState( '' );
	const { saving, error, submit } = useSubmit();

	if ( 0 === versions.length ) {
		return null;
	}

	const label = ( version ) =>
		`${ version.label } (${ sprintf(
			/* translators: %s: date the marketing version was added */
			__( 'added %s', 'fair-events-experimental' ),
			new Date( version.created_at ).toLocaleDateString()
		) })`;

	const save = async () => {
		const ok = await submit(
			async () => {
				await apiFetch( {
					path: basePath( eventDateId ),
					method: 'POST',
					data: {
						kind: 'still',
						marketing_asset_id: Number( versionId ),
					},
				} );
			},
			__(
				'The marketing version was not added. Nothing was changed — try again.',
				'fair-events-experimental'
			)
		);
		if ( ok ) {
			setVersionId( '' );
			await onSaved();
		}
	};

	return (
		<Card>
			<CardBody>
				<div className="fair-events-production-form">
					<h4>
						{ __(
							'Use a marketing version',
							'fair-events-experimental'
						) }
					</h4>
					<p className="description">
						{ __(
							"Production and marketing then share the same files, so the version's image and SVG source stay as they are. Feedback stays in the workflow where it was written.",
							'fair-events-experimental'
						) }
					</p>
					<div className="fair-events-production-link-row">
						<SelectControl
							__nextHasNoMarginBottom
							__next40pxDefaultSize
							label={ __(
								'Marketing version',
								'fair-events-experimental'
							) }
							value={ versionId }
							disabled={ saving }
							options={ [
								{
									value: '',
									label: __(
										'Choose a version…',
										'fair-events-experimental'
									),
								},
								...versions.map( ( version ) => ( {
									value: String( version.id ),
									label: label( version ),
								} ) ),
							] }
							onChange={ setVersionId }
						/>
						<Button
							variant="secondary"
							isBusy={ saving }
							disabled={ saving || ! versionId }
							accessibleWhenDisabled
							onClick={ save }
						>
							{ __( 'Use as still', 'fair-events-experimental' ) }
						</Button>
					</div>
					{ error && (
						<Notice status="error" isDismissible={ false }>
							{ error }
						</Notice>
					) }
				</div>
			</CardBody>
		</Card>
	);
}
