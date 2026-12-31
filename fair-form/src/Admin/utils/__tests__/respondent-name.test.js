import { respondentName } from '../respondent-name.js';

describe( 'respondentName', () => {
	it( 'uses the name, then the email, then a dash', () => {
		const email = 'ana@example.test';
		expect(
			respondentName( {
				participant_name: 'Ana Demo',
				participant_email: email,
			} )
		).toBe( 'Ana Demo' );
		expect(
			respondentName( { participant_name: '', participant_email: email } )
		).toBe( email );
		expect(
			respondentName( { participant_name: '', participant_email: '' } )
		).toBe( '—' );
	} );
} );
