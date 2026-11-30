/**
 * Event Messages Component
 *
 * Edits the organizer's own messages: the one added to the booking
 * confirmation email (issue #2126) and the thank-you email sent to
 * confirmed attendees after the event ends (#2548). A series has one of
 * each, edited on the series; its dates show them read-only with a link
 * there. Each message has its own card, save button and feedback; the tab
 * is marked unsaved while either holds edits.
 *
 * @package FairEvents
 */

import {
	forwardRef,
	RawHTML,
	useCallback,
	useEffect,
	useImperativeHandle,
	useRef,
	useState,
} from '@wordpress/element';
import {
	Button,
	Card,
	CardBody,
	CardHeader,
	Notice,
	Spinner,
	__experimentalVStack as VStack,
} from '@wordpress/components';
import { __, sprintf } from '@wordpress/i18n';
import apiFetch from '@wordpress/api-fetch';
import { isLinkOnlyEvent } from 'fair-events-shared/src/event-utils.js';
import useClassicEmailEditor from 'fair-events-shared/src/useClassicEmailEditor.js';
import './event-messages.css';

const TAB_NAME = 'messages';

// Editor resizing (#2500), in pixels.
const MIN_HEIGHT = 120;
const KEYBOARD_STEP = 40;
// Start of a resize when no editing area can be measured.
const FALLBACK_HEIGHT = 200;

/**
 * Tallest editor that leaves room for the toolbar and Save on screen.
 *
 * @return {number} Maximum height in pixels.
 */
const maxHeight = () =>
	Math.max( MIN_HEIGHT, Math.round( window.innerHeight * 0.8 ) );

/**
 * Keep a requested height within usable bounds for the viewport.
 *
 * @param {number} next Requested height.
 * @return {number} Height in pixels.
 */
const clampHeight = ( next ) =>
	Math.round( Math.min( maxHeight(), Math.max( MIN_HEIGHT, next ) ) );

/**
 * Classic WordPress editor (TinyMCE with a Code view, or a plain textarea
 * when the editor scripts are unavailable) reporting every edit through
 * `onChange`, so the draft lives in React state. A `value` the editor did
 * not produce itself (the saved, sanitized message) is written back into it.
 *
 * The ref exposes `read()`: the Code view can change the textarea without
 * an event, so saving reads the editor directly.
 *
 * Organizers can resize the editor for long messages (#2500) by dragging
 * the handle below it (mouse, touch or pen) or with the Up and Down arrow
 * keys while it has focus. The chosen height lives in this component's state
 * and reaches the Visual iframe, the Code textarea and the plain textarea
 * through a CSS variable whose stylesheet rules win over the inline heights
 * WordPress writes when switching modes, so it holds across switches and
 * saves and resets when the tab is reopened. Resizing leaves the draft and
 * the editor instance untouched.
 *
 * The lifecycle is shared with fair-audience's custom-mail ContentEditor
 * through `useClassicEmailEditor`; the mailing-specific link placeholders
 * stay there.
 *
 * @param {Object}   props          Component props.
 * @param {string}   props.id       Textarea ID.
 * @param {string}   props.value    Draft HTML.
 * @param {Function} props.onChange Called with the next HTML.
 * @param {boolean}  props.disabled Whether editing is locked.
 * @param {string}   props.helpId   ID of the help text describing the editor.
 * @return {JSX.Element} The editor.
 */
const MessageEditor = forwardRef( function MessageEditor(
	{ id, value, onChange, disabled, helpId },
	ref
) {
	const { textareaRef, read, emit } = useClassicEmailEditor( {
		id,
		value,
		onChange,
		disabled,
	} );

	// Chosen height in pixels; null keeps WordPress's default size.
	const [ height, setHeight ] = useState( null );
	const [ resizing, setResizing ] = useState( false );
	const wrapperRef = useRef( null );
	// Pointer and starting point of the drag in progress.
	const dragRef = useRef( null );

	useImperativeHandle( ref, () => ( { read } ), [ read ] );

	// Height of whichever editing area is showing, so a resize starts from
	// what the organizer sees.
	const visibleHeight = useCallback( () => {
		const wrapper = wrapperRef.current;
		const areas = wrapper
			? [
					wrapper.querySelector( '.mce-edit-area iframe' ),
					wrapper.querySelector( 'textarea' ),
				].filter( Boolean )
			: [];
		for ( const area of areas ) {
			const areaHeight = area.getBoundingClientRect().height;
			if ( areaHeight > 0 ) {
				return areaHeight;
			}
		}
		return height ?? FALLBACK_HEIGHT;
	}, [ height ] );

	const resizeTo = ( next ) => {
		setHeight( clampHeight( next ) );
	};

	const handleKeyDown = ( event ) => {
		const direction = { ArrowDown: 1, ArrowUp: -1 }[ event.key ];
		if ( ! direction ) {
			return;
		}
		event.preventDefault();
		resizeTo( visibleHeight() + direction * KEYBOARD_STEP );
	};

	const handlePointerDown = ( event ) => {
		if ( event.pointerType === 'mouse' && event.button !== 0 ) {
			return;
		}
		event.preventDefault();
		event.currentTarget.setPointerCapture?.( event.pointerId );
		dragRef.current = {
			pointerId: event.pointerId,
			startY: event.clientY,
			startHeight: visibleHeight(),
		};
		setResizing( true );
	};

	const handlePointerMove = ( event ) => {
		const drag = dragRef.current;
		if ( ! drag || drag.pointerId !== event.pointerId ) {
			return;
		}
		resizeTo( drag.startHeight + event.clientY - drag.startY );
	};

	const endDrag = ( event ) => {
		if ( dragRef.current?.pointerId !== event.pointerId ) {
			return;
		}
		dragRef.current = null;
		setResizing( false );
	};

	const classes = [ 'fair-events-booking-message__editor' ];
	if ( height !== null ) {
		classes.push( 'is-resized' );
	}
	if ( resizing ) {
		classes.push( 'is-resizing' );
	}

	return (
		<div
			ref={ wrapperRef }
			className={ classes.join( ' ' ) }
			style={
				height === null
					? undefined
					: { '--fair-events-message-height': `${ height }px` }
			}
		>
			<label
				htmlFor={ id }
				className="fair-events-booking-message__label"
			>
				{ __( 'Message', 'fair-events' ) }
			</label>
			<textarea
				id={ id }
				ref={ textareaRef }
				rows={ 10 }
				defaultValue={ value }
				onChange={ emit }
				disabled={ disabled }
				aria-describedby={ helpId }
				style={ { width: '100%' } }
			/>
			{ /* A focusable separator is the ARIA pattern for a resize
			     handle; it takes keyboard input by design. */ }
			{ /* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions */ }
			<div
				className="fair-events-booking-message__resize-handle"
				role="separator"
				aria-orientation="horizontal"
				aria-label={ __( 'Resize the message editor', 'fair-events' ) }
				aria-controls={ id }
				aria-valuemin={ MIN_HEIGHT }
				aria-valuemax={ maxHeight() }
				aria-valuenow={ height ?? undefined }
				title={ __(
					'Drag, or press the Up and Down arrow keys, to resize the editor.',
					'fair-events'
				) }
				tabIndex={ 0 }
				onKeyDown={ handleKeyDown }
				onPointerDown={ handlePointerDown }
				onPointerMove={ handlePointerMove }
				onPointerUp={ endDrag }
				onPointerCancel={ endDrag }
				onLostPointerCapture={ endDrag }
			>
				<span
					className="fair-events-booking-message__resize-grip"
					aria-hidden="true"
				/>
			</div>
		</div>
	);
} );

/**
 * Wording of one message card.
 *
 * @typedef {Object} MessageTexts
 * @property {string} heading      Card heading.
 * @property {string} help         What the message is for, above the editor.
 * @property {string} footnote     What saving does, below the editor.
 * @property {string} linkOnly     Why there is nothing to edit for a link-only event.
 * @property {string} saved        Success after saving a message.
 * @property {string} removed      Success after clearing it.
 * @property {string} series       Notice on a series date.
 * @property {string} seriesEmpty  The series has no message.
 * @property {string} seriesLink   Link to edit it on the series.
 * @property {string} save         Save button label.
 * @property {string} saveFailed   Fallback save error.
 * @property {string} loadFailed   Fallback load error.
 */

/**
 * One message with its own editor, save button and feedback.
 *
 * @param {Object}       props                Component props.
 * @param {number}       props.eventDateId    Event date ID.
 * @param {Object}       props.eventDate      Loaded event date.
 * @param {string}       props.endpoint       Route suffix after the event date ID.
 * @param {string}       props.idPrefix       Prefix of the editor ID.
 * @param {MessageTexts} props.texts          Wording.
 * @param {string}       props.manageEventUrl Manage Event page URL.
 * @param {Function}     props.getDraft       Reads the edits parked for this card.
 * @param {Function}     props.setDraft       Parks this card's edits.
 * @param {Function}     props.setDirty       Reports whether this card holds edits.
 * @param {Function}     props.renderStatus   Optional: extra content from the loaded data.
 * @return {JSX.Element} The card.
 */
function MessageCard( {
	eventDateId,
	eventDate,
	endpoint,
	idPrefix,
	texts,
	manageEventUrl,
	getDraft,
	setDraft,
	setDirty,
	renderStatus,
} ) {
	const [ loading, setLoading ] = useState( true );
	const [ loadError, setLoadError ] = useState( null );
	const [ value, setValue ] = useState( '' );
	// Message as last loaded or saved; null until loaded.
	const [ savedValue, setSavedValue ] = useState( null );
	const [ seriesEventDateId, setSeriesEventDateId ] = useState( null );
	// Everything else the route answered (e.g. delivery timing).
	const [ data, setData ] = useState( null );
	const [ saving, setSaving ] = useState( false );
	const [ error, setError ] = useState( null );
	const [ success, setSuccess ] = useState( null );
	const [ reloadKey, setReloadKey ] = useState( 0 );
	const savingRef = useRef( false );
	const editorRef = useRef( null );

	const linkOnly = isLinkOnlyEvent( eventDate );
	const path = `/fair-events/v1/event-dates/${ eventDateId }/${ endpoint }`;
	const editorId = `${ idPrefix }-${ eventDateId }`;
	const helpId = `${ editorId }-help`;
	const headingId = `${ editorId }-heading`;

	useEffect( () => {
		if ( linkOnly ) {
			setLoading( false );
			return undefined;
		}

		let cancelled = false;
		setLoading( true );
		setLoadError( null );

		apiFetch( { path } )
			.then( ( response ) => {
				if ( cancelled ) {
					return;
				}
				const message = response.message || '';
				setSeriesEventDateId( response.series_event_date_id || null );
				setData( response );

				// Unsaved edits parked when the organizer switched tabs win
				// over what was just loaded.
				const draft = getDraft();
				if ( draft && ! response.series_event_date_id ) {
					setValue( draft.value );
					setSavedValue( draft.savedValue );
				} else {
					setValue( message );
					setSavedValue( message );
				}
			} )
			.catch( ( err ) => {
				if ( ! cancelled ) {
					setLoadError( err?.message || texts.loadFailed );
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
		// texts is rebuilt on every render; its wording never changes.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [ path, linkOnly, getDraft, reloadKey ] );

	const dirty = savedValue !== null && value !== savedValue;

	useEffect( () => {
		setDirty( dirty );
	}, [ dirty, setDirty ] );

	// Park unsaved edits with the host page, which outlives this tab.
	useEffect( () => {
		if ( savedValue === null ) {
			return;
		}
		setDraft( dirty ? { value, savedValue } : undefined );
	}, [ dirty, value, savedValue, setDraft ] );

	const handleChange = useCallback( ( next ) => {
		setValue( next );
		setSuccess( null );
	}, [] );

	const handleSave = async () => {
		if ( savingRef.current ) {
			return;
		}
		savingRef.current = true;

		const message = editorRef.current ? editorRef.current.read() : value;

		setSaving( true );
		setError( null );
		setSuccess( null );

		try {
			const response = await apiFetch( {
				path,
				method: 'PUT',
				data: { message },
			} );
			const saved = response.message || '';
			setData( response );
			setValue( saved );
			setSavedValue( saved );
			setSuccess( saved ? texts.saved : texts.removed );
		} catch ( err ) {
			setError( err?.message || texts.saveFailed );
		} finally {
			savingRef.current = false;
			setSaving( false );
		}
	};

	const seriesUrl =
		seriesEventDateId && manageEventUrl
			? `${ manageEventUrl }&event_date_id=${ seriesEventDateId }&tab=${ TAB_NAME }`
			: '';

	const status =
		renderStatus && data
			? renderStatus( {
					data,
					saved: savedValue || '',
					isSeriesDate: !! seriesEventDateId,
				} )
			: null;

	const renderBody = () => {
		if ( linkOnly ) {
			return (
				<Notice status="info" isDismissible={ false }>
					{ texts.linkOnly }
				</Notice>
			);
		}

		if ( loading ) {
			return <Spinner />;
		}

		if ( loadError ) {
			return (
				<VStack spacing={ 3 }>
					<Notice status="error" isDismissible={ false }>
						{ loadError }
					</Notice>
					<div>
						<Button
							variant="secondary"
							onClick={ () => setReloadKey( ( key ) => key + 1 ) }
						>
							{ __( 'Try again', 'fair-events' ) }
						</Button>
					</div>
				</VStack>
			);
		}

		if ( seriesEventDateId ) {
			return (
				<VStack spacing={ 4 }>
					<Notice status="info" isDismissible={ false }>
						{ texts.series }
					</Notice>
					{ status }
					{ value ? (
						<div className="fair-events-booking-message__preview">
							<RawHTML>{ value }</RawHTML>
						</div>
					) : (
						<p>{ texts.seriesEmpty }</p>
					) }
					{ seriesUrl && (
						<div>
							<Button variant="secondary" href={ seriesUrl }>
								{ texts.seriesLink }
							</Button>
						</div>
					) }
				</VStack>
			);
		}

		return (
			<VStack spacing={ 4 }>
				{ status }
				<p id={ helpId } style={ { margin: 0 } }>
					{ texts.help }
				</p>
				<MessageEditor
					ref={ editorRef }
					id={ editorId }
					value={ value }
					onChange={ handleChange }
					disabled={ saving }
					helpId={ helpId }
				/>
				<p style={ { margin: 0, color: '#646970' } }>
					{ texts.footnote }
				</p>
				{ error && (
					<Notice status="error" isDismissible={ false }>
						{ error }
					</Notice>
				) }
				{ success && (
					<Notice
						status="success"
						onRemove={ () => setSuccess( null ) }
					>
						{ success }
					</Notice>
				) }
				<div>
					<Button
						variant="primary"
						onClick={ handleSave }
						isBusy={ saving }
						disabled={ saving }
						__next40pxDefaultSize
					>
						{ saving ? __( 'Saving…', 'fair-events' ) : texts.save }
					</Button>
				</div>
			</VStack>
		);
	};

	return (
		<section aria-labelledby={ headingId }>
			<Card style={ { marginTop: '16px' } }>
				<CardHeader>
					<h2 id={ headingId }>{ texts.heading }</h2>
				</CardHeader>
				<CardBody>{ renderBody() }</CardBody>
			</Card>
		</section>
	);
}

/**
 * When and whether the thank-you email goes out, from the route's
 * `delivery` (see ThankYouMessage in PHP, which the worker uses too).
 *
 * @param {Object}  props              Component props.
 * @param {Object}  props.data         Route response.
 * @param {string}  props.saved        Saved message.
 * @param {boolean} props.isSeriesDate Whether this is a date of a series.
 * @param {boolean} props.isSeries     Whether this is a series (edited here).
 * @return {JSX.Element|null} The status.
 */
function ThankYouStatus( { data, saved, isSeriesDate, isSeries } ) {
	const delivery = data?.delivery;
	if ( ! delivery ) {
		return null;
	}

	if ( delivery.status === 'no_end_time' ) {
		return (
			<Notice status="warning" isDismissible={ false }>
				{ isSeries
					? __(
							'This series has no end time, so its dates are not emailed automatically. Add an end time in Event details to send the thank-you email after each date ends.',
							'fair-events'
						)
					: __(
							'This event has no end time, so the thank-you email is not sent automatically. Add an end time in Event details to send it after the event ends.',
							'fair-events'
						) }
			</Notice>
		);
	}

	if ( delivery.status === 'undated' ) {
		return (
			<Notice status="warning" isDismissible={ false }>
				{ __(
					'This event has no date yet, so the thank-you email cannot be sent. Set its date in Event details.',
					'fair-events'
				) }
			</Notice>
		);
	}

	if ( ! saved ) {
		return null;
	}

	if ( isSeries ) {
		return (
			<p style={ { margin: 0 } }>
				{ __(
					'Each date of the series is emailed after it ends. Dates that ended before the message was saved are not emailed.',
					'fair-events'
				) }
			</p>
		);
	}

	if ( delivery.ended ) {
		return (
			<p style={ { margin: 0 } }>
				{ isSeriesDate
					? __(
							'This date has ended. Its attendees were emailed if the message was saved before it ended.',
							'fair-events'
						)
					: __(
							'This event has ended. Its attendees were emailed if the message was saved before it ended.',
							'fair-events'
						) }
			</p>
		);
	}

	return (
		<p style={ { margin: 0 } }>
			{ sprintf(
				/* translators: %s: when the event ends, e.g. a date and time */
				__(
					'Emailed to confirmed attendees after the event ends (%s).',
					'fair-events'
				),
				delivery.due_display
			) }
		</p>
	);
}

/**
 * Messages tab of the Manage Event page.
 *
 * @param {Object}   props                Component props.
 * @param {number}   props.eventDateId    Event date ID.
 * @param {Object}   props.eventDate      Loaded event date.
 * @param {string}   props.manageEventUrl Manage Event page URL.
 * @param {Function} props.setTabDirty    Marks this tab as holding unsaved edits.
 * @param {Function} props.getTabDraft    Reads edits parked while another tab was open.
 * @param {Function} props.setTabDraft    Parks edits with the host page.
 * @return {JSX.Element} The tab content.
 */
export default function EventMessages( {
	eventDateId,
	eventDate,
	manageEventUrl,
	setTabDirty,
	getTabDraft,
	setTabDraft,
} ) {
	// Which cards hold unsaved edits; the tab is dirty while any does.
	const [ dirtyCards, setDirtyCards ] = useState( {} );
	const anyDirty = Object.values( dirtyCards ).some( Boolean );

	useEffect( () => {
		setTabDirty?.( TAB_NAME, anyDirty );
	}, [ anyDirty, setTabDirty ] );

	// Both cards park their drafts in one entry for the tab, keyed by card.
	const getDraftFor = useCallback(
		( card ) => getTabDraft?.( TAB_NAME )?.[ card ],
		[ getTabDraft ]
	);
	const setDraftFor = useCallback(
		( card, draft ) => {
			if ( ! setTabDraft ) {
				return;
			}
			const next = { ...( getTabDraft?.( TAB_NAME ) || {} ) };
			if ( draft ) {
				next[ card ] = draft;
			} else {
				delete next[ card ];
			}
			setTabDraft(
				TAB_NAME,
				Object.keys( next ).length ? next : undefined
			);
		},
		[ getTabDraft, setTabDraft ]
	);
	const setDirtyFor = useCallback(
		( card, isDirty ) =>
			setDirtyCards( ( prev ) =>
				!! prev[ card ] === !! isDirty
					? prev
					: { ...prev, [ card ]: !! isDirty }
			),
		[]
	);

	const bookingDraft = useCallback(
		() => getDraftFor( 'booking' ),
		[ getDraftFor ]
	);
	const parkBooking = useCallback(
		( draft ) => setDraftFor( 'booking', draft ),
		[ setDraftFor ]
	);
	const bookingDirty = useCallback(
		( isDirty ) => setDirtyFor( 'booking', isDirty ),
		[ setDirtyFor ]
	);
	const thankYouDraft = useCallback(
		() => getDraftFor( 'thankYou' ),
		[ getDraftFor ]
	);
	const parkThankYou = useCallback(
		( draft ) => setDraftFor( 'thankYou', draft ),
		[ setDraftFor ]
	);
	const thankYouDirty = useCallback(
		( isDirty ) => setDirtyFor( 'thankYou', isDirty ),
		[ setDirtyFor ]
	);

	const isSeries = eventDate?.occurrence_type === 'master';
	const renderThankYouStatus = useCallback(
		( status ) => <ThankYouStatus { ...status } isSeries={ isSeries } />,
		[ isSeries ]
	);

	return (
		<>
			<MessageCard
				eventDateId={ eventDateId }
				eventDate={ eventDate }
				endpoint="booking-message"
				idPrefix="fair-events-booking-message"
				manageEventUrl={ manageEventUrl }
				getDraft={ bookingDraft }
				setDraft={ parkBooking }
				setDirty={ bookingDirty }
				texts={ {
					heading: __(
						'Booking confirmation message',
						'fair-events'
					),
					help: __(
						'This message is added to the confirmation email people get after a successful booking: right away for free bookings, and once payment is confirmed for paid ones. Leave it empty to send the standard confirmation only.',
						'fair-events'
					),
					footnote: __(
						'Saving does not email anyone who has already booked; the message applies to bookings confirmed from now on.',
						'fair-events'
					),
					linkOnly: __(
						'This event links to a page elsewhere, so bookings are not made here and there is no confirmation email to add a message to.',
						'fair-events'
					),
					saved: __(
						'Message saved. It will be added to confirmation emails for new bookings.',
						'fair-events'
					),
					removed: __(
						'Message removed. New bookings get the standard confirmation email.',
						'fair-events'
					),
					series: __(
						'This date is part of a series. All its dates share the series’ message, which is edited on the series.',
						'fair-events'
					),
					seriesEmpty: __(
						'The series has no message. Bookings get the standard confirmation email.',
						'fair-events'
					),
					seriesLink: __(
						'Edit the message on the series',
						'fair-events'
					),
					save: __( 'Save message', 'fair-events' ),
					saveFailed: __(
						'The message could not be saved. Try again.',
						'fair-events'
					),
					loadFailed: __(
						'The message could not be loaded.',
						'fair-events'
					),
				} }
			/>
			<MessageCard
				eventDateId={ eventDateId }
				eventDate={ eventDate }
				endpoint="thank-you-message"
				idPrefix="fair-events-thank-you-message"
				manageEventUrl={ manageEventUrl }
				getDraft={ thankYouDraft }
				setDraft={ parkThankYou }
				setDirty={ thankYouDirty }
				renderStatus={ renderThankYouStatus }
				texts={ {
					heading: __(
						'Post-event thank-you message',
						'fair-events'
					),
					help: __(
						'This email is sent automatically to people with a confirmed booking after the event ends. Leave it empty to send nothing.',
						'fair-events'
					),
					footnote: __(
						'Saving applies to dates that have not ended yet. Attendees of dates that already ended are not emailed.',
						'fair-events'
					),
					linkOnly: __(
						'This event links to a page elsewhere, so bookings are not made here and there is nobody to send a thank-you email to.',
						'fair-events'
					),
					saved: __(
						'Thank-you message saved. It will be emailed to confirmed attendees after the event ends.',
						'fair-events'
					),
					removed: __(
						'Thank-you message removed. Nothing is sent after the event.',
						'fair-events'
					),
					series: __(
						'This date is part of a series. All its dates share the series’ thank-you message, which is edited on the series.',
						'fair-events'
					),
					seriesEmpty: __(
						'The series has no thank-you message. Nothing is sent after this date.',
						'fair-events'
					),
					seriesLink: __(
						'Edit the thank-you message on the series',
						'fair-events'
					),
					save: __( 'Save thank-you message', 'fair-events' ),
					saveFailed: __(
						'The thank-you message could not be saved. Try again.',
						'fair-events'
					),
					loadFailed: __(
						'The thank-you message could not be loaded.',
						'fair-events'
					),
				} }
			/>
		</>
	);
}
