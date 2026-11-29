/**
 * @jest-environment jsdom
 */
import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import AllocationProposal from '../AllocationProposal.js';

const proposal = {
	status: 'proposed',
	supported: true,
	method: 'transaction_net_adjustments',
	reason: 'Each refund includes its Mollie refund fee of 0.25 EUR.',
	rows: [
		{
			kind: 'transaction',
			amount: '23.93',
			description: 'Workshop ticket',
			movement_key: 'payment#1',
		},
		{
			kind: 'transaction',
			amount: '-40.25',
			fee: '-0.25',
			description: 'Refund: Workshop ticket',
			movement_key: 'refund#1',
		},
	],
};

test( 'shows the explanation and the fee included in a refund allocation', () => {
	render( <AllocationProposal allocation={ proposal } currency="EUR" /> );
	// The Notice also announces its text through the a11y live region.
	expect(
		screen.getAllByText(
			'Each refund includes its Mollie refund fee of 0.25 EUR.'
		).length
	).toBeGreaterThan( 0 );
	expect( screen.getByText( '-40.25 EUR' ) ).toBeInTheDocument();
	expect(
		screen.getByText( 'Includes Mollie fees of -0.25 EUR' )
	).toBeInTheDocument();
	// A payment's net amount carries no separate fee note.
	expect( screen.getAllByText( /Includes Mollie fees/ ) ).toHaveLength( 1 );
} );
