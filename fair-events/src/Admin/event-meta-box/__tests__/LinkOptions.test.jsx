/**
 * @jest-environment jsdom
 */
import '@testing-library/jest-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import apiFetch from '@wordpress/api-fetch';
import LinkOptions from '../LinkOptions.js';

jest.mock( '@wordpress/api-fetch' );

describe( 'LinkOptions fair_event recovery', () => {
	beforeEach( () => apiFetch.mockReset() );

	it( 'uses one ensure request and transitions to the returned event', async () => {
		let resolveEnsure;
		apiFetch.mockImplementation( ( { path } ) => {
			if ( path.includes( 'include_linked' ) ) {
				return Promise.resolve( [] );
			}
			return new Promise( ( resolve ) => {
				resolveEnsure = resolve;
			} );
		} );
		const onEventLinked = jest.fn();
		render(
			<LinkOptions
				postId={ 7 }
				postType="fair_event"
				onEventLinked={ onEventLinked }
			/>
		);

		const createButton = screen.getByRole( 'button', {
			name: 'Create New Event',
		} );
		fireEvent.click( createButton );
		expect( createButton ).toBeDisabled();
		fireEvent.click( createButton );

		resolveEnsure( { id: 42 } );
		await waitFor( () =>
			expect( onEventLinked ).toHaveBeenCalledWith( 42 )
		);
		expect(
			apiFetch.mock.calls.filter(
				( [ options ] ) =>
					options.path ===
					'/fair-events/v1/event-dates/ensure-for-post'
			)
		).toHaveLength( 1 );
	} );
} );

describe( 'LinkOptions failure recovery (#2823)', () => {
	const NOTICE = { selector: '.components-notice__content' };
	const events = [
		{
			id: 31,
			title: 'Concert',
			start_date: '2026-07-10',
			linked_posts: [],
		},
	];
	let responses;

	const callsTo = ( path, method = 'POST' ) =>
		apiFetch.mock.calls.filter(
			( [ options ] ) =>
				options.path === path && options.method === method
		);

	beforeEach( () => {
		apiFetch.mockReset();
		responses = {};
		apiFetch.mockImplementation( ( options ) => {
			if ( options.path.includes( 'include_linked' ) ) {
				return Promise.resolve( events );
			}
			const respond = responses[ options.path ];
			return respond ? respond( options ) : Promise.resolve( {} );
		} );
	} );

	const renderOptions = () => {
		const onEventLinked = jest.fn();
		render(
			<LinkOptions
				postId={ 7 }
				postType="post"
				onEventLinked={ onEventLinked }
			/>
		);
		return onEventLinked;
	};

	it( 'keeps the chosen event after a failed link and links it on retry', async () => {
		let failLink = true;
		responses[ '/fair-events/v1/event-dates/31/link-post' ] = () =>
			failLink
				? Promise.reject( new Error( 'Link refused.' ) )
				: Promise.resolve( {} );
		const onEventLinked = renderOptions();

		const select = await screen.findByLabelText( 'Link Existing Event' );
		await screen.findByRole( 'option', { name: /Concert/ } );
		fireEvent.change( select, { target: { value: '31' } } );
		fireEvent.click( screen.getByRole( 'button', { name: 'Link Event' } ) );

		const message = await screen.findByText( 'Link refused.', NOTICE );
		expect( message.closest( '.components-notice' ) ).toHaveClass(
			'is-error'
		);
		expect( screen.getByLabelText( 'Link Existing Event' ) ).toHaveValue(
			'31'
		);
		expect( onEventLinked ).not.toHaveBeenCalled();

		failLink = false;
		fireEvent.click( screen.getByRole( 'button', { name: 'Link Event' } ) );
		expect(
			screen.queryByText( 'Link refused.', NOTICE )
		).not.toBeInTheDocument();
		await waitFor( () =>
			expect( onEventLinked ).toHaveBeenCalledWith( 31 )
		);
		expect(
			callsTo( '/fair-events/v1/event-dates/31/link-post' )
		).toHaveLength( 2 );
	} );

	it( 'retries linking the created event without creating another one', async () => {
		let failLink = true;
		responses[ '/fair-events/v1/event-dates' ] = () =>
			Promise.resolve( { id: 55 } );
		responses[ '/fair-events/v1/event-dates/55/link-post' ] = () =>
			failLink
				? Promise.reject( new Error( 'Link refused.' ) )
				: Promise.resolve( {} );
		const onEventLinked = renderOptions();
		await screen.findByRole( 'option', { name: /Concert/ } );

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Create New Event' } )
		);

		expect(
			await screen.findByText(
				'The event was created, but it could not be linked to this post. Link it to finish, or link a different event below. Link refused.',
				NOTICE
			)
		).toBeInTheDocument();
		expect( onEventLinked ).not.toHaveBeenCalled();

		failLink = false;
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Link Created Event' } )
		);
		await waitFor( () =>
			expect( onEventLinked ).toHaveBeenCalledWith( 55 )
		);
		expect( callsTo( '/fair-events/v1/event-dates' ) ).toHaveLength( 1 );
		expect(
			callsTo( '/fair-events/v1/event-dates/55/link-post' )
		).toHaveLength( 2 );
	} );

	it( 'reports a failed creation and creates on retry', async () => {
		let failCreate = true;
		responses[ '/fair-events/v1/event-dates' ] = () =>
			failCreate ? Promise.reject( {} ) : Promise.resolve( { id: 56 } );
		const onEventLinked = renderOptions();

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Create New Event' } )
		);
		expect(
			await screen.findByText(
				'The event could not be created. Try again.',
				NOTICE
			)
		).toBeInTheDocument();

		failCreate = false;
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Create New Event' } )
		);
		await waitFor( () =>
			expect( onEventLinked ).toHaveBeenCalledWith( 56 )
		);
		expect( callsTo( '/fair-events/v1/event-dates' ) ).toHaveLength( 2 );
	} );
} );
