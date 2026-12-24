/**
 * @jest-environment jsdom
 */
import '@testing-library/jest-dom';
import { fireEvent, render, screen } from '@testing-library/react';
import apiFetch from '@wordpress/api-fetch';
import PublicationHistory from '../PublicationHistory.js';

jest.mock( '@wordpress/api-fetch' );

const record = ( id, number ) => ( {
	id,
	owner: { type: 'event_date', id: 7, name: 'Jam', date: '2026-12-20' },
	item: { id: 5, label: `Story ${ id }`, kind: 'image', exists: true },
	approval_id: 3,
	current: true,
	revision: { id: 10 + number, number },
	text: `Words of revision ${ number }`,
	text_format: 'plain',
	media: [],
	channel: 'instagram-story',
	published_on: '2026-12-19',
	published_by: 'Alma',
	url: '',
	task: null,
} );

const toggle = ( number ) =>
	screen.getByRole( 'button', {
		name: `Published version (revision ${ number })`,
	} );

describe( 'PublicationHistory', () => {
	it( 'expands and collapses the published version of each record on its own', async () => {
		apiFetch.mockResolvedValue( {
			items: [ record( 2, 2 ), record( 1, 1 ) ],
			total: 2,
		} );
		render( <PublicationHistory onBack={ jest.fn() } /> );
		await screen.findByText( 'Story 1' );
		expect( toggle( 1 ) ).toHaveAttribute( 'aria-expanded', 'false' );
		expect( screen.queryByText( 'Words of revision 1' ) ).toBeNull();

		fireEvent.click( toggle( 1 ) );
		expect( toggle( 1 ) ).toHaveAttribute( 'aria-expanded', 'true' );
		expect( toggle( 2 ) ).toHaveAttribute( 'aria-expanded', 'false' );
		expect( screen.getByText( 'Words of revision 1' ) ).toBeVisible();
		expect( screen.queryByText( 'Words of revision 2' ) ).toBeNull();

		fireEvent.click( toggle( 1 ) );
		expect( screen.queryByText( 'Words of revision 1' ) ).toBeNull();
		fireEvent.click( toggle( 1 ) );
		expect( screen.getByText( 'Words of revision 1' ) ).toBeVisible();
	} );
} );
