/**
 * Public marketing assets - page views
 *
 * The index lists every event with something ready to publish; an
 * occurrence page lists its Ready to publish items (a single image, ordered
 * frames, or a video with its stills, #2733) with filters, text copying and
 * file downloads. Plain text is
 * shown and copied exactly; HTML text, sanitized by the server, is shown
 * formatted and copied as rich HTML with a readable plain alternative. Plain
 * elements only: public pages don't load the admin component stack.
 *
 * @package FairEventsExperimental
 */

import { useReducer, useEffect, useRef } from '@wordpress/element';
import { __, _n, sprintf } from '@wordpress/i18n';
import apiFetch from '@wordpress/api-fetch';
import { formatDateOnly } from 'fair-events-shared/src/dateTime.js';
import {
	initialState,
	reducer,
	isFiltered,
	hasMore,
	listPath,
	urlWithFilters,
	memberName,
	imageSaving,
	hasAssetText,
} from './model.js';

/**
 * Write text to the clipboard exactly as given.
 *
 * @param {string} text Text.
 * @return {Promise<void>} Resolves once copied.
 */
function writeClipboard( text ) {
	if ( ! window.navigator.clipboard?.writeText ) {
		return Promise.reject( new Error( 'Clipboard unavailable' ) );
	}
	return window.navigator.clipboard.writeText( text );
}

/**
 * Write rendered HTML to the clipboard as one item with two
 * representations, as the browser's Copy command does for a selection:
 * the HTML fragment for destinations that accept formatting, and the text
 * a reader sees for plain-text destinations.
 *
 * @param {string} html  Sanitized HTML fragment.
 * @param {string} plain Rendered text.
 * @return {Promise<void>} Resolves once copied.
 */
function writeRichClipboard( html, plain ) {
	const clipboard = window.navigator.clipboard;
	if ( ! clipboard?.write || typeof window.ClipboardItem !== 'function' ) {
		return Promise.reject( new Error( 'Clipboard unavailable' ) );
	}
	try {
		return clipboard.write( [
			new window.ClipboardItem( {
				'text/html': new window.Blob( [ html ], { type: 'text/html' } ),
				'text/plain': new window.Blob( [ plain ], {
					type: 'text/plain',
				} ),
			} ),
		] );
	} catch ( err ) {
		return Promise.reject( err );
	}
}

/**
 * The text a reader sees in an element, with the line breaks its layout
 * puts between blocks. Falls back to its text content where layout is not
 * available.
 *
 * @param {HTMLElement} element Element.
 * @return {string} Text.
 */
function renderedText( element ) {
	const text = element.innerText;
	return 'string' === typeof text ? text : element.textContent || '';
}

/**
 * Select an element's text so it can be copied by hand.
 *
 * @param {HTMLElement|null} element Element.
 * @return {boolean} Whether the text is now selected.
 */
function selectText( element ) {
	try {
		const selection = element?.ownerDocument?.getSelection?.();
		if ( ! selection ) {
			return false;
		}
		const range = element.ownerDocument.createRange();
		range.selectNodeContents( element );
		selection.removeAllRanges();
		selection.addRange( range );
		return selection.rangeCount > 0;
	} catch {
		return false;
	}
}

const errorMessage = ( err, fallback ) => err?.message || fallback;

const occurrenceName = ( entry ) =>
	entry.title ||
	sprintf(
		/* translators: %d: event date ID */
		__( 'Event #%d', 'fair-events-experimental' ),
		entry.event_date_id
	);

export default function App( { view, eventDateId, filters = null } ) {
	const [ state, dispatch ] = useReducer(
		reducer,
		{ view, eventDateId, filters },
		initialState
	);
	// Only the latest request may change the list.
	const latest = useRef( 0 );

	useEffect( () => {
		const token = ++latest.current;
		// Shared filters are first checked against the unfiltered page.
		const type = state.validated ? 'load-success' : 'validate-success';
		dispatch( { type: 'load-start' } );
		apiFetch( { path: listPath( state, 1 ) } )
			.then( ( list ) => {
				if ( token === latest.current ) {
					dispatch( { type, list } );
				}
			} )
			.catch( ( err ) => {
				if ( token === latest.current ) {
					dispatch( {
						type: 'load-error',
						message: errorMessage(
							err,
							__(
								'The marketing assets could not be loaded. Check your connection and try again.',
								'fair-events-experimental'
							)
						),
					} );
				}
			} );
		// The request key changes whenever the filters or a retry ask for page 1.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [ state.requestKey ] );

	// Keep the address bar on the selected filters so it can be shared.
	// Until shared filters are checked, the URL keeps them as requested.
	const { member, label } = state.selected;
	useEffect( () => {
		if ( 'occurrence' !== view || ! state.validated ) {
			return;
		}
		const href = urlWithFilters( window.location.href, {
			member,
			label,
		} );
		if ( href !== window.location.href ) {
			window.history.replaceState( window.history.state, '', href );
		}
	}, [ view, state.validated, member, label ] );

	const loadMore = () => {
		if ( state.loadingMore ) {
			return;
		}
		const token = latest.current;
		dispatch( { type: 'more-start' } );
		apiFetch( { path: listPath( state, state.page + 1 ) } )
			.then( ( list ) => {
				if ( token === latest.current ) {
					dispatch( { type: 'more-success', list } );
				}
			} )
			.catch( ( err ) => {
				if ( token === latest.current ) {
					dispatch( {
						type: 'more-error',
						message: errorMessage(
							err,
							__(
								'More entries could not be loaded. Try again.',
								'fair-events-experimental'
							)
						),
					} );
				}
			} );
	};

	return (
		<div className="fair-marketing-assets__body">
			{ 'occurrence' === view && (
				<Filters state={ state } dispatch={ dispatch } />
			) }
			<Results state={ state } dispatch={ dispatch } />
			{ 'ready' === state.phase &&
				( 'index' === view ? (
					<IndexList items={ state.items } />
				) : (
					<AssetList state={ state } dispatch={ dispatch } />
				) ) }
			{ hasMore( state ) && (
				<div className="fair-marketing-assets__more">
					<button
						type="button"
						className="fair-marketing-assets__button wp-element-button"
						onClick={ loadMore }
						disabled={ state.loadingMore }
						aria-busy={ state.loadingMore }
					>
						{ state.loadingMore
							? __( 'Loading…', 'fair-events-experimental' )
							: __( 'Show more', 'fair-events-experimental' ) }
					</button>
					{ state.moreError && (
						<p
							className="fair-marketing-assets__notice fair-marketing-assets__notice--error"
							role="alert"
						>
							{ state.moreError }
						</p>
					) }
				</div>
			) }
		</div>
	);
}

function Results( { state, dispatch } ) {
	if ( 'loading' === state.phase ) {
		return (
			<p className="fair-marketing-assets__notice" role="status">
				{ 'index' === state.view
					? __( 'Loading events…', 'fair-events-experimental' )
					: __(
							'Loading marketing assets…',
							'fair-events-experimental'
						) }
			</p>
		);
	}

	if ( 'error' === state.phase ) {
		return (
			<div
				className="fair-marketing-assets__notice fair-marketing-assets__notice--error"
				role="alert"
			>
				<p>{ state.error }</p>
				<button
					type="button"
					className="fair-marketing-assets__button wp-element-button"
					onClick={ () => dispatch( { type: 'retry' } ) }
				>
					{ __( 'Try again', 'fair-events-experimental' ) }
				</button>
			</div>
		);
	}

	if ( 0 === state.total ) {
		if ( 'index' === state.view ) {
			return (
				<p className="fair-marketing-assets__notice" role="status">
					{ __(
						'There are no events yet.',
						'fair-events-experimental'
					) }
				</p>
			);
		}
		if ( isFiltered( state ) ) {
			return (
				<div className="fair-marketing-assets__notice" role="status">
					<p>
						{ __(
							'No assets match these filters.',
							'fair-events-experimental'
						) }
					</p>
					<button
						type="button"
						className="fair-marketing-assets__button wp-element-button"
						onClick={ () => dispatch( { type: 'clear-filters' } ) }
					>
						{ __( 'Clear filters', 'fair-events-experimental' ) }
					</button>
				</div>
			);
		}
		return (
			<p className="fair-marketing-assets__notice" role="status">
				{ __(
					'There are no marketing assets for this event yet. Check again later.',
					'fair-events-experimental'
				) }
			</p>
		);
	}

	let summary;
	if ( 'index' === state.view ) {
		summary = sprintf(
			/* translators: %d: number of events */
			_n(
				'%d event',
				'%d events',
				state.total,
				'fair-events-experimental'
			),
			state.total
		);
	} else if ( isFiltered( state ) ) {
		summary = sprintf(
			/* translators: %d: number of assets */
			_n(
				'%d asset matches the filters.',
				'%d assets match the filters.',
				state.total,
				'fair-events-experimental'
			),
			state.total
		);
	} else {
		summary = sprintf(
			/* translators: %d: number of assets */
			_n(
				'%d asset',
				'%d assets',
				state.total,
				'fair-events-experimental'
			),
			state.total
		);
	}

	return (
		<p className="fair-marketing-assets__summary" role="status">
			{ summary }
		</p>
	);
}

function Filters( { state, dispatch } ) {
	const { members, labels } = state.offered;
	if ( ! state.validated && 'loading' === state.phase ) {
		// Shared filters are being checked.
		return null;
	}
	if ( ! members.length && labels.length < 2 && ! isFiltered( state ) ) {
		return null;
	}

	const select = ( name ) => ( event ) =>
		dispatch( { type: 'select', name, value: event.target.value } );
	const memberId = `fair-marketing-assets-member-${ state.eventDateId }`;
	const labelId = `fair-marketing-assets-label-${ state.eventDateId }`;

	return (
		<form
			className="fair-marketing-assets__filters"
			aria-label={ __( 'Filter assets', 'fair-events-experimental' ) }
			onSubmit={ ( event ) => event.preventDefault() }
		>
			{ members.length > 0 && (
				<div className="fair-marketing-assets__filter">
					<label htmlFor={ memberId }>
						{ __( 'Team member', 'fair-events-experimental' ) }
					</label>
					<select
						id={ memberId }
						value={ state.selected.member }
						onChange={ select( 'member' ) }
					>
						<option value="">
							{ __( 'Everyone', 'fair-events-experimental' ) }
						</option>
						{ members.map( ( member ) => (
							<option key={ member.key } value={ member.key }>
								{ memberName( member ) }
							</option>
						) ) }
					</select>
				</div>
			) }
			{ labels.length > 0 && (
				<div className="fair-marketing-assets__filter">
					<label htmlFor={ labelId }>
						{ __( 'Use case', 'fair-events-experimental' ) }
					</label>
					<select
						id={ labelId }
						value={ state.selected.label }
						onChange={ select( 'label' ) }
					>
						<option value="">
							{ __(
								'All use cases',
								'fair-events-experimental'
							) }
						</option>
						{ labels.map( ( label ) => (
							<option key={ label } value={ label }>
								{ label }
							</option>
						) ) }
					</select>
				</div>
			) }
			{ isFiltered( state ) && (
				<button
					type="button"
					className="fair-marketing-assets__button fair-marketing-assets__button--secondary"
					onClick={ () => dispatch( { type: 'clear-filters' } ) }
				>
					{ __( 'Clear filters', 'fair-events-experimental' ) }
				</button>
			) }
		</form>
	);
}

function IndexList( { items } ) {
	return (
		<ul className="fair-marketing-assets__events">
			{ items.map( ( entry ) => (
				<li key={ entry.event_date_id }>
					<a href={ entry.url }>{ occurrenceName( entry ) }</a>
				</li>
			) ) }
		</ul>
	);
}

function AssetList( { state, dispatch } ) {
	return (
		<ul className="fair-marketing-assets__list">
			{ state.items.map( ( asset ) => (
				<li key={ asset.id }>
					<AssetCard
						asset={ asset }
						copied={ state.copied[ asset.id ] || '' }
						onCopied={ ( result ) =>
							dispatch( {
								type: 'copy-result',
								id: asset.id,
								result,
							} )
						}
					/>
				</li>
			) ) }
		</ul>
	);
}

/**
 * One Ready to publish item: its text to copy and its files to save. Also
 * shown on a marketing occasion's private team page (#2745).
 *
 * @param {Object}   props          Props.
 * @param {Object}   props.asset    Public item.
 * @param {string}   props.copied   Copy outcome: '', 'copied', 'failed' or 'failed-unselected'.
 * @param {Function} props.onCopied Receives the copy outcome.
 * @return {JSX.Element} Card.
 */
export function AssetCard( { asset, copied, onCopied } ) {
	const textRef = useRef( null );
	const isHtml = 'html' === asset.text_format;
	const hasText = hasAssetText( asset );
	const headingId = `fair-marketing-asset-${ asset.id }`;
	const saving = asset.image
		? imageSaving( asset.image.url, window.location.origin )
		: null;

	const copy = () => {
		const written = isHtml
			? writeRichClipboard(
					asset.text,
					textRef.current ? renderedText( textRef.current ) : ''
				)
			: writeClipboard( asset.text );
		return written
			.then( () => onCopied( 'copied' ) )
			.catch( () =>
				onCopied(
					selectText( textRef.current )
						? 'failed'
						: 'failed-unselected'
				)
			);
	};

	return (
		<article
			className="fair-marketing-assets__card"
			aria-labelledby={ headingId }
		>
			<h2 id={ headingId } className="fair-marketing-assets__label">
				{ asset.label }
			</h2>

			{ asset.members.length > 0 && (
				<p className="fair-marketing-assets__members">
					{ sprintf(
						/* translators: %s: comma-separated team member names */
						__( 'With %s', 'fair-events-experimental' ),
						asset.members.map( memberName ).join( ', ' )
					) }
				</p>
			) }

			{ ( asset.use_from || asset.use_to ) && (
				<ul className="fair-marketing-assets__dates">
					{ [
						[
							__( 'From', 'fair-events-experimental' ),
							asset.use_from,
						],
						[
							__( 'To', 'fair-events-experimental' ),
							asset.use_to,
						],
					].map(
						( [ label, day ] ) =>
							day && (
								<li key={ label }>
									{ label }:{ ' ' }
									<time dateTime={ day }>
										{ formatDateOnly( day ) }
									</time>
								</li>
							)
					) }
				</ul>
			) }

			{ /* Actions and copy feedback precede the preview and text. */ }
			{ ( hasText || saving ) && (
				<div className="fair-marketing-assets__toolbar">
					<div className="fair-marketing-assets__actions">
						{ hasText && (
							<button
								type="button"
								className="fair-marketing-assets__button wp-element-button"
								onClick={ copy }
							>
								{ __(
									'Copy text',
									'fair-events-experimental'
								) }
							</button>
						) }
						{ saving &&
							( saving.download ? (
								<a
									className="fair-marketing-assets__button wp-element-button"
									href={ asset.image.url }
									download={ saving.filename || true }
								>
									{ __(
										'Download image',
										'fair-events-experimental'
									) }
								</a>
							) : (
								<a
									className="fair-marketing-assets__button wp-element-button"
									href={ asset.image.url }
									target="_blank"
									rel="noopener noreferrer"
								>
									{ __(
										'Open image',
										'fair-events-experimental'
									) }
								</a>
							) ) }
					</div>
					{ hasText && (
						<p
							className={ `fair-marketing-assets__status${
								copied.startsWith( 'failed' ) ? ' is-error' : ''
							}` }
							role="status"
							aria-live="polite"
						>
							{ 'copied' === copied &&
								__(
									'Text copied.',
									'fair-events-experimental'
								) }
							{ 'failed' === copied &&
								__(
									'Couldn’t copy automatically. The text is selected: copy it with your device’s copy command.',
									'fair-events-experimental'
								) }
							{ 'failed-unselected' === copied &&
								__(
									'Couldn’t copy automatically. Select the text below, from its first word to its last, then copy it with your device’s copy command.',
									'fair-events-experimental'
								) }
						</p>
					) }
				</div>
			) }

			{ asset.image && (
				<figure className="fair-marketing-assets__figure">
					<img
						src={ asset.image.url }
						alt={
							asset.image.alt ||
							sprintf(
								/* translators: %s: asset use case */
								__(
									'Image for %s',
									'fair-events-experimental'
								),
								asset.label
							)
						}
						loading="lazy"
					/>
				</figure>
			) }
			{ asset.image_unavailable && (
				<p className="fair-marketing-assets__notice">
					{ __(
						'The image of this asset is no longer available.',
						'fair-events-experimental'
					) }
				</p>
			) }
			{ 'image' !== ( asset.kind || 'image' ) && (
				<OrderedMedia asset={ asset } />
			) }

			{ hasText && ! isHtml && (
				<div
					ref={ textRef }
					className="fair-marketing-assets__text"
					aria-label={ __( 'Text', 'fair-events-experimental' ) }
				>
					{ asset.text }
				</div>
			) }
			{ hasText && isHtml && (
				<div
					ref={ textRef }
					className="fair-marketing-assets__text fair-marketing-assets__text--html"
					aria-label={ __( 'Text', 'fair-events-experimental' ) }
					// The server sanitizes HTML text on save and again in
					// this public response (MarketingAssetHtml): only
					// formatting tags and safe links reach this point.
					dangerouslySetInnerHTML={ { __html: asset.text } }
				/>
			) }
		</article>
	);
}

/**
 * A file's save link: a download on the site's own domain, else a link
 * that opens it in a new tab.
 *
 * @param {Object} props       Props.
 * @param {string} props.url   File URL.
 * @param {string} props.label Accessible name, e.g. "Download frame 2".
 * @param {string} props.open  Name of the open link, e.g. "Open frame 2".
 * @return {JSX.Element} Link.
 */
function SaveLink( { url, label, open } ) {
	const saving = imageSaving( url, window.location.origin );
	return saving.download ? (
		<a href={ url } download={ saving.filename || true }>
			{ label }
		</a>
	) : (
		<a href={ url } target="_blank" rel="noopener noreferrer">
			{ open }
		</a>
	);
}

/**
 * The ordered frames of a frames item, or the video and ordered stills of
 * a video item (#2733), each with its own save link.
 *
 * @param {Object} props       Props.
 * @param {Object} props.asset Public item.
 * @return {JSX.Element} Media.
 */
function OrderedMedia( { asset } ) {
	const media = asset.media || [];
	const videos = media.filter( ( file ) => 'video' === file.role );
	const ordered = media.filter( ( file ) =>
		[ 'frame', 'still' ].includes( file.role )
	);
	const caption = ( file, index ) =>
		'still' === file.role
			? sprintf(
					/* translators: %d: still number, from 1 */
					__( 'Still %d', 'fair-events-experimental' ),
					index + 1
				)
			: sprintf(
					/* translators: %d: frame number, from 1 */
					__( 'Frame %d', 'fair-events-experimental' ),
					index + 1
				);

	return (
		<div className="fair-marketing-assets__media">
			{ videos.map( ( file, index ) =>
				file.available ? (
					<figure
						key={ `video-${ index }` }
						className="fair-marketing-assets__figure"
					>
						{ /* eslint-disable-next-line jsx-a11y/media-has-caption -- Organizer uploads carry no caption track. */ }
						<video src={ file.url } controls preload="metadata" />
						<figcaption>
							<SaveLink
								url={ file.url }
								label={ __(
									'Download video',
									'fair-events-experimental'
								) }
								open={ __(
									'Open video',
									'fair-events-experimental'
								) }
							/>
						</figcaption>
					</figure>
				) : (
					<p
						key={ `video-${ index }` }
						className="fair-marketing-assets__notice"
					>
						{ __(
							'The video of this asset is no longer available.',
							'fair-events-experimental'
						) }
					</p>
				)
			) }
			{ ordered.length > 0 && (
				<ol className="fair-marketing-assets__frames">
					{ ordered.map( ( file, index ) => {
						const name = caption( file, index );
						return (
							<li key={ index }>
								{ file.available ? (
									<figure className="fair-marketing-assets__figure">
										<img
											src={ file.url }
											alt={
												file.alt ||
												sprintf(
													/* translators: 1: e.g. "Frame 2", 2: asset use case */
													__(
														'%1$s of %2$s',
														'fair-events-experimental'
													),
													name,
													asset.label
												)
											}
											loading="lazy"
										/>
										<figcaption>
											<span>{ name }</span>
											<SaveLink
												url={ file.url }
												label={ sprintf(
													/* translators: %s: e.g. "Frame 2" */
													__(
														'Download %s',
														'fair-events-experimental'
													),
													name
												) }
												open={ sprintf(
													/* translators: %s: e.g. "Frame 2" */
													__(
														'Open %s',
														'fair-events-experimental'
													),
													name
												) }
											/>
										</figcaption>
									</figure>
								) : (
									<p className="fair-marketing-assets__notice">
										{ sprintf(
											/* translators: %s: e.g. "Frame 2" */
											__(
												'%s is no longer available.',
												'fair-events-experimental'
											),
											name
										) }
									</p>
								) }
							</li>
						);
					} ) }
				</ol>
			) }
		</div>
	);
}
