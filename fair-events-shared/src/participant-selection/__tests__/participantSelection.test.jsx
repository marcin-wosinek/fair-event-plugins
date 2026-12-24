/**
 * @jest-environment jsdom
 *
 * Shared participant selection (#2837): local and asynchronous search,
 * single and multiple selection, eligibility and independent instances.
 */
import '@testing-library/jest-dom';
import { act, render, screen, fireEvent, within } from '@testing-library/react';
import { useState } from '@wordpress/element';
import {
	MultiParticipantSelector,
	SingleParticipantSelector,
	useItemSelection,
	eligibleSelection,
	eventIdentity,
	filterBySearch,
	participantIdentity,
	participantSearchFields,
} from '../index.js';

const PEOPLE = [
	{ id: 1, name: 'Ana', surname: 'García', email: 'ana@example.test' },
	{ id: 2, name: 'Bruno', surname: 'Díaz', email: 'bruno@example.test' },
	{ id: 3, name: 'Ana', surname: 'García', email: 'ana.g@other.test' },
	{ id: 4, name: 'Carla', surname: null, email: null },
	{ id: 5, name: '', surname: '', email: 'nameless@example.test' },
];

const LABELS = {
	search: 'Search participants',
	searchPlaceholder: 'Search by name or email…',
	noResults: 'No participants match your search.',
	selectAll: 'Select All',
	deselectAll: 'Deselect All',
	loading: 'Searching…',
	searchError: 'The search failed.',
	retry: 'Try again',
	minSearchLength: 'Type at least 2 characters.',
	unnamed: ( p ) => `Participant #${ p.id }`,
};

const formatSummary = ( { selected, shown } ) =>
	`${ selected } selected, ${ shown } shown`;

/**
 * A multiple selector with its own state, as a dialog keeps it.
 *
 * @param {Object} props Selector props, without `selection`; `region` names the instance.
 * @return {Element} The selector.
 */
function Multi( { region, candidates, ...props } ) {
	const selection = useItemSelection();
	const acting = eligibleSelection( selection, {
		candidates,
		getIneligibleReason: props.getIneligibleReason,
	} );
	return (
		<section aria-label={ region }>
			<MultiParticipantSelector
				selection={ selection }
				labels={ LABELS }
				formatSummary={ formatSummary }
				selectedCount={ acting.length }
				{ ...props }
			/>
			<output data-testid={ `${ region }-ids` }>
				{ acting.map( ( p ) => p.id ).join( ',' ) }
			</output>
			<output data-testid={ `${ region }-kept` }>
				{ selection.selectedItems.map( ( p ) => p.email ).join( ',' ) }
			</output>
		</section>
	);
}

const regionOf = ( region ) => screen.getByRole( 'region', { name: region } );

const search = ( region, value ) =>
	fireEvent.change(
		within( regionOf( region ) ).getByRole( 'searchbox', {
			name: 'Search participants',
		} ),
		{ target: { value } }
	);

const rowNames = ( region ) =>
	within( regionOf( region ) )
		.queryAllByRole( 'checkbox' )
		.map(
			( box ) => box.getAttribute( 'aria-labelledby' ).split( ' ' )[ 0 ]
		)
		.map( ( id ) => document.getElementById( id ).textContent );

const box = ( region, index ) =>
	within( regionOf( region ) ).getAllByRole( 'checkbox' )[ index ];

const ids = ( region ) => screen.getByTestId( `${ region }-ids` ).textContent;

const summary = ( region ) =>
	within( regionOf( region ) ).getByText( /selected, \d+ shown/ ).textContent;

describe( 'search helpers', () => {
	const find = ( term, opts = {} ) =>
		filterBySearch( PEOPLE, term, {
			getSearchFields: participantSearchFields,
			...opts,
		} ).map( ( p ) => p.id );

	it( 'matches name, surname, full name and email ignoring case', () => {
		expect( find( 'BRUNO' ) ).toEqual( [ 2 ] );
		expect( find( 'garcía' ) ).toEqual( [ 1, 3 ] );
		expect( find( 'ana garcía' ) ).toEqual( [ 1, 3 ] );
		expect( find( 'Other.TEST' ) ).toEqual( [ 3 ] );
	} );

	it( 'treats a blank search as no search only when asked to', () => {
		expect( find( '  ', { ignoreBlank: true } ) ).toHaveLength( 5 );
		expect( find( '  ' ) ).toHaveLength( 0 );
	} );

	it( 'names people without a surname, name or email', () => {
		expect( participantIdentity( PEOPLE[ 3 ] ) ).toEqual( {
			name: 'Carla',
			detail: '',
		} );
		expect( participantIdentity( PEOPLE[ 4 ] ) ).toEqual( {
			name: 'nameless@example.test',
			detail: '',
		} );
		expect( participantIdentity( { id: 9 }, LABELS.unnamed ).name ).toBe(
			'Participant #9'
		);
	} );
} );

describe( 'MultiParticipantSelector', () => {
	it( 'shows each identity, telling apart people of the same name', () => {
		render( <Multi region="A" items={ PEOPLE } candidates={ PEOPLE } /> );
		const region = regionOf( 'A' );
		expect(
			within( region ).getByRole( 'checkbox', {
				name: 'Ana García ana.g@other.test',
			} )
		).toBeInTheDocument();
		expect(
			within( region ).getByText( 'ana@example.test' )
		).toBeVisible();
		expect(
			within( region ).getByText( 'ana.g@other.test' )
		).toBeVisible();
		expect( rowNames( 'A' ) ).toEqual( [
			'Ana García',
			'Bruno Díaz',
			'Ana García',
			'Carla',
			'nameless@example.test',
		] );
	} );

	it( 'keeps the selection when the search changes', () => {
		render( <Multi region="A" items={ PEOPLE } candidates={ PEOPLE } /> );
		fireEvent.click( box( 'A', 1 ) ); // Bruno
		search( 'A', 'ana' );
		expect( rowNames( 'A' ) ).toEqual( [ 'Ana García', 'Ana García' ] );
		fireEvent.click( box( 'A', 0 ) ); // Ana, ana@example.test
		expect( summary( 'A' ) ).toBe( '2 selected, 2 shown' );
		search( 'A', 'nobody' );
		expect(
			within( regionOf( 'A' ) ).getByText(
				'No participants match your search.'
			)
		).toBeVisible();
		expect( ids( 'A' ) ).toBe( '1,2' );
	} );

	it( 'selects and deselects only the shown eligible people', () => {
		const reason = ( p ) => ( p.id === 3 ? 'Already has a ticket.' : null );
		render(
			<Multi
				region="A"
				items={ PEOPLE }
				candidates={ PEOPLE }
				getIneligibleReason={ reason }
				showSelectAll
			/>
		);
		fireEvent.click( box( 'A', 1 ) ); // Bruno, hidden by the next search
		search( 'A', 'ana' );
		expect(
			within( regionOf( 'A' ) ).getByText( 'Already has a ticket.' )
		).toBeVisible();
		expect( box( 'A', 1 ) ).toBeDisabled();

		fireEvent.click(
			within( regionOf( 'A' ) ).getByRole( 'button', {
				name: 'Select All',
			} )
		);
		expect( ids( 'A' ) ).toBe( '1,2' );
		expect( summary( 'A' ) ).toBe( '2 selected, 2 shown' );

		fireEvent.click(
			within( regionOf( 'A' ) ).getByRole( 'button', {
				name: 'Deselect All',
			} )
		);
		// Bruno, only hidden by the search, stays selected.
		expect( ids( 'A' ) ).toBe( '2' );
	} );

	it( 'stops counting someone who leaves the candidates or becomes ineligible', () => {
		const { rerender } = render(
			<Multi region="A" items={ PEOPLE } candidates={ PEOPLE } />
		);
		fireEvent.click( box( 'A', 0 ) );
		fireEvent.click( box( 'A', 1 ) );
		expect( ids( 'A' ) ).toBe( '1,2' );

		const remaining = PEOPLE.filter( ( p ) => p.id !== 2 );
		rerender(
			<Multi
				region="A"
				items={ remaining }
				candidates={ remaining }
				getIneligibleReason={ ( p ) =>
					p.id === 1 ? 'Not allowed.' : null
				}
			/>
		);
		expect( ids( 'A' ) ).toBe( '' );
		expect( summary( 'A' ) ).toBe( '0 selected, 4 shown' );
		// A selected, now ineligible person can still be unchecked.
		expect( box( 'A', 0 ) ).not.toBeDisabled();
	} );

	it( 'applies a caller ordering', () => {
		render(
			<Multi
				region="A"
				items={ PEOPLE }
				candidates={ PEOPLE }
				orderItems={ ( list ) =>
					[ ...list ].sort( ( a, b ) => b.id - a.id )
				}
			/>
		);
		expect( rowNames( 'A' )[ 0 ] ).toBe( 'nameless@example.test' );
	} );

	it( 'describes a person with their extra line and the reason together', () => {
		render(
			<Multi
				region="People"
				items={ PEOPLE.slice( 0, 2 ) }
				getDescription={ ( p ) =>
					p.id === 1 ? 'Collaborator' : null
				}
				getIneligibleReason={ ( p ) =>
					p.id === 1 ? 'No consent.' : null
				}
			/>
		);
		expect( box( 'People', 0 ) ).toHaveAccessibleDescription(
			'Collaborator No consent.'
		);
		expect( box( 'People', 1 ) ).not.toHaveAttribute( 'aria-describedby' );
	} );

	it( 'locks every control while disabled and keeps the selection', () => {
		const props = {
			region: 'People',
			items: PEOPLE,
			showSelectAll: true,
		};
		const { rerender } = render( <Multi { ...props } /> );
		fireEvent.click( box( 'People', 1 ) );
		rerender( <Multi { ...props } disabled /> );
		for ( const control of [
			...screen.getAllByRole( 'checkbox' ),
			screen.getByRole( 'searchbox' ),
			screen.getByRole( 'button', { name: 'Select All' } ),
		] ) {
			expect( control ).toBeDisabled();
		}
		expect( ids( 'People' ) ).toBe( '2' );

		rerender( <Multi { ...props } /> );
		expect( box( 'People', 1 ) ).toBeEnabled();
		expect( box( 'People', 1 ) ).toBeChecked();
	} );

	it( 'keeps Enter from submitting a surrounding form', () => {
		render( <Multi region="People" items={ PEOPLE } /> );
		for ( const control of [
			screen.getByRole( 'searchbox' ),
			box( 'People', 0 ),
		] ) {
			expect( fireEvent.keyDown( control, { key: 'Enter' } ) ).toBe(
				false
			);
		}
	} );

	it( 'keeps independent instances apart', () => {
		render(
			<>
				<Multi region="A" items={ PEOPLE } candidates={ PEOPLE } />
				<Multi region="B" items={ PEOPLE } candidates={ PEOPLE } />
			</>
		);
		fireEvent.click( box( 'A', 0 ) );
		search( 'B', 'bruno' );
		fireEvent.click( box( 'B', 0 ) );
		expect( ids( 'A' ) ).toBe( '1' );
		expect( ids( 'B' ) ).toBe( '2' );
		expect( rowNames( 'A' ) ).toHaveLength( 5 );
		const labelIds = [ 'A', 'B' ].map( ( r ) =>
			box( r, 0 ).getAttribute( 'aria-labelledby' )
		);
		expect( new Set( labelIds ).size ).toBe( 2 );
	} );
} );

describe( 'MultiParticipantSelector with an asynchronous search', () => {
	beforeEach( () => jest.useFakeTimers() );
	afterEach( () => jest.useRealTimers() );

	const deferred = () => {
		let resolve;
		let reject;
		const promise = new Promise( ( res, rej ) => {
			resolve = res;
			reject = rej;
		} );
		return { promise, resolve, reject };
	};

	const settle = async ( ms = 300 ) => {
		await act( async () => {
			jest.advanceTimersByTime( ms );
		} );
	};

	it( 'debounces, shows loading, and ignores outdated responses', async () => {
		const calls = {};
		const searchFn = jest.fn( ( term ) => {
			calls[ term ] = deferred();
			return calls[ term ].promise;
		} );
		render(
			<Multi
				region="A"
				searchFn={ searchFn }
				minSearchLength={ 2 }
				debounceMs={ 200 }
			/>
		);
		expect(
			within( regionOf( 'A' ) ).getByText( 'Type at least 2 characters.' )
		).toBeVisible();

		search( 'A', 'an' );
		search( 'A', 'ana' );
		await settle( 200 );
		expect( searchFn ).toHaveBeenCalledTimes( 1 );
		expect( searchFn.mock.calls[ 0 ][ 0 ] ).toBe( 'ana' );
		expect(
			within( regionOf( 'A' ) ).getByText( 'Searching…' )
		).toBeVisible();

		search( 'A', 'bru' );
		await settle( 200 );
		// The earlier term answers last: its results must not show.
		await act( async () => {
			calls.bru.resolve( [ PEOPLE[ 1 ] ] );
			calls.ana.resolve( [ PEOPLE[ 0 ], PEOPLE[ 2 ] ] );
		} );
		expect( rowNames( 'A' ) ).toEqual( [ 'Bruno Díaz' ] );
	} );

	it( 'keeps selected identities across result changes and reports empty results and errors', async () => {
		let next = Promise.resolve( [ PEOPLE[ 1 ] ] );
		const searchFn = jest.fn( () => next );
		render( <Multi region="A" searchFn={ searchFn } debounceMs={ 0 } /> );
		search( 'A', 'bru' );
		await settle( 0 );
		fireEvent.click( box( 'A', 0 ) );

		next = Promise.resolve( [] );
		search( 'A', 'zzz' );
		await settle( 0 );
		expect(
			within( regionOf( 'A' ) ).getByText(
				'No participants match your search.'
			)
		).toBeVisible();
		expect( ids( 'A' ) ).toBe( '2' );
		expect( screen.getByTestId( 'A-kept' ) ).toHaveTextContent(
			'bruno@example.test'
		);

		next = Promise.reject( new Error( '' ) );
		search( 'A', 'err' );
		await settle( 0 );
		expect(
			within( regionOf( 'A' ) ).getByText( 'The search failed.', {
				selector: '.components-notice__content',
			} )
		).toBeVisible();

		next = Promise.resolve( [ PEOPLE[ 0 ] ] );
		fireEvent.click(
			within( regionOf( 'A' ) ).getByRole( 'button', {
				name: 'Try again',
			} )
		);
		await settle( 0 );
		expect( rowNames( 'A' ) ).toEqual( [ 'Ana García' ] );
		expect( ids( 'A' ) ).toBe( '2' );
	} );

	it( 'cancels a pending search on unmount', async () => {
		let signal;
		const searchFn = jest.fn( ( term, options ) => {
			signal = options.signal;
			return new Promise( () => {} );
		} );
		const { unmount } = render(
			<Multi region="A" searchFn={ searchFn } debounceMs={ 0 } />
		);
		search( 'A', 'ana' );
		await settle( 0 );
		unmount();
		expect( signal.aborted ).toBe( true );
	} );
} );

/**
 * A single selector whose chosen item the harness keeps.
 *
 * @param {Object} props Selector props.
 * @return {Element} The selector.
 */
function Single( props ) {
	const [ value, setValue ] = useState( props.initial ?? null );
	return (
		<>
			<SingleParticipantSelector
				label="Participant"
				value={ value }
				onChange={ setValue }
				labels={ LABELS }
				{ ...props }
			/>
			<output data-testid="chosen">{ value ? value.id : 'none' }</output>
		</>
	);
}

const combobox = () => screen.getByRole( 'combobox', { name: 'Participant' } );

const typeInCombobox = ( value ) => {
	fireEvent.focus( combobox() );
	fireEvent.change( combobox(), { target: { value } } );
};

const options = () =>
	screen.queryAllByRole( 'option' ).map( ( o ) => o.textContent );

describe( 'SingleParticipantSelector', () => {
	// jsdom has no layout; the suggestion list scrolls the active option.
	beforeAll( () => {
		window.HTMLElement.prototype.scrollIntoView = jest.fn();
	} );
	afterAll( () => {
		delete window.HTMLElement.prototype.scrollIntoView;
	} );

	it( 'chooses, replaces and clears one participant', () => {
		render( <Single items={ PEOPLE } /> );
		typeInCombobox( 'ana' );
		expect( options() ).toEqual( [
			'Ana Garcíaana@example.test',
			'Ana Garcíaana.g@other.test',
		] );
		fireEvent.click( screen.getAllByRole( 'option' )[ 1 ] );
		expect( screen.getByTestId( 'chosen' ) ).toHaveTextContent( '3' );

		typeInCombobox( 'bruno' );
		fireEvent.click( screen.getByRole( 'option' ) );
		expect( screen.getByTestId( 'chosen' ) ).toHaveTextContent( '2' );

		fireEvent.click( screen.getByRole( 'button', { name: 'Reset' } ) );
		expect( screen.getByTestId( 'chosen' ) ).toHaveTextContent( 'none' );
	} );

	it( 'offers no clearing where the consumer forbids it', () => {
		render(
			<Single
				items={ PEOPLE }
				initial={ PEOPLE[ 0 ] }
				allowClear={ false }
			/>
		);
		expect(
			screen.queryByRole( 'button', { name: 'Reset' } )
		).not.toBeInTheDocument();
		expect( combobox() ).toHaveValue( 'Ana García — ana@example.test' );
	} );

	it( 'blocks searching, choosing and clearing while disabled, and recovers', () => {
		const onChange = jest.fn();
		const selector = ( disabled ) => (
			<SingleParticipantSelector
				label="Participant"
				items={ PEOPLE }
				value={ PEOPLE[ 0 ] }
				onChange={ onChange }
				disabled={ disabled }
			/>
		);
		const { rerender } = render( selector( false ) );
		// Clearing reopens the suggestions just before a consumer saves.
		fireEvent.click( screen.getByRole( 'button', { name: 'Reset' } ) );
		expect( onChange ).toHaveBeenCalledTimes( 1 );
		expect( onChange ).toHaveBeenLastCalledWith( null );

		rerender( selector( true ) );
		expect( combobox() ).toBeDisabled();
		expect( combobox() ).toHaveValue( 'Ana García — ana@example.test' );
		expect( screen.queryByRole( 'listbox' ) ).not.toBeInTheDocument();
		const reset = screen.getByRole( 'button', { name: 'Reset' } );
		expect( reset ).toBeDisabled();
		fireEvent.click( reset );
		expect( onChange ).toHaveBeenCalledTimes( 1 );

		rerender( selector( false ) );
		expect( combobox() ).toBeEnabled();
		expect( combobox() ).toHaveValue( 'Ana García — ana@example.test' );
		typeInCombobox( 'bruno' );
		fireEvent.click( screen.getByRole( 'option' ) );
		expect( onChange ).toHaveBeenLastCalledWith( PEOPLE[ 1 ] );
	} );

	it( 'lists at most maxResults in caller order, says so, and shows descriptions', () => {
		render(
			<Single
				items={ PEOPLE }
				orderItems={ ( list ) => [ ...list ].reverse() }
				maxResults={ 2 }
				getDescription={ ( p ) => ( p.id === 5 ? 'Purchaser' : null ) }
				labels={ {
					...LABELS,
					moreResults: ( { shown, total } ) =>
						`Showing ${ shown } of ${ total }.`,
				} }
			/>
		);
		typeInCombobox( '' );
		expect( options() ).toEqual( [
			'nameless@example.testPurchaser',
			'Carla',
		] );
		expect( screen.getByText( 'Showing 2 of 5.' ) ).toBeInTheDocument();

		typeInCombobox( 'bruno' );
		expect( options() ).toEqual( [ 'Bruno Díazbruno@example.test' ] );
		expect( screen.queryByText( /^Showing/ ) ).not.toBeInTheDocument();
	} );

	it( 'shows ineligible people with their reason and refuses them', () => {
		render(
			<Single
				items={ PEOPLE }
				getIneligibleReason={ ( p ) =>
					p.id === 2 ? 'Already assigned.' : null
				}
			/>
		);
		typeInCombobox( 'bruno' );
		const option = screen.getByRole( 'option' );
		expect( option ).toHaveTextContent( 'Already assigned.' );
		fireEvent.click( option );
		expect( screen.getByTestId( 'chosen' ) ).toHaveTextContent( 'none' );
	} );

	describe( 'with an asynchronous search', () => {
		beforeEach( () => jest.useFakeTimers() );
		afterEach( () => jest.useRealTimers() );

		it( 'searches, keeps the chosen identity and reports failures', async () => {
			let next = Promise.resolve( [ PEOPLE[ 1 ] ] );
			const searchFn = jest.fn( () => next );
			render(
				<Single
					searchFn={ searchFn }
					minSearchLength={ 2 }
					debounceMs={ 100 }
					initial={ PEOPLE[ 0 ] }
				/>
			);
			// The chosen identity shows before any search ran.
			expect( combobox() ).toHaveValue( 'Ana García — ana@example.test' );

			typeInCombobox( 'b' );
			expect(
				screen.getByText( 'Type at least 2 characters.' )
			).toBeVisible();
			typeInCombobox( 'bru' );
			await act( async () => {
				jest.advanceTimersByTime( 100 );
			} );
			expect( searchFn ).toHaveBeenLastCalledWith(
				'bru',
				expect.objectContaining( { signal: expect.anything() } )
			);
			fireEvent.click( screen.getByRole( 'option' ) );
			expect( screen.getByTestId( 'chosen' ) ).toHaveTextContent( '2' );

			next = Promise.reject( new Error( 'Server unavailable.' ) );
			typeInCombobox( 'cxx' );
			await act( async () => {
				jest.advanceTimersByTime( 100 );
			} );
			expect(
				screen.getByText( 'Server unavailable.', {
					selector: '.components-notice__content',
				} )
			).toBeVisible();
			expect( screen.getByTestId( 'chosen' ) ).toHaveTextContent( '2' );
		} );

		it( 'lists a match on an unseen field and names it cleanly once chosen', async () => {
			render(
				<Single
					searchFn={ async () => [ PEOPLE[ 1 ] ] }
					debounceMs={ 100 }
				/>
			);
			typeInCombobox( 'username' );
			await act( async () => {
				jest.advanceTimersByTime( 100 );
			} );
			expect( options() ).toEqual( [ 'Bruno Díazbruno@example.test' ] );
			fireEvent.click( screen.getByRole( 'option' ) );
			expect( combobox() ).toHaveValue(
				'Bruno Díaz — bruno@example.test'
			);
		} );

		it( 'chooses nobody with Enter while a search runs', async () => {
			render(
				<Single
					searchFn={ async () => [ PEOPLE[ 1 ] ] }
					debounceMs={ 100 }
				/>
			);
			typeInCombobox( 'bruno' );
			await act( async () => {
				jest.advanceTimersByTime( 100 );
			} );
			typeInCombobox( 'carla' );
			fireEvent.keyDown( combobox(), { code: 'Enter', key: 'Enter' } );
			expect( screen.getByTestId( 'chosen' ) ).toHaveTextContent(
				'none'
			);
		} );
	} );
} );

describe( 'eventIdentity', () => {
	it( 'decodes the title once and adds the start', () => {
		expect(
			eventIdentity( {
				id: 1,
				title: 'Rock &amp;amp; Roll ',
				start_date: '2026-05-01',
			} )
		).toEqual( { name: 'Rock &amp; Roll', detail: 'May 1, 2026' } );
	} );

	it( 'names an untitled, undated event', () => {
		const event = { id: 4, title: null, start_date: null };
		expect( eventIdentity( event, '(untitled event)' ) ).toEqual( {
			name: '(untitled event)',
			detail: '',
		} );
		expect( eventIdentity( event ).name ).toBe( '#4' );
	} );
} );
