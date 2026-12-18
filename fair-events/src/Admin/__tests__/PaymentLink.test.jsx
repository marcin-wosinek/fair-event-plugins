import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import PaymentLink from '../PaymentLink.js';

describe( 'PaymentLink', () => {
	afterEach( () => {
		delete window.fairPaymentsConnector;
		delete window.fairEventsPaymentHistoryData;
	} );

	it.each( [ 'fairPaymentsConnector', 'fairEventsPaymentHistoryData' ] )(
		'links to the Connector only while it is active (%s)',
		( global ) => {
			window[ global ] = { connectorActive: '1' };
			const { rerender } = render(
				<PaymentLink transactionId={ 12 }>#12</PaymentLink>
			);
			expect(
				screen.getByRole( 'link', { name: '#12' } )
			).toHaveAttribute(
				'href',
				'admin.php?page=fair-payments-connector-transaction&transaction_id=12'
			);

			window[ global ] = { connectorActive: '' };
			rerender( <PaymentLink transactionId={ 12 }>#12</PaymentLink> );
			expect( screen.queryByRole( 'link' ) ).not.toBeInTheDocument();
			expect( screen.getByText( '#12' ) ).toBeInTheDocument();
		}
	);
} );
