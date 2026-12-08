/**
 * Marketing occasion page - view
 *
 * Read-only: shows an occasion's assets to a signed-in team member, who can
 * copy each text and download each image. Renders only from the page model.
 *
 * @package FairEventsExperimental
 */

import { useEffect, useReducer, useState } from '@wordpress/element';
import { __ } from '@wordpress/i18n';
import {
	FAILED,
	LOADING,
	copyText,
	fetchImage,
	hasMeaningfulText,
	initialState,
	loadOccasion,
	reducer,
	saveBlob,
} from './model.js';

function AssetImage( { occasionId, asset } ) {
	const [ url, setUrl ] = useState( '' );
	const [ failed, setFailed ] = useState( false );

	useEffect( () => {
		let objectUrl = '';
		let active = true;
		fetchImage( occasionId, asset.id )
			.then( ( blob ) => {
				if ( active ) {
					objectUrl = window.URL.createObjectURL( blob );
					setUrl( objectUrl );
				}
			} )
			.catch( () => active && setFailed( true ) );
		return () => {
			active = false;
			if ( objectUrl ) {
				window.URL.revokeObjectURL( objectUrl );
			}
		};
	}, [ occasionId, asset.id ] );

	const download = async () => {
		try {
			saveBlob(
				await fetchImage( occasionId, asset.id, true ),
				asset.image.name
			);
		} catch {
			setFailed( true );
		}
	};

	return (
		<div className="fair-marketing-occasion__image">
			{ url && <img src={ url } alt={ asset.label } /> }
			{ failed && (
				<p className="fair-marketing-occasion__notice fair-marketing-occasion__notice--error">
					{ __(
						'The image could not be loaded.',
						'fair-events-experimental'
					) }
				</p>
			) }
			<button
				type="button"
				className="fair-marketing-occasion__button"
				onClick={ download }
			>
				{ __( 'Download image', 'fair-events-experimental' ) }
			</button>
		</div>
	);
}

function Asset( { occasionId, asset, copied, onCopy } ) {
	const isHtml = 'html' === asset.text_format;
	return (
		<li className="fair-marketing-occasion__asset">
			<h2 className="fair-marketing-occasion__asset-label">
				{ asset.label }
			</h2>
			{ hasMeaningfulText( asset.text ) &&
				( isHtml ? (
					<div
						className="fair-marketing-occasion__text"
						// Sanitized on the server when saved.
						// eslint-disable-next-line react/no-danger
						dangerouslySetInnerHTML={ { __html: asset.text } }
					/>
				) : (
					<p className="fair-marketing-occasion__text fair-marketing-occasion__text--plain">
						{ asset.text }
					</p>
				) ) }
			{ hasMeaningfulText( asset.text ) && (
				<p>
					<button
						type="button"
						className="fair-marketing-occasion__button"
						onClick={ () => onCopy( asset ) }
					>
						{ __( 'Copy text', 'fair-events-experimental' ) }
					</button>
					<span
						role="status"
						className="fair-marketing-occasion__status"
					>
						{ 'ok' === copied &&
							__( 'Copied.', 'fair-events-experimental' ) }
						{ 'error' === copied &&
							__(
								'Copying is not available in this browser.',
								'fair-events-experimental'
							) }
					</span>
				</p>
			) }
			{ asset.image && (
				<AssetImage occasionId={ occasionId } asset={ asset } />
			) }
		</li>
	);
}

export default function App( { occasionId } ) {
	const [ state, dispatch ] = useReducer( reducer, undefined, initialState );

	useEffect( () => {
		void loadOccasion(
			occasionId,
			dispatch,
			__(
				'The marketing assets could not be loaded. Check your connection and reload the page.',
				'fair-events-experimental'
			)
		);
	}, [ occasionId ] );

	const copy = async ( asset ) => {
		let result = 'ok';
		try {
			await copyText( asset );
		} catch {
			result = 'error';
		}
		dispatch( { type: 'copied', assetId: asset.id, result } );
	};

	if ( LOADING === state.phase ) {
		return (
			<p role="status">
				{ __( 'Loading…', 'fair-events-experimental' ) }
			</p>
		);
	}

	if ( FAILED === state.phase ) {
		return (
			<p
				role="alert"
				className="fair-marketing-occasion__notice fair-marketing-occasion__notice--error"
			>
				{ state.error }
			</p>
		);
	}

	const { occasion } = state;
	return (
		<>
			<p className="fair-marketing-occasion__occasion">
				{ occasion.name }
			</p>
			{ 0 === occasion.assets.length ? (
				<p className="fair-marketing-occasion__notice">
					{ __(
						'There are no assets in this occasion yet.',
						'fair-events-experimental'
					) }
				</p>
			) : (
				<ul className="fair-marketing-occasion__list">
					{ occasion.assets.map( ( asset ) => (
						<Asset
							key={ asset.id }
							occasionId={ occasion.id }
							asset={ asset }
							copied={ state.copied[ asset.id ] }
							onCopy={ copy }
						/>
					) ) }
				</ul>
			) }
		</>
	);
}
