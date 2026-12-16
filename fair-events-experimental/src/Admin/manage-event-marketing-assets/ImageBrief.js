/**
 * Image brief - Marketing tab card
 *
 * Private instructions for this date's campaign images, such as wording
 * every poster must include (#2524). Loads and saves on its own, next to
 * the marketing assets; the tab parks an unsaved brief with the host page.
 *
 * @package FairEventsExperimental
 */

import { useState, useEffect, useRef, useCallback } from '@wordpress/element';
import {
	Card,
	CardBody,
	Button,
	Spinner,
	Notice,
	TextareaControl,
} from '@wordpress/components';
import { __, sprintf } from '@wordpress/i18n';
import apiFetch from '@wordpress/api-fetch';

const UNSUPPORTED = 'fair_events_image_brief_unsupported';

export const imageBriefPath = ( eventDateId ) =>
	`/fair-events-experimental/v1/event-dates/${ eventDateId }/image-brief`;

/** Length in characters (code points), as the server counts it. */
const lengthOf = ( text ) => Array.from( text ).length;

/**
 * State and actions of an image brief: an event date's, or a marketing
 * occasion's (#2745).
 *
 * @param {string}            path          REST path of the brief.
 * @param {string|undefined}  initialDraft  Unsaved brief parked with the page.
 * @return {Object} Brief state: `status` (loading, ready, error,
 *                  unsupported), `value`, `dirty`, `draft` (the value to
 *                  park, or undefined) and the actions.
 */
export function useImageBrief( path, initialDraft ) {
	const [ status, setStatus ] = useState( 'loading' );
	const [ loadError, setLoadError ] = useState( null );
	const [ reloadKey, setReloadKey ] = useState( 0 );
	const [ saved, setSaved ] = useState( '' );
	const [ value, setValue ] = useState( initialDraft );
	const [ maxLength, setMaxLength ] = useState( null );
	const [ saving, setSaving ] = useState( false );
	const [ saveError, setSaveError ] = useState( null );
	const [ notice, setNotice ] = useState( null );
	const savingRef = useRef( false );

	useEffect( () => {
		let cancelled = false;
		setStatus( 'loading' );
		setLoadError( null );
		apiFetch( { path } )
			.then( ( response ) => {
				if ( cancelled ) {
					return;
				}
				const stored = response?.image_brief ?? '';
				setSaved( stored );
				setMaxLength( response?.max_length ?? null );
				// A parked draft wins over the stored brief.
				setValue( ( current ) =>
					undefined === current ? stored : current
				);
				setStatus( 'ready' );
			} )
			.catch( ( err ) => {
				if ( cancelled ) {
					return;
				}
				if ( UNSUPPORTED === err?.code ) {
					setStatus( 'unsupported' );
					return;
				}
				setLoadError(
					err?.message ||
						__(
							'The image brief could not be loaded.',
							'fair-events-experimental'
						)
				);
				setStatus( 'error' );
			} );
		return () => {
			cancelled = true;
		};
	}, [ path, reloadKey ] );

	// Until the stored brief is known, a parked draft stays unsaved.
	let dirty = false;
	if ( 'ready' === status ) {
		dirty = value !== saved;
	} else if ( 'unsupported' !== status ) {
		dirty = undefined !== value;
	}

	const change = useCallback( ( next ) => {
		setNotice( null );
		setValue( next );
	}, [] );

	const reload = useCallback( () => setReloadKey( ( key ) => key + 1 ), [] );

	const save = async () => {
		if ( savingRef.current || 'ready' !== status ) {
			return;
		}
		savingRef.current = true;
		setSaving( true );
		setSaveError( null );
		setNotice( null );
		const sent = value ?? '';
		try {
			const response = await apiFetch( {
				path,
				method: 'POST',
				data: { image_brief: sent },
			} );
			const stored = response?.image_brief ?? '';
			setSaved( stored );
			// Keep typing made while the save ran.
			setValue( ( current ) => ( current === sent ? stored : current ) );
			setNotice(
				'' === stored
					? __( 'Image brief cleared.', 'fair-events-experimental' )
					: __( 'Image brief saved.', 'fair-events-experimental' )
			);
		} catch ( err ) {
			setSaveError(
				err?.message ||
					__(
						'The image brief could not be saved. Your text is still here — try again.',
						'fair-events-experimental'
					)
			);
		} finally {
			savingRef.current = false;
			setSaving( false );
		}
	};

	return {
		status,
		loadError,
		value: value ?? '',
		maxLength,
		dirty,
		draft: dirty ? value : undefined,
		saving,
		saveError,
		notice,
		change,
		save,
		reload,
		dismissNotice: () => setNotice( null ),
	};
}

/**
 * The image brief card.
 *
 * @param {Object}  props
 * @param {Object}  props.brief      State from useImageBrief().
 * @param {boolean} props.isOccasion Whether the brief is an occasion's.
 * @return {JSX.Element} Card.
 */
export default function ImageBrief( { brief, isOccasion = false } ) {
	const tooLong =
		null !== brief.maxLength && lengthOf( brief.value ) > brief.maxLength;

	return (
		<Card className="fair-events-marketing-brief">
			<CardBody>
				<h2>{ __( 'Image brief', 'fair-events-experimental' ) }</h2>
				{ isOccasion ? (
					<>
						<p>
							{ __(
								'Instructions for this occasion’s images, such as wording every poster must include.',
								'fair-events-experimental'
							) }
						</p>
						<p>
							{ __(
								'Private: team members do not see it on the occasion page. Organizers and their signed-in tools can read it.',
								'fair-events-experimental'
							) }
						</p>
					</>
				) : (
					<>
						<p>
							{ __(
								'Instructions for this date’s campaign images, such as wording every poster must include. Other dates of a series have their own.',
								'fair-events-experimental'
							) }
						</p>
						<p>
							{ __(
								'Private: it is not shown on the public marketing assets page. Campaign tools that read this event’s facts receive it.',
								'fair-events-experimental'
							) }
						</p>
					</>
				) }

				{ 'loading' === brief.status && <Spinner /> }

				{ 'unsupported' === brief.status && (
					<Notice status="warning" isDismissible={ false }>
						{ __(
							'Update Fair Events to add an image brief. The marketing assets below work as before.',
							'fair-events-experimental'
						) }
					</Notice>
				) }

				{ 'error' === brief.status && (
					<Notice status="error" isDismissible={ false }>
						{ brief.loadError }{ ' ' }
						<Button variant="link" onClick={ brief.reload }>
							{ __( 'Try again', 'fair-events-experimental' ) }
						</Button>
					</Notice>
				) }

				{ 'ready' === brief.status && (
					<div className="fair-events-marketing-brief-form">
						<TextareaControl
							label={ __(
								'Image brief',
								'fair-events-experimental'
							) }
							hideLabelFromVision
							value={ brief.value }
							onChange={ brief.change }
							help={
								tooLong
									? sprintf(
											/* translators: %d: maximum number of characters */
											__(
												'The image brief can be up to %d characters long.',
												'fair-events-experimental'
											),
											brief.maxLength
										)
									: __(
											'Optional. Plain text: line breaks and punctuation are kept. Save an empty brief to clear it.',
											'fair-events-experimental'
										)
							}
							rows={ 5 }
							disabled={ brief.saving }
							__nextHasNoMarginBottom
						/>
						{ brief.saveError && (
							<Notice status="error" isDismissible={ false }>
								{ brief.saveError }
							</Notice>
						) }
						{ brief.notice && (
							<Notice
								status="success"
								isDismissible
								onRemove={ brief.dismissNotice }
							>
								{ brief.notice }
							</Notice>
						) }
						<div className="fair-events-marketing-buttons">
							<Button
								variant="secondary"
								onClick={ brief.save }
								isBusy={ brief.saving }
								disabled={ brief.saving || tooLong }
								accessibleWhenDisabled
							>
								{ brief.saving
									? __(
											'Saving…',
											'fair-events-experimental'
										)
									: __(
											'Save image brief',
											'fair-events-experimental'
										) }
							</Button>
						</div>
					</div>
				) }
			</CardBody>
		</Card>
	);
}
