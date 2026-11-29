import { reasonLabel } from '../historyFormat.js';

test( 'a sales summary skipped for having no sales gives the reason', () => {
	expect( reasonLabel( 'no_sales' ) ).toBe(
		'There were no sales in the period.'
	);
} );
