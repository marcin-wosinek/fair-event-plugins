/**
 * WordPress dependencies
 */
import { useState, useEffect, useRef } from '@wordpress/element';
import {
	Button,
	SelectControl,
	Notice,
	__experimentalVStack as VStack,
} from '@wordpress/components';
import { __ } from '@wordpress/i18n';
import apiFetch from '@wordpress/api-fetch';
import { decodeEntityText, formatDateOnly } from 'fair-events-shared';

/**
 * LinkOptions component
 *
 * Shows "Create New Event" and "Link Existing Event" options for posts that
 * aren't yet linked to an event. A failed request keeps these options and
 * the selection on screen with an inline error, and a retry after a create
 * whose link failed links the already created event instead of creating
 * another one.
 */
export default function LinkOptions( { postId, postType, onEventLinked } ) {
	const [ allEvents, setAllEvents ] = useState( [] );
	const [ selectedEventDateId, setSelectedEventDateId ] = useState( '' );
	const [ creating, setCreating ] = useState( false );
	const [ linking, setLinking ] = useState( false );
	const [ error, setError ] = useState( null );
	// The event a create request made whose link to this post then failed.
	const [ createdEventId, setCreatedEventId ] = useState( null );
	const inFlight = useRef( false );

	useEffect( () => {
		apiFetch( { path: '/fair-events/v1/event-dates?include_linked=true' } )
			.then( setAllEvents )
			.catch( () => {} );
	}, [] );

	const linkToPost = ( eventDateId ) =>
		apiFetch( {
			path: `/fair-events/v1/event-dates/${ eventDateId }/link-post`,
			method: 'POST',
			data: { post_id: Number.parseInt( postId, 10 ) },
		} );

	const handleCreateNew = async () => {
		if ( inFlight.current ) {
			return;
		}
		inFlight.current = true;
		setCreating( true );
		setError( null );
		let newEventId = createdEventId;
		try {
			if ( postType === 'fair_event' ) {
				const eventDate = await apiFetch( {
					path: '/fair-events/v1/event-dates/ensure-for-post',
					method: 'POST',
					data: { post_id: Number.parseInt( postId, 10 ) },
				} );
				onEventLinked( eventDate.id );
				return;
			}

			if ( ! newEventId ) {
				const postTitle =
					document.getElementById( 'title' )?.value ||
					__( 'Untitled Event', 'fair-events' );

				const now = new Date();
				const defaultStart = now
					.toISOString()
					.replace( 'T', ' ' )
					.slice( 0, 19 );

				const newEvent = await apiFetch( {
					path: '/fair-events/v1/event-dates',
					method: 'POST',
					data: {
						title: postTitle,
						start_date: defaultStart.slice( 0, 10 ),
						start_time: defaultStart.slice( 11 ),
						link_type: 'none',
					},
				} );
				newEventId = newEvent.id;
			}

			// Link the new event to this post.
			await linkToPost( newEventId );

			onEventLinked( newEventId );
		} catch ( err ) {
			if ( newEventId ) {
				setCreatedEventId( newEventId );
				setError( { partial: true, message: err.message || '' } );
			} else {
				setError( {
					partial: false,
					message:
						err.message ||
						__(
							'The event could not be created. Try again.',
							'fair-events'
						),
				} );
			}
		} finally {
			inFlight.current = false;
			setCreating( false );
		}
	};

	const handleLinkExisting = async () => {
		if ( ! selectedEventDateId || inFlight.current ) return;
		inFlight.current = true;
		setLinking( true );
		setError( null );
		try {
			await linkToPost( selectedEventDateId );

			onEventLinked( Number.parseInt( selectedEventDateId, 10 ) );
		} catch ( err ) {
			setError( {
				partial: false,
				message:
					err.message ||
					__(
						'The event could not be linked to this post. Try again.',
						'fair-events'
					),
			} );
		} finally {
			inFlight.current = false;
			setLinking( false );
		}
	};

	const eventOptions = [
		{ label: __( 'Select an event...', 'fair-events' ), value: '' },
		...allEvents.map( ( event ) => {
			const date = formatDateOnly( event.start_date, 'numeric' );
			const linkedCount = event.linked_posts?.length || 0;
			const eventName = decodeEntityText( event.title ).trim();
			let label = eventName ? `${ eventName } - ${ date }` : date;
			if ( linkedCount > 0 ) {
				const postTitles = event.linked_posts
					.map( ( p ) => decodeEntityText( p.title ) )
					.join( ', ' );
				label += ` [${ postTitles }]`;
			}
			return { label, value: String( event.id ) };
		} ),
	];
	const busy = creating || linking;

	return (
		<VStack spacing={ 3 }>
			{ error && (
				<Notice status="error" isDismissible={ false }>
					{ error.partial && (
						<>
							{ __(
								'The event was created, but it could not be linked to this post. Link it to finish, or link a different event below.',
								'fair-events'
							) }
							{ error.message && ' ' }
						</>
					) }
					{ error.message }
				</Notice>
			) }
			<Button
				variant="primary"
				onClick={ handleCreateNew }
				isBusy={ creating }
				disabled={ busy }
				style={ {
					width: '100%',
					justifyContent: 'center',
				} }
			>
				{ createdEventId
					? __( 'Link Created Event', 'fair-events' )
					: __( 'Create New Event', 'fair-events' ) }
			</Button>

			<p
				style={ {
					textAlign: 'center',
					color: '#666',
					margin: 0,
				} }
			>
				&mdash; { __( 'or', 'fair-events' ) } &mdash;
			</p>

			<SelectControl
				label={ __( 'Link Existing Event', 'fair-events' ) }
				value={ selectedEventDateId }
				options={ eventOptions }
				onChange={ setSelectedEventDateId }
				disabled={ busy }
			/>

			{ selectedEventDateId && (
				<Button
					variant="secondary"
					onClick={ handleLinkExisting }
					isBusy={ linking }
					disabled={ busy }
					style={ {
						width: '100%',
						justifyContent: 'center',
					} }
				>
					{ __( 'Link Event', 'fair-events' ) }
				</Button>
			) }
		</VStack>
	);
}
