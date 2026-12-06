import { test, expect, request } from '@playwright/test';
import { paymentHistoryFindings } from '../support/payment-history-findings.js';
import { ADMIN_PASSWORD, ADMIN_USER, loginAsAdmin } from '../support/wp-cli.js';
import { eventFixtures, runTeardown } from '../support/event-fixtures.js';

/**
 * E2E: the Payment history page (#2139, stage 3 of #2111; migration
 * controls retired in #2252). With synthetic records to review, the page
 * shows only ongoing payment history management; an administrator splits a
 * shared payment between two purchases, removes one of those links again,
 * and, on a phone-sized screen, marks an orphaned payment as reviewed.
 * Every decision names the payment and purchases, needs a note, and is
 * confirmed next to what it changed.
 *
 * The records come from the payment-history-findings.php fixture shared
 * with PaymentHistoryReconciliation.api.spec.js: T13b is a €24 payment for
 * two sessions recorded as one line, T10 a €15 payment naming a purchase
 * that no longer exists.
 */

const PAGE = '/wp-admin/admin.php?page=fair-events-payment-history';

const adminHeaders = {
	Authorization:
		'Basic ' +
		Buffer.from( `${ ADMIN_USER }:${ ADMIN_PASSWORD }` ).toString(
			'base64'
		),
};

// The visible notice only: its text is mirrored in a screen-reader region.
const notice = ( scope, text ) =>
	scope.locator( '.components-notice' ).filter( { hasText: text } );

async function choosePurchase( dialog, label, signupId ) {
	const combobox = dialog.getByRole( 'combobox', { name: label } );
	await combobox.click();
	await combobox.fill( String( signupId ) );
	await dialog
		.getByRole( 'option', {
			name: new RegExp( `Purchase #${ signupId } —` ),
		} )
		.click();
}

test.describe.serial( 'Payment history reconciliation', () => {
	test.setTimeout( 300_000 );

	let api;
	const fixtures = eventFixtures();
	const dates = {};
	let seed;
	let purchases;

	test.beforeAll( async ( { baseURL } ) => {
		api = await request.newContext( { baseURL } );
		const title = `Reconcile ${ Date.now() }`;
		// Each record is checked as it is created, then tracked for cleanup.
		const create = async ( path, data ) => {
			const response = await api.post( `/wp-json${ path }`, {
				headers: adminHeaders,
				data,
			} );
			const body = await response.json();
			expect(
				response.ok(),
				`${ path }: ${ JSON.stringify( body ) }`
			).toBeTruthy();
			return body;
		};
		const post = await create( '/wp/v2/fair_event', {
			title,
			status: 'publish',
		} );
		fixtures.post( post.id );
		// The post's undated placeholder date, so its cleanup finds it.
		const placeholder = await create(
			'/fair-events/v1/event-dates/ensure-for-post',
			{ post_id: post.id }
		);
		fixtures.eventDate( placeholder.id );

		for ( const [ letter, day ] of Object.entries( {
			A: '10',
			B: '11',
			C: '12',
		} ) ) {
			const date = await create( '/fair-events/v1/event-dates', {
				title: `${ title } ${ letter }`,
				link_type: 'post',
				start_date: `2036-02-${ day }`,
				start_time: '19:00:00',
				end_date: `2036-02-${ day }`,
				end_time: '21:00:00',
			} );
			dates[ letter ] = date.id;
			fixtures.eventDate( date.id );
		}

		seed = await paymentHistoryFindings( 'seed', {
			dateA: dates.A,
			dateB: dates.B,
			dateC: dates.C,
		} );
		purchases = { a: seed.signups.S21A, b: seed.signups.S21B };
	} );

	test.afterAll( () =>
		runTeardown( [
			[
				'remove seeded findings',
				async () => {
					if ( ! seed ) {
						return;
					}
					const { remaining } = await paymentHistoryFindings(
						'cleanup',
						{
							seed,
						}
					);
					if ( Object.keys( remaining ).length ) {
						throw new Error(
							`Findings cleanup left records behind: ${ JSON.stringify(
								remaining
							) }`
						);
					}
				},
			],
			[ 'remove fixtures', () => fixtures.remove() ],
			[ 'dispose request context', () => api?.dispose() ],
		] )
	);

	test( 'filters records by payment status and test/live mode (#2219)', async ( {
		page,
	} ) => {
		const t10 = seed.transactions.T10;
		const { previous } = await paymentHistoryFindings( 'set-transactions', {
			transactions: { [ t10 ]: { status: 'canceled' } },
		} );
		try {
			await loginAsAdmin( page );
			await page.goto( PAGE );
			const paymentStatus = page.getByLabel( 'Payment status', {
				exact: true,
			} );
			const paymentMode = page.getByLabel( 'Payment mode', {
				exact: true,
			} );
			await expect( paymentStatus ).toHaveValue( '' );
			await expect( paymentMode ).toHaveValue( 'all' );
			const count = page.getByText( /^\d+ records?$/ );
			await expect( count ).toBeVisible();
			const unfiltered = await count.textContent();
			const t10Button = page.getByRole( 'button', {
				name: `Open Payment without a purchase — Payment #${ t10 }, 15.00 EUR`,
			} );

			await paymentStatus.selectOption( { label: 'Canceled' } );
			await expect( t10Button ).toBeVisible();
			await expect( count ).toHaveText( '1 record' );
			// The payment number opens the payment in Fair Payments Connector.
			await expect(
				page.getByRole( 'link', { name: `Payment #${ t10 }` } )
			).toHaveAttribute(
				'href',
				`admin.php?page=fair-payments-connector-transaction&transaction_id=${ t10 }`
			);

			// Every seeded payment is a test one: nothing is live.
			await paymentMode.selectOption( 'live' );
			await expect(
				page.getByText( 'No records match these filters.' )
			).toBeVisible();
			await expect( t10Button ).toHaveCount( 0 );

			await page.getByRole( 'button', { name: 'Clear filters' } ).click();
			await expect( paymentStatus ).toHaveValue( '' );
			await expect( paymentMode ).toHaveValue( 'all' );
			await expect( count ).toHaveText( unfiltered );
			await expect(
				page.getByText( 'No records match these filters.' )
			).toHaveCount( 0 );
		} finally {
			await paymentHistoryFindings( 'set-transactions', {
				transactions: previous,
			} );
		}
	} );

	test( 'splits a shared payment, then removes one of its links', async ( {
		page,
	} ) => {
		await loginAsAdmin( page );
		await page.goto( PAGE );
		await expect(
			page.getByRole( 'heading', { name: 'Payment history', level: 1 } )
		).toBeVisible();
		await expect(
			page.getByRole( 'heading', { name: 'Records to review' } )
		).toBeVisible();
		// The one-time migration's controls are gone; findings show without
		// a migration run.
		for ( const name of [
			'Run a dry run',
			'Start the migration',
			'Switch payment records to Fair Events',
		] ) {
			await expect( page.getByRole( 'button', { name } ) ).toHaveCount(
				0
			);
		}
		await expect( page.getByLabel( 'Run', { exact: true } ) ).toHaveCount(
			0
		);

		await page
			.getByLabel( 'Event', { exact: true } )
			.selectOption( String( dates.A ) );
		await page
			.getByLabel( 'Reason', { exact: true } )
			.selectOption( 'allocation_mismatch' );
		const t13b = seed.transactions.T13b;
		await page
			.getByRole( 'button', {
				name: `Open Shared payment doesn’t add up — Payment #${ t13b }, 24.00 EUR`,
			} )
			.click();

		const dialog = page.getByRole( 'dialog', {
			name: 'Review record — Shared payment doesn’t add up',
		} );
		await expect( dialog ).toContainText( `#${ t13b } — 24.00 EUR, Paid` );
		await expect( dialog ).toContainText(
			'Linked: 0.00 EUR of 24.00 EUR. Left: 24.00 EUR.'
		);

		await choosePurchase( dialog, 'Purchase 1', purchases.a );
		await dialog.getByLabel( 'Amount (EUR)' ).first().fill( '12' );
		await dialog
			.getByRole( 'button', { name: 'Add another purchase' } )
			.click();
		await choosePurchase( dialog, 'Purchase 2', purchases.b );
		await dialog.getByLabel( 'Amount (EUR)' ).nth( 1 ).fill( '13' );

		// Too much for the payment: the reason is shown and linking waits.
		await expect( dialog ).toContainText(
			'The amounts add up to 25.00 EUR, more than the 24.00 EUR left on this payment.'
		);
		const linkButton = dialog.getByRole( 'button', {
			name: 'Link payment',
		} );
		await expect( linkButton ).toHaveAttribute( 'aria-disabled', 'true' );

		await dialog.getByLabel( 'Amount (EUR)' ).nth( 1 ).fill( '12' );
		await dialog
			.getByLabel( 'Note for the audit log (required)' )
			.fill(
				'One line for two sessions; the organizer confirmed half each.'
			);
		await linkButton.click();

		await expect( dialog ).toBeHidden();
		await expect(
			notice( page, `Payment #${ t13b } was linked.` )
		).toBeVisible();
		await expect(
			page.getByRole( 'button', {
				name: new RegExp( `Payment #${ t13b }, ` ),
			} )
		).toHaveCount( 0 );

		// Decided records stay visible under their own filter.
		await page
			.getByLabel( 'Status', { exact: true } )
			.selectOption( 'decided' );
		await page
			.getByRole( 'button', {
				name: `Open Shared payment doesn’t add up — Payment #${ t13b }, 24.00 EUR`,
			} )
			.click();
		await expect( dialog ).toContainText(
			'Linked: 24.00 EUR of 24.00 EUR. Left: 0.00 EUR.'
		);
		await expect( dialog ).toContainText(
			'One line for two sessions; the organizer confirmed half each.'
		);

		await dialog
			.getByRole( 'button', { name: 'Remove link' } )
			.first()
			.click();
		await expect(
			dialog.getByRole( 'heading', {
				name: new RegExp(
					`Remove the link to Purchase #${ purchases.a } —`
				),
			} )
		).toBeVisible();
		await expect( dialog ).toContainText(
			`12.00 EUR of payment #${ t13b } will no longer count for this purchase. The payment itself isn’t changed or refunded.`
		);
		await dialog
			.getByLabel( 'Why are you removing it? (required)' )
			.fill( 'Ana’s half was assigned by mistake.' );
		await dialog
			.getByRole( 'button', { name: 'Remove link' } )
			.last()
			.click();

		await expect( notice( dialog, /was removed\.$/ ) ).toBeVisible();
		await expect( dialog ).toContainText(
			'Linked: 12.00 EUR of 24.00 EUR. Left: 12.00 EUR.'
		);
		await expect(
			dialog.getByRole( 'button', { name: 'Remove link' } )
		).toHaveCount( 1 );
	} );

	test( 'on a phone, marks an orphaned payment as reviewed', async ( {
		page,
	} ) => {
		await page.setViewportSize( { width: 375, height: 812 } );
		await loginAsAdmin( page );
		await page.goto( PAGE );

		await page
			.getByLabel( 'Event', { exact: true } )
			.selectOption( String( dates.A ) );
		await page
			.getByLabel( 'Reason', { exact: true } )
			.selectOption( 'no_evidence' );
		const t10 = seed.transactions.T10;
		await page
			.getByRole( 'button', {
				name: `Open Payment without a purchase — Payment #${ t10 }, 15.00 EUR`,
			} )
			.click();

		const dialog = page.getByRole( 'dialog', {
			name: 'Review record — Payment without a purchase',
		} );
		await expect( dialog ).toContainText( `purchases #999999999` );

		// Nothing in the dialog is wider than the screen.
		const overflow = await page.evaluate( () => {
			const content = document.querySelector(
				'.fair-events-payment-history__modal .components-modal__content'
			);
			return content.scrollWidth - content.clientWidth;
		} );
		expect( overflow ).toBeLessThanOrEqual( 0 );

		const review = dialog.getByRole( 'button', {
			name: 'Mark as reviewed, no link',
		} );
		await expect( review ).toHaveAttribute( 'aria-disabled', 'true' );
		await dialog
			.getByLabel( 'Note for the audit log (required)' )
			.fill( 'A test payment made while setting up Mollie.' );
		await review.click();

		await expect( dialog ).toBeHidden();
		await expect(
			notice(
				page,
				'“Payment without a purchase” was marked as reviewed. It won’t be reported again.'
			)
		).toBeVisible();
	} );
} );
