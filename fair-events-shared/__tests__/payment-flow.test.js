/**
 * @jest-environment jsdom
 */

/**
 * Tests for the shared payment-integration lifecycle.
 */

import apiFetch from '@wordpress/api-fetch';
import {
	initiatePayment,
	handlePaymentCallback,
	wireRestartButton,
} from '../src/payment-flow.js';

jest.mock( '@wordpress/api-fetch' );

function setLocationSearch( search ) {
	window.history.pushState( {}, '', `/${ search }` );
}

beforeEach( () => {
	apiFetch.mockReset();
	setLocationSearch( '' );
	jest.useFakeTimers();
} );

afterEach( () => {
	jest.useRealTimers();
} );

describe( 'initiatePayment', () => {
	it( 'leaves the button in its loading state when redirecting', async () => {
		// jsdom does not implement navigation, so `window.location.href = …`
		// is a documented no-op there; assert the code took the redirect
		// branch by checking it skips restoring the button, rather than by
		// reading back window.location.
		apiFetch.mockResolvedValue( {
			checkout_url: 'https://mollie.test/pay',
		} );
		const button = document.createElement( 'button' );
		button.textContent = 'Pay';

		const response = await initiatePayment( {
			apiPath: '/fair-payments-connector/v1/payments',
			data: { amount: '10' },
			button,
			loadingText: 'Paying…',
		} );

		expect( response.checkout_url ).toBe( 'https://mollie.test/pay' );
		expect( button.disabled ).toBe( true );
		expect( button.textContent ).toBe( 'Paying…' );
	} );

	it( 'calls onBeforeRedirect with the response before redirecting', async () => {
		const created = {
			checkout_url: 'https://mollie.test/pay',
			transaction_id: 7,
			access_token: 'secret',
		};
		apiFetch.mockResolvedValue( created );
		const onBeforeRedirect = jest.fn();

		await initiatePayment( {
			apiPath: '/fair-payments-connector/v1/payments',
			data: {},
			onBeforeRedirect,
		} );

		expect( onBeforeRedirect ).toHaveBeenCalledTimes( 1 );
		expect( onBeforeRedirect ).toHaveBeenCalledWith( created );
	} );

	it( 'does not call onBeforeRedirect without a checkout_url', async () => {
		apiFetch.mockResolvedValue( { status: 'confirmed' } );
		const onBeforeRedirect = jest.fn();

		await initiatePayment( {
			apiPath: '/fair-events/v1/get-tickets',
			data: {},
			onBeforeRedirect,
		} );

		expect( onBeforeRedirect ).not.toHaveBeenCalled();
	} );

	it( 'restores the button and resolves when there is no checkout_url', async () => {
		apiFetch.mockResolvedValue( { status: 'confirmed' } );
		const button = document.createElement( 'button' );
		button.textContent = 'Submit';

		const response = await initiatePayment( {
			apiPath: '/fair-events/v1/get-tickets',
			data: {},
			button,
			loadingText: 'Processing…',
		} );

		expect( response ).toEqual( { status: 'confirmed' } );
		expect( button.disabled ).toBe( false );
		expect( button.textContent ).toBe( 'Submit' );
	} );

	it( 'restores the button and calls onError on failure', async () => {
		apiFetch.mockRejectedValue( { message: 'Nope' } );
		const button = document.createElement( 'button' );
		button.textContent = 'Pay';
		const onError = jest.fn();

		await expect(
			initiatePayment( {
				apiPath: '/fair-payments-connector/v1/payments',
				data: {},
				button,
				loadingText: 'Paying…',
				defaultErrorMessage: 'Failed',
				onError,
			} )
		).rejects.toEqual( { message: 'Nope' } );

		expect( onError ).toHaveBeenCalledWith( 'Nope', { message: 'Nope' } );
		expect( button.disabled ).toBe( false );
		expect( button.textContent ).toBe( 'Pay' );
	} );

	describe( 'suppressNonceRetry', () => {
		const response = ( body, ok = true ) => ( {
			ok,
			json: () => Promise.resolve( body ),
		} );

		it( 'requests with parse:false and parses the success body', async () => {
			apiFetch.mockResolvedValue( response( { status: 'confirmed' } ) );

			const result = await initiatePayment( {
				apiPath: '/fair-events/v1/get-tickets',
				data: { a: 1 },
				suppressNonceRetry: true,
			} );

			expect( apiFetch ).toHaveBeenCalledWith( {
				path: '/fair-events/v1/get-tickets',
				method: 'POST',
				data: { a: 1 },
				parse: false,
			} );
			expect( result ).toEqual( { status: 'confirmed' } );
		} );

		it( 'surfaces a stale nonce as a refresh message, without resending', async () => {
			apiFetch.mockRejectedValue(
				response(
					{
						code: 'rest_cookie_invalid_nonce',
						message: 'Cookie check failed',
					},
					false
				)
			);
			const onError = jest.fn();

			await expect(
				initiatePayment( {
					apiPath: '/fair-events/v1/get-tickets',
					data: {},
					suppressNonceRetry: true,
					staleSessionMessage: 'Refresh the page.',
					onError,
				} )
			).rejects.toMatchObject( { code: 'rest_cookie_invalid_nonce' } );

			expect( apiFetch ).toHaveBeenCalledTimes( 1 );
			expect( onError ).toHaveBeenCalledWith(
				'Refresh the page.',
				expect.objectContaining( { code: 'rest_cookie_invalid_nonce' } )
			);
		} );

		it( 'keeps structured REST errors such as quote_changed', async () => {
			apiFetch.mockRejectedValue(
				response(
					{
						code: 'quote_changed',
						message: 'Prices changed',
						data: { quote: {} },
					},
					false
				)
			);
			const onError = jest.fn();

			await expect(
				initiatePayment( {
					apiPath: '/p',
					data: {},
					suppressNonceRetry: true,
					staleSessionMessage: 'Refresh the page.',
					onError,
				} )
			).rejects.toMatchObject( { code: 'quote_changed' } );

			expect( onError ).toHaveBeenCalledWith(
				'Prices changed',
				expect.objectContaining( { data: { quote: {} } } )
			);
		} );

		it( 'passes network failures through unchanged', async () => {
			apiFetch.mockRejectedValue( {
				code: 'fetch_error',
				message: 'Offline',
			} );
			const onError = jest.fn();

			await expect(
				initiatePayment( {
					apiPath: '/p',
					data: {},
					suppressNonceRetry: true,
					onError,
				} )
			).rejects.toMatchObject( { code: 'fetch_error' } );
			expect( onError ).toHaveBeenCalledWith(
				'Offline',
				expect.anything()
			);
		} );
	} );
} );

describe( 'handlePaymentCallback', () => {
	it( 'does nothing when fair_payment_callback is not present', () => {
		setLocationSearch( '?transaction_id=5' );

		handlePaymentCallback( {
			statusPath: '/fair-payments-connector/v1/payments',
			onConfirmed: jest.fn(),
		} );

		expect( apiFetch ).not.toHaveBeenCalled();
	} );

	it( 'does nothing when there is no transaction id', () => {
		setLocationSearch( '?fair_payment_callback=true' );

		handlePaymentCallback( {
			statusPath: '/fair-payments-connector/v1/payments',
			onConfirmed: jest.fn(),
		} );

		expect( apiFetch ).not.toHaveBeenCalled();
	} );

	it( 'polls and calls onConfirmed once lifecycle_status is confirmed', async () => {
		setLocationSearch(
			'?fair_payment_callback=true&transaction_id=5&token=abc'
		);
		apiFetch.mockResolvedValue( { lifecycle_status: 'confirmed' } );
		const onConfirmed = jest.fn();

		handlePaymentCallback( {
			statusPath: '/fair-payments-connector/v1/payments',
			onConfirmed,
			onFailed: jest.fn(),
		} );

		await jest.advanceTimersByTimeAsync( 0 );

		expect( apiFetch ).toHaveBeenCalledWith( {
			path: '/fair-payments-connector/v1/payments/5/status?token=abc',
		} );
		expect( onConfirmed ).toHaveBeenCalledWith( {
			lifecycle_status: 'confirmed',
		} );
	} );

	it( 'polls and calls onFailed once lifecycle_status is failed', async () => {
		setLocationSearch( '?fair_payment_callback=true&transaction_id=5' );
		apiFetch.mockResolvedValue( { lifecycle_status: 'failed' } );
		const onFailed = jest.fn();

		handlePaymentCallback( {
			statusPath: '/fair-payments-connector/v1/payments',
			onFailed,
		} );

		await jest.advanceTimersByTimeAsync( 0 );

		expect( apiFetch ).toHaveBeenCalledWith( {
			path: '/fair-payments-connector/v1/payments/5/status',
		} );
		expect( onFailed ).toHaveBeenCalled();
	} );

	it( 'reschedules while processing and calls onProcessing', async () => {
		setLocationSearch( '?fair_payment_callback=true&transaction_id=5' );
		apiFetch.mockResolvedValue( { lifecycle_status: 'processing' } );
		const onProcessing = jest.fn();

		handlePaymentCallback( {
			statusPath: '/fair-payments-connector/v1/payments',
			onProcessing,
		} );

		await jest.advanceTimersByTimeAsync( 0 );
		expect( onProcessing ).toHaveBeenCalledTimes( 1 );
		expect( apiFetch ).toHaveBeenCalledTimes( 1 );

		await jest.advanceTimersByTimeAsync( 3000 );
		expect( apiFetch ).toHaveBeenCalledTimes( 2 );
	} );

	it( 'sends the given headers on every poll, without a token in the path', async () => {
		setLocationSearch( '?fair_payment_callback=true&transaction_id=5' );
		apiFetch.mockResolvedValue( { lifecycle_status: 'processing' } );
		const headers = { 'X-Fair-Payment-Token': 'abc' };

		handlePaymentCallback( {
			statusPath: '/fair-payments-connector/v1/payments',
			headers,
		} );

		await jest.advanceTimersByTimeAsync( 0 );
		await jest.advanceTimersByTimeAsync( 3000 * 2 );

		expect( apiFetch ).toHaveBeenCalledTimes( 3 );
		apiFetch.mock.calls.forEach( ( [ options ] ) => {
			expect( options ).toEqual( {
				path: '/fair-payments-connector/v1/payments/5/status',
				headers,
			} );
		} );
	} );

	it( 'reports a failed status read through onError', async () => {
		setLocationSearch( '?fair_payment_callback=true&transaction_id=5' );
		const error = { code: 'transaction_not_found' };
		apiFetch.mockRejectedValue( error );
		const onError = jest.fn();
		const onFailed = jest.fn();

		handlePaymentCallback( {
			statusPath: '/fair-payments-connector/v1/payments',
			onError,
			onFailed,
		} );

		await jest.advanceTimersByTimeAsync( 0 );

		expect( onError ).toHaveBeenCalledWith( error );
		expect( onFailed ).not.toHaveBeenCalled();
	} );

	it( 'stops polling after MAX_ATTEMPTS', async () => {
		setLocationSearch( '?fair_payment_callback=true&transaction_id=5' );
		apiFetch.mockResolvedValue( { lifecycle_status: 'processing' } );

		handlePaymentCallback( {
			statusPath: '/fair-payments-connector/v1/payments',
		} );

		await jest.advanceTimersByTimeAsync( 0 );
		await jest.advanceTimersByTimeAsync( 3000 * 12 );

		expect( apiFetch ).toHaveBeenCalledTimes( 10 );
	} );
} );

describe( 'wireRestartButton', () => {
	it( 'is a no-op when button is null', () => {
		expect( () =>
			wireRestartButton( { button: null, form: null } )
		).not.toThrow();
	} );

	it( 'clears callback params, resets the form, and calls onReset', () => {
		setLocationSearch(
			'?fair_payment_callback=true&transaction_id=5&token=abc&post_id=2'
		);
		const replaceState = jest.spyOn( window.history, 'replaceState' );

		const button = document.createElement( 'button' );
		const form = document.createElement( 'form' );
		form.style.display = 'none';
		const reset = jest.spyOn( form, 'reset' );
		const onReset = jest.fn();

		wireRestartButton( { button, form, onReset } );
		button.dispatchEvent( new window.Event( 'click' ) );

		expect( reset ).toHaveBeenCalled();
		expect( form.style.display ).toBe( '' );
		expect( onReset ).toHaveBeenCalled();

		const [ , , url ] = replaceState.mock.calls[ 0 ];
		expect( url ).not.toContain( 'fair_payment_callback' );
		expect( url ).not.toContain( 'transaction_id' );
		expect( url ).not.toContain( 'token' );
		expect( url ).toContain( 'post_id=2' );

		replaceState.mockRestore();
	} );
} );
