/**
 * @jest-environment jsdom
 *
 * Tests for the shared CalendarHeader, including the optional "Add event"
 * button (#1052).
 */
import '@testing-library/jest-dom';
import { render, screen, fireEvent } from '@testing-library/react';
import CalendarHeader from '../CalendarHeader.js';
import { labels } from './labels.js';

const currentDate = new Date( 2026, 6, 1 );

function renderHeader( props = {} ) {
	return render(
		<CalendarHeader
			currentDate={ currentDate }
			onPrevMonth={ () => {} }
			onNextMonth={ () => {} }
			onToday={ () => {} }
			labels={ labels }
			{ ...props }
		/>
	);
}

it( 'renders Previous, Today, Next, and Add event buttons', () => {
	renderHeader( { onAddEvent: () => {} } );
	for ( const name of [ 'Previous', 'Today', 'Next', 'Add event' ] ) {
		expect( screen.getByRole( 'button', { name } ) ).toBeInTheDocument();
	}
} );

it( 'omits Add event without a creation handler', () => {
	renderHeader();
	expect(
		screen.queryByRole( 'button', { name: 'Add event' } )
	).not.toBeInTheDocument();
} );

it( 'wraps the title and nav in a scoped header element for responsive styling', () => {
	const { container } = renderHeader();
	const header = container.querySelector( '.fair-events-calendar-header' );
	expect( header ).toBeInTheDocument();
	expect(
		header.querySelector( '.fair-events-calendar-title' )
	).toBeInTheDocument();
	expect(
		header.querySelector( '.fair-events-calendar-nav' )
	).toBeInTheDocument();
} );

it( 'calls the navigation and creation handlers', () => {
	const handlers = {
		onPrevMonth: jest.fn(),
		onNextMonth: jest.fn(),
		onToday: jest.fn(),
		onAddEvent: jest.fn(),
	};
	renderHeader( handlers );
	fireEvent.click( screen.getByRole( 'button', { name: 'Previous' } ) );
	fireEvent.click( screen.getByRole( 'button', { name: 'Next' } ) );
	fireEvent.click( screen.getByRole( 'button', { name: 'Today' } ) );
	fireEvent.click( screen.getByRole( 'button', { name: 'Add event' } ) );
	for ( const handler of Object.values( handlers ) ) {
		expect( handler ).toHaveBeenCalledTimes( 1 );
	}
} );

it( 'formats the month title in the passed locale (#2523)', () => {
	renderHeader( { locale: 'es-ES' } );
	expect(
		screen.getByRole( 'heading', { name: 'julio de 2026' } )
	).toBeInTheDocument();
} );

describe( 'groupNavigation (#2654)', () => {
	beforeEach( () => {
		jest.useFakeTimers( { now: new Date( 2026, 6, 20, 12, 0 ) } );
	} );

	afterEach( () => {
		jest.useRealTimers();
	} );

	it( 'makes every month control secondary and disables Today in the current month', () => {
		const onToday = jest.fn();
		const { container } = renderHeader( {
			groupNavigation: true,
			onToday,
		} );

		expect(
			container.querySelector( '.fair-events-calendar-header' )
		).toHaveClass( 'is-nav-grouped' );
		const today = screen.getByRole( 'button', { name: 'Today' } );
		expect( today ).toHaveClass( 'is-secondary' );
		expect( today ).toHaveAttribute( 'aria-disabled', 'true' );
		fireEvent.click( today );
		expect( onToday ).not.toHaveBeenCalled();
	} );

	it( 'enables Today in other months', () => {
		const onToday = jest.fn();
		renderHeader( {
			groupNavigation: true,
			onToday,
			currentDate: new Date( 2026, 7, 1 ),
		} );
		const today = screen.getByRole( 'button', { name: 'Today' } );
		expect( today ).not.toHaveAttribute( 'aria-disabled' );
		fireEvent.click( today );
		expect( onToday ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'keeps the default header unchanged without it', () => {
		renderHeader();
		const today = screen.getByRole( 'button', { name: 'Today' } );
		expect( today ).toHaveClass( 'is-primary' );
		expect( today ).not.toHaveAttribute( 'aria-disabled' );
	} );
} );
