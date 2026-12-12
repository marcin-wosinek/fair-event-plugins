/**
 * @jest-environment jsdom
 *
 * Tests for the per programme item photos in the Schedule tab (#2736):
 * each saved item shows its own collection with the shared controls and
 * its own focal circles, a save or failure stays with its item and keeps
 * pending edits in the others, the tab's unsaved marker covers photo
 * edits, a new item becomes eligible once the schedule is saved, removal
 * names the affected photos, and photo drafts survive a tab switch.
 */
import '@testing-library/jest-dom';
import {
	render,
	screen,
	waitFor,
	fireEvent,
	act,
	within,
} from '@testing-library/react';
import apiFetch from '@wordpress/api-fetch';
import EventSchedule from '../../manage-event-schedule/EventSchedule.js';
import '../index.js';

jest.mock( '@wordpress/api-fetch' );
jest.mock( '../images.css', () => ( {} ), { virtual: true } );

const eventDate = {
	id: 7,
	occurrence_type: 'single',
	link_type: 'post',
	start_date: '2027-05-15',
	start_time: '09:00:00',
	end_date: '2027-05-16',
	end_time: '18:00:00',
};

const scheduleItem = ( id, title, start ) => ( {
	id,
	ticket_option_id: null,
	bookable: true,
	title,
	start_datetime: `2027-05-15 ${ start }:00`,
	end_datetime: `2027-05-15 ${ start.replace( /^1/, '2' ) }:00`,
	description: '',
	location: '',
} );

const schedule = ( items ) => ( {
	schedule_enabled: true,
	read_only: false,
	items,
	warnings: [],
	options: [],
} );

const image = ( id, attachmentId, focalRegion = null ) => ( {
	id,
	position: 0,
	attachmentId,
	available: true,
	unavailableReason: null,
	sourceUrl: `https://example.test/${ attachmentId }.jpg`,
	width: 400,
	height: 400,
	sourceRevision: `rev-${ attachmentId }`,
	altText: null,
	credit: null,
	title: `Photo ${ attachmentId }`,
	focalRegion,
	focalRegionNeedsReview: false,
} );

const left = ( x ) => ( { centerX: x, centerY: 0.5, radius: 0.2 } );

const imagesPayload = ( items ) => ( {
	eventDateId: 7,
	ownerEventDateId: 7,
	readOnly: false,
	ownerEditUrl: null,
	scheduleAvailable: true,
	event: { revision: 'r-event', images: [] },
	scheduleItems: items,
	maxImagesPerList: 50,
	supportedMimeTypes: [ 'image/jpeg', 'image/png' ],
} );

const list = ( scheduleItemId, title, revision, images ) => ( {
	scheduleItemId,
	title,
	ticketOptionId: null,
	startDatetime: '2027-05-15 10:00:00',
	endDatetime: '2027-05-15 11:00:00',
	revision,
	images,
} );

// Two saved items sharing attachment 500, each with its own circle.
const twoItems = () =>
	imagesPayload( [
		list( 11, 'Acro', 'r-11', [
			image( 1, 500, left( 0.3 ) ),
			image( 2, 501 ),
		] ),
		list( 12, 'Juggling', 'r-12', [ image( 3, 500, left( 0.7 ) ) ] ),
	] );

const card = ( name ) =>
	screen.getByRole( 'heading', { name } ).closest( '.components-card' );

const renderSchedule = ( props = {} ) => {
	const draftStore = {};
	const handlers = {
		setTabDirty: jest.fn(),
		getTabDraft: jest.fn( ( name ) => draftStore[ name ] ),
		setTabDraft: jest.fn( ( name, draft ) => {
			draftStore[ name ] = draft;
		} ),
	};
	const utils = render(
		<EventSchedule
			eventDateId={ 7 }
			eventDate={ eventDate }
			{ ...handlers }
			{ ...props }
		/>
	);
	return { ...utils, ...handlers, draftStore };
};

let routes;

beforeEach( () => {
	jest.spyOn( console, 'warn' ).mockImplementation( () => {} );
	routes = {
		schedule: () =>
			schedule( [
				scheduleItem( 11, 'Acro', '10:00' ),
				scheduleItem( 12, 'Juggling', '11:00' ),
			] ),
		images: () => twoItems(),
		save: null,
	};
	apiFetch.mockImplementation( ( { path, method } ) => {
		if ( path.endsWith( '/schedule' ) ) {
			return Promise.resolve( routes.schedule( method ) );
		}
		if ( method === 'PUT' ) {
			return routes.save();
		}
		return Promise.resolve( routes.images() );
	} );
} );

afterEach( () => {
	jest.restoreAllMocks();
	jest.clearAllMocks();
} );

describe( 'Schedule photos', () => {
	it( 'shows each item its own photos and focal outline for a shared image', async () => {
		renderSchedule();
		await screen.findByRole( 'heading', { name: '2. Photo 501' } );

		const acro = within( card( 'Acro' ) );
		const juggling = within( card( 'Juggling' ) );
		expect(
			acro.getByRole( 'heading', { name: '1. Photo 500' } )
		).toBeInTheDocument();
		expect( acro.getByTestId( 'focal-outline' ) ).toHaveStyle( {
			left: '30%',
		} );
		expect( juggling.getByTestId( 'focal-outline' ) ).toHaveStyle( {
			left: '70%',
		} );
		expect(
			juggling.queryByRole( 'heading', { name: /Photo 501/ } )
		).not.toBeInTheDocument();
		// Images load once for the whole tab.
		expect(
			apiFetch.mock.calls.filter( ( [ options ] ) =>
				options.path.endsWith( '/images' )
			)
		).toHaveLength( 1 );
	} );

	it( 'applies a circle to one item only, saves it alone and keeps the other item’s pending order', async () => {
		const { setTabDirty } = renderSchedule();
		await screen.findByRole( 'heading', { name: '2. Photo 501' } );
		const acro = within( card( 'Acro' ) );
		const juggling = within( card( 'Juggling' ) );

		// A pending reorder in Acro.
		fireEvent.click(
			acro.getByRole( 'button', { name: 'Move Photo 501 up' } )
		);
		expect( setTabDirty ).toHaveBeenLastCalledWith( 'schedule', true );
		expect(
			screen.getByText( /The schedule has no unsaved changes/ )
		).toBeInTheDocument();

		// A new circle on the shared image, in Juggling only.
		fireEvent.click(
			juggling.getByRole( 'button', {
				name: 'Edit focal region of Photo 500',
			} )
		);
		const dialog = screen.getByRole( 'dialog' );
		fireEvent.change(
			within( dialog ).getByRole( 'spinbutton', {
				name: 'Circle centre, from the left (%)',
			} ),
			{ target: { value: '60' } }
		);
		fireEvent.click(
			within( dialog ).getByRole( 'button', { name: 'Apply' } )
		);
		await waitFor( () =>
			expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument()
		);

		routes.save = () =>
			Promise.resolve(
				imagesPayload( [
					list( 11, 'Acro', 'r-11', [
						image( 1, 500, left( 0.3 ) ),
						image( 2, 501 ),
					] ),
					list( 12, 'Juggling', 'r-12b', [
						image( 3, 500, left( 0.6 ) ),
					] ),
				] )
			);
		await act( async () => {
			fireEvent.click(
				juggling.getByRole( 'button', {
					name: 'Save photos',
				} )
			);
		} );

		const put = apiFetch.mock.calls
			.map( ( [ options ] ) => options )
			.filter( ( options ) => options.method === 'PUT' )
			.pop();
		expect( put.path ).toBe(
			'/fair-events-experimental/v1/event-dates/7/images/schedule-items/12'
		);
		expect( put.data.images ).toEqual( [
			expect.objectContaining( {
				id: 3,
				focalRegion: { centerX: 0.6, centerY: 0.5, radius: 0.2 },
			} ),
		] );
		expect(
			await juggling.findByText( 'Photos for Juggling saved.', {
				selector: '.components-notice__content',
			} )
		).toBeInTheDocument();
		// Acro keeps its pending order and its own circle.
		expect(
			acro.getByRole( 'heading', { name: '1. Photo 501' } )
		).toBeInTheDocument();
		expect( acro.getByTestId( 'focal-outline' ) ).toHaveStyle( {
			left: '30%',
		} );
		expect( setTabDirty ).toHaveBeenLastCalledWith( 'schedule', true );
	} );

	it( 'a failed photo save stays with its item and keeps the edits', async () => {
		renderSchedule();
		await screen.findByRole( 'heading', { name: '2. Photo 501' } );
		const acro = within( card( 'Acro' ) );
		fireEvent.click(
			acro.getByRole( 'button', { name: 'Move Photo 501 up' } )
		);

		routes.save = () =>
			Promise.reject( {
				code: 'event_images_revision_mismatch',
				message: 'These images were changed elsewhere.',
			} );
		await act( async () => {
			fireEvent.click(
				acro.getByRole( 'button', { name: 'Save photos' } )
			);
		} );

		expect(
			await acro.findByText( 'These images were changed elsewhere.', {
				selector: '.components-notice__content',
			} )
		).toBeInTheDocument();
		expect(
			within( card( 'Juggling' ) ).queryByText(
				'These images were changed elsewhere.',
				{ selector: '.components-notice__content' }
			)
		).not.toBeInTheDocument();
		expect(
			acro.getByRole( 'heading', { name: '1. Photo 501' } )
		).toBeInTheDocument();
	} );

	it( 'labels every item’s save button Save photos, whatever its title length, and saves only that item', async () => {
		const longTitle =
			'Juggling workshop for beginners and returning performers in the big top';
		routes.schedule = () =>
			schedule( [
				scheduleItem( 11, 'Acro', '10:00' ),
				scheduleItem( 12, longTitle, '11:00' ),
			] );
		routes.images = () =>
			imagesPayload( [
				list( 11, 'Acro', 'r-11', [
					image( 1, 500 ),
					image( 2, 501 ),
				] ),
				list( 12, longTitle, 'r-12', [
					image( 3, 502 ),
					image( 4, 503 ),
				] ),
			] );
		renderSchedule();
		await screen.findByRole( 'heading', { name: '2. Photo 503' } );

		const acro = within( card( 'Acro' ) );
		const long = within( card( longTitle ) );
		for ( const scope of [ acro, long ] ) {
			expect(
				scope.getByRole( 'button', { name: 'Save photos' } )
			).toHaveTextContent( /^Save photos$/ );
		}

		fireEvent.click(
			acro.getByRole( 'button', { name: 'Move Photo 501 up' } )
		);
		fireEvent.click(
			long.getByRole( 'button', { name: 'Move Photo 503 up' } )
		);
		routes.save = () =>
			Promise.resolve(
				imagesPayload( [
					list( 11, 'Acro', 'r-11', [
						image( 1, 500 ),
						image( 2, 501 ),
					] ),
					list( 12, longTitle, 'r-12b', [
						image( 4, 503 ),
						image( 3, 502 ),
					] ),
				] )
			);
		await act( async () => {
			fireEvent.click(
				long.getByRole( 'button', { name: 'Save photos' } )
			);
		} );

		const puts = apiFetch.mock.calls
			.map( ( [ options ] ) => options )
			.filter( ( options ) => options.method === 'PUT' );
		expect( puts ).toHaveLength( 1 );
		expect( puts[ 0 ].path ).toBe(
			'/fair-events-experimental/v1/event-dates/7/images/schedule-items/12'
		);
		expect(
			await long.findByText( `Photos for ${ longTitle } saved.`, {
				selector: '.components-notice__content',
			} )
		).toBeInTheDocument();
		// Acro keeps its own pending order.
		expect(
			acro.getByRole( 'heading', { name: '1. Photo 501' } )
		).toBeInTheDocument();
	} );

	it( 'a new item gets photos once the schedule is saved', async () => {
		routes.schedule = () =>
			schedule( [ scheduleItem( 11, 'Acro', '10:00' ) ] );
		routes.images = () =>
			imagesPayload( [ list( 11, 'Acro', 'r-11', [] ) ] );
		renderSchedule();
		await screen.findByText( 'No photos for this item yet.' );

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Add schedule item' } )
		);
		expect(
			screen.getByText( 'Save the schedule to add photos to this item.' )
		).toBeInTheDocument();

		const added = scheduleItem( 13, 'Clowning', '12:00' );
		routes.schedule = () =>
			schedule( [ scheduleItem( 11, 'Acro', '10:00' ), added ] );
		routes.images = () =>
			imagesPayload( [
				list( 11, 'Acro', 'r-11', [] ),
				list( 13, 'Clowning', 'r-13', [] ),
			] );
		const titles = screen.getAllByRole( 'textbox', { name: 'Title' } );
		fireEvent.change( titles[ 1 ], { target: { value: 'Clowning' } } );
		await act( async () => {
			fireEvent.click(
				screen.getByRole( 'button', { name: 'Save schedule' } )
			);
		} );

		await waitFor( () =>
			expect(
				within( card( 'Clowning' ) ).getByRole( 'button', {
					name: 'Save photos',
				} )
			).toBeInTheDocument()
		);
		expect(
			screen.queryByText(
				'Save the schedule to add photos to this item.'
			)
		).not.toBeInTheDocument();
	} );

	it( 'names the photos a removal unlinks and drops the item’s draft once saved', async () => {
		const { draftStore } = renderSchedule();
		await screen.findByRole( 'heading', { name: '2. Photo 501' } );
		const acro = within( card( 'Acro' ) );
		fireEvent.click(
			acro.getByRole( 'button', { name: 'Move Photo 501 up' } )
		);
		await waitFor( () =>
			expect( draftStore[ 'schedule/photos' ] ).toBeDefined()
		);

		fireEvent.click( acro.getByRole( 'button', { name: 'Remove Acro' } ) );
		expect(
			screen.getByText(
				'Its 2 photos are unlinked from it when you save, and its unsaved photo changes are discarded. The images stay in the Media Library.'
			)
		).toBeInTheDocument();
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Remove from schedule' } )
		);

		routes.schedule = () =>
			schedule( [ scheduleItem( 12, 'Juggling', '11:00' ) ] );
		routes.images = () =>
			imagesPayload( [
				list( 12, 'Juggling', 'r-12', [
					image( 3, 500, left( 0.7 ) ),
				] ),
			] );
		await act( async () => {
			fireEvent.click(
				screen.getByRole( 'button', { name: 'Save schedule' } )
			);
		} );
		await waitFor( () =>
			expect( draftStore[ 'schedule/photos' ] ).toBeUndefined()
		);
		expect(
			screen.getByText( 'No unsaved changes.', {
				selector: '.fair-events-schedule-status',
			} )
		).toBeInTheDocument();
	} );

	it( 'parks photo edits apart from the schedule draft and restores them', async () => {
		const first = renderSchedule();
		await screen.findByRole( 'heading', { name: '2. Photo 501' } );
		fireEvent.click(
			within( card( 'Acro' ) ).getByRole( 'button', {
				name: 'Move Photo 501 up',
			} )
		);
		await waitFor( () =>
			expect( first.draftStore[ 'schedule/photos' ] ).toBeDefined()
		);
		expect( first.draftStore.schedule ).toBeUndefined();
		const store = { ...first.draftStore };
		first.unmount();

		const setTabDirty = jest.fn();
		render(
			<EventSchedule
				eventDateId={ 7 }
				eventDate={ eventDate }
				setTabDirty={ setTabDirty }
				getTabDraft={ ( name ) => store[ name ] }
				setTabDraft={ jest.fn() }
			/>
		);
		expect(
			await within(
				await screen
					.findByRole( 'heading', { name: 'Acro' } )
					.then( ( heading ) =>
						heading.closest( '.components-card' )
					)
			).findByRole( 'heading', { name: '1. Photo 501' } )
		).toBeInTheDocument();
		await waitFor( () =>
			expect( setTabDirty ).toHaveBeenLastCalledWith( 'schedule', true )
		);
	} );
} );
