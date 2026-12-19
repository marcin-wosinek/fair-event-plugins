/**
 * @jest-environment jsdom
 *
 * Tests for the Marketing overview's Events section (#2731): rows link to
 * the date's Manage Event tab, titles are decoded once, deliverables are
 * counted per phase (#2733) and dates without any read "Nothing prepared",
 * and the empty and error states.
 */
import '@testing-library/jest-dom';
import { act, fireEvent, render, screen } from '@testing-library/react';
import apiFetch from '@wordpress/api-fetch';
import EventsSection, { phaseSummary } from '../EventsSection.js';

jest.mock( '@wordpress/api-fetch' );

const PATH = '/fair-events/v1/marketing-overview/events';

beforeEach( () => {
	apiFetch.mockReset();
} );

describe( 'phaseSummary', () => {
	it( 'counts deliverables per phase and names an empty date', () => {
		expect( phaseSummary( { production: 1, ready_to_publish: 1 } ) ).toBe(
			'1 in Production · 1 ready to publish'
		);
		expect( phaseSummary( { production: 0, ready_to_publish: 3 } ) ).toBe(
			'0 in Production · 3 ready to publish'
		);
		expect( phaseSummary( { production: 0, ready_to_publish: 0 } ) ).toBe(
			'Nothing prepared'
		);
		expect( phaseSummary( undefined ) ).toBe( 'Nothing prepared' );
	} );

	it( 'adds what is ready but not published yet (#2746)', () => {
		const phases = { production: 0, ready_to_publish: 3 };
		expect( phaseSummary( phases, 2 ) ).toBe(
			'0 in Production · 3 ready to publish · 2 not published yet'
		);
		expect( phaseSummary( phases, 0 ) ).toBe(
			'0 in Production · 3 ready to publish'
		);
	} );
} );

describe( 'EventsSection', () => {
	it( 'lists event dates with links, dates and counts', async () => {
		apiFetch.mockResolvedValue( [
			{
				id: 7,
				title: 'Rock &amp; Roll &amp;lt;night&amp;gt;',
				start_date: '2026-12-20',
				asset_count: 2,
				phases: { production: 1, ready_to_publish: 1 },
				manage_url:
					'/wp-admin/admin.php?page=fair-events-manage-event&event_date_id=7&tab=marketing-assets',
			},
			{
				id: 9,
				title: '',
				start_date: null,
				asset_count: 0,
				phases: { production: 0, ready_to_publish: 0 },
				manage_url:
					'/wp-admin/admin.php?page=fair-events-manage-event&event_date_id=9&tab=marketing-assets',
			},
		] );

		render( <EventsSection /> );

		const link = await screen.findByRole( 'link', {
			name: 'Rock & Roll &lt;night&gt;',
		} );
		expect( apiFetch ).toHaveBeenCalledWith( { path: PATH } );
		expect( link ).toHaveAttribute(
			'href',
			expect.stringContaining( 'event_date_id=7&tab=marketing-assets' )
		);
		expect(
			screen.getByText( '1 in Production · 1 ready to publish' )
		).toBeInTheDocument();
		expect(
			screen.getByRole( 'link', { name: '(untitled event)' } )
		).toBeInTheDocument();
		expect( screen.getByText( 'No date' ) ).toBeInTheDocument();
		expect( screen.getByText( 'Nothing prepared' ) ).toBeInTheDocument();
	} );

	it( 'shows an empty state when no date qualifies', async () => {
		apiFetch.mockResolvedValue( [] );

		render( <EventsSection /> );

		expect(
			await screen.findByText( /No event dates need marketing right now/ )
		).toBeInTheDocument();
	} );

	it( 'shows the error and loads again on retry', async () => {
		apiFetch
			.mockRejectedValueOnce( new Error( 'Server unavailable' ) )
			.mockResolvedValueOnce( [] );

		render( <EventsSection /> );

		expect(
			( await screen.findAllByText( 'Server unavailable' ) ).length
		).toBeGreaterThan( 0 );
		await act( async () => {
			fireEvent.click(
				screen.getByRole( 'button', { name: 'Try again' } )
			);
		} );
		expect(
			await screen.findByText( /No event dates need marketing right now/ )
		).toBeInTheDocument();
		expect( apiFetch ).toHaveBeenCalledTimes( 2 );
	} );
} );
