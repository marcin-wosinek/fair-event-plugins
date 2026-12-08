import { test, expect } from '@playwright/test';
import { loginAsAdmin } from './support/wp-cli.js';

test( 'venue table and unsaved dialog values expose Google Maps links', async ( {
	page,
} ) => {
	await loginAsAdmin( page );
	const venue = await page.evaluate( async () =>
		window.wp.apiFetch( {
			path: '/fair-events/v1/venues',
			method: 'POST',
			data: {
				name: `Map preview venue ${ Date.now() }`,
				latitude: '0',
				longitude: '0',
			},
		} )
	);

	try {
		await page.goto( '/wp-admin/admin.php?page=fair-events-venues' );
		const tableLink = page.getByRole( 'link', {
			name: new RegExp( `${ venue.name }.*opens in a new tab`, 'i' ),
		} );
		await expect( tableLink ).toHaveAttribute( 'target', '_blank' );
		await expect( tableLink ).toHaveAttribute(
			'rel',
			'noopener noreferrer'
		);
		await expect( tableLink ).toHaveAttribute( 'href', /query=0%2C0$/ );

		await page.getByRole( 'button', { name: 'Add New Venue' } ).click();
		await page.getByLabel( 'Address' ).fill( 'Unsaved map address' );
		const previewLink = page.getByRole( 'link', {
			name: 'Test Google Maps link',
		} );
		await expect( previewLink ).toHaveAttribute(
			'href',
			/Unsaved%20map%20address$/
		);
		await page
			.getByLabel( 'Latitude' )
			.fill( '39.48696092635874, -0.364167730043781' );
		await expect( page.getByLabel( 'Latitude' ) ).toHaveValue(
			'39.48696092635874'
		);
		await expect( page.getByLabel( 'Longitude' ) ).toHaveValue(
			'-0.364167730043781'
		);
		await expect( previewLink ).toHaveAttribute(
			'href',
			/query=39.48696092635874%2C-0.364167730043781$/
		);
	} finally {
		await page.evaluate(
			async ( venueId ) =>
				window.wp.apiFetch( {
					path: `/fair-events/v1/venues/${ venueId }`,
					method: 'DELETE',
				} ),
			venue.id
		);
	}
} );
