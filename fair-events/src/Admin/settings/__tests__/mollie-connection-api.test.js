/**
 * Helpers of the Mollie connection settings (#2741).
 */
import {
	noticeStatusFor,
	readAuthorizationReturn,
	withoutAuthorizationReturn,
} from '../mollie-connection-api.js';

describe( 'noticeStatusFor', () => {
	it( 'treats a cancelled authorization as information', () => {
		expect(
			noticeStatusFor( { code: 'mollie_authorization_cancelled' } )
		).toBe( 'info' );
	} );

	it( 'treats failures worth retrying as warnings', () => {
		for ( const code of [
			'mollie_unavailable',
			'mollie_refresh_busy',
			'mollie_credentials_unavailable',
		] ) {
			expect( noticeStatusFor( { code } ) ).toBe( 'warning' );
		}
	} );

	it( 'treats anything else as an error', () => {
		expect( noticeStatusFor( { code: 'mollie_reconnect_required' } ) ).toBe(
			'error'
		);
		expect( noticeStatusFor( undefined ) ).toBe( 'error' );
	} );
} );

describe( 'authorization return', () => {
	it( 'reads a handoff or an error with the state', () => {
		expect(
			readAuthorizationReturn( '?page=x&state=s1&mollie_handoff=h1' )
		).toEqual( { state: 's1', handoff: 'h1', error: '' } );
		expect(
			readAuthorizationReturn( '?state=s1&error=access_denied' )
		).toEqual( { state: 's1', handoff: '', error: 'access_denied' } );
	} );

	it( 'ignores a page without a return', () => {
		expect( readAuthorizationReturn( '?page=x&tab=payments' ) ).toBeNull();
		expect( readAuthorizationReturn( '?mollie_handoff=h1' ) ).toBeNull();
	} );

	it( 'removes the single-use parameters from the URL', () => {
		expect(
			withoutAuthorizationReturn(
				'https://example.test/wp-admin/admin.php?page=fair-events-settings&tab=payments&state=s&mollie_handoff=h&error=e&error_description=d'
			)
		).toBe(
			'https://example.test/wp-admin/admin.php?page=fair-events-settings&tab=payments'
		);
	} );
} );
