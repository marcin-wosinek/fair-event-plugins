/**
 * WordPress dependencies
 */
import { useState, useEffect } from '@wordpress/element';
import { __ } from '@wordpress/i18n';
import apiFetch from '@wordpress/api-fetch';
import {
	Modal,
	SearchControl,
	Button,
	Notice,
	Spinner,
	FlexBlock,
	__experimentalVStack as VStack,
	__experimentalHStack as HStack,
} from '@wordpress/components';
import { formatDateOnly } from 'fair-events-shared/src/dateTime.js';

const MatchModal = ( { entry, onMatch, onCancel } ) => {
	const [ transactions, setTransactions ] = useState( [] );
	const [ loading, setLoading ] = useState( true );
	const [ matching, setMatching ] = useState( false );
	const [ error, setError ] = useState( null );
	const [ searchTerm, setSearchTerm ] = useState( '' );

	useEffect( () => {
		loadTransactions();
	}, [ entry ] );

	const loadTransactions = async () => {
		setLoading( true );
		setError( null );

		try {
			// Search for transactions matching the entry amount
			const params = new URLSearchParams();
			if ( entry.amount ) {
				params.append( 'amount', entry.amount );
			}

			const data = await apiFetch( {
				path: `/fair-finance/v1/transactions/search?${ params.toString() }`,
			} );
			setTransactions( data );
		} catch ( err ) {
			setError(
				err.message ||
					__( 'Failed to load transactions.', 'fair-finance' )
			);
		} finally {
			setLoading( false );
		}
	};

	const handleSearch = async () => {
		setLoading( true );
		setError( null );

		try {
			const params = new URLSearchParams();
			if ( searchTerm ) {
				params.append( 'search', searchTerm );
			}
			if ( entry.amount ) {
				params.append( 'amount', entry.amount );
			}

			const data = await apiFetch( {
				path: `/fair-finance/v1/transactions/search?${ params.toString() }`,
			} );
			setTransactions( data );
		} catch ( err ) {
			setError(
				err.message ||
					__( 'Failed to search transactions.', 'fair-finance' )
			);
		} finally {
			setLoading( false );
		}
	};

	const handleMatch = async ( transactionId ) => {
		setMatching( true );
		setError( null );

		try {
			await apiFetch( {
				path: `/fair-finance/v1/financial-entries/${ entry.id }/match`,
				method: 'POST',
				data: {
					transaction_id: transactionId,
					transaction_ids: [ transactionId ],
				},
			} );
			onMatch();
		} catch ( err ) {
			setError(
				err.message ||
					__( 'Failed to match transaction.', 'fair-finance' )
			);
			setMatching( false );
		}
	};

	const formatAmount = ( amount, currency = 'EUR' ) => {
		return new Intl.NumberFormat( 'en-US', {
			style: 'currency',
			currency,
		} ).format( amount );
	};

	return (
		<Modal
			title={ __( 'Match to Transaction', 'fair-finance' ) }
			onRequestClose={ onCancel }
			className="fair-finance-entry-dialog"
			style={ { maxWidth: '640px', width: '100%' } }
		>
			<VStack spacing={ 4 }>
				<div
					style={ {
						background: '#f0f0f1',
						padding: '12px',
						borderRadius: '4px',
					} }
				>
					<p style={ { margin: 0 } }>
						<strong>{ __( 'Entry:', 'fair-finance' ) }</strong>{ ' ' }
						{ formatAmount( entry.amount ) } ({ entry.entry_type })
						- { entry.entry_date }
						{ entry.description && ` - ${ entry.description }` }
					</p>
				</div>

				<HStack alignment="bottom">
					<FlexBlock>
						<SearchControl
							label={ __( 'Search', 'fair-finance' ) }
							hideLabelFromVision={ false }
							value={ searchTerm }
							onChange={ setSearchTerm }
							placeholder={ __(
								'Search by description or Mollie ID...',
								'fair-finance'
							) }
						/>
					</FlexBlock>
					<Button
						variant="secondary"
						onClick={ handleSearch }
						disabled={ loading }
						__next40pxDefaultSize
					>
						{ __( 'Search', 'fair-finance' ) }
					</Button>
				</HStack>

				{ error && (
					<Notice status="error" isDismissible={ false }>
						{ error }
					</Notice>
				) }

				{ loading && (
					<div style={ { textAlign: 'center', padding: '20px' } }>
						<Spinner />
						<p>
							{ __( 'Loading transactions...', 'fair-finance' ) }
						</p>
					</div>
				) }

				{ ! loading && transactions.length === 0 && (
					<div style={ { textAlign: 'center', padding: '20px' } }>
						<p>
							{ __(
								'No matching transactions found. Try adjusting your search.',
								'fair-finance'
							) }
						</p>
					</div>
				) }

				{ ! loading && transactions.length > 0 && (
					<table
						className="wp-list-table widefat fixed striped"
						style={ { marginTop: 0 } }
					>
						<thead>
							<tr>
								<th>{ __( 'Date', 'fair-finance' ) }</th>
								<th>{ __( 'Amount', 'fair-finance' ) }</th>
								<th>{ __( 'Description', 'fair-finance' ) }</th>
								<th>{ __( 'Mollie ID', 'fair-finance' ) }</th>
								<th style={ { width: '100px' } }>
									{ __( 'Action', 'fair-finance' ) }
								</th>
							</tr>
						</thead>
						<tbody>
							{ transactions.map( ( transaction ) => (
								<tr key={ transaction.id }>
									<td>
										{ formatDateOnly(
											transaction.created_at,
											'numeric'
										) }
									</td>
									<td>
										{ formatAmount(
											transaction.amount,
											transaction.currency
										) }
									</td>
									<td>
										{ transaction.description || (
											<em>
												{ __(
													'No description',
													'fair-finance'
												) }
											</em>
										) }
									</td>
									<td>
										<code style={ { fontSize: '11px' } }>
											{ transaction.mollie_payment_id }
										</code>
									</td>
									<td>
										<Button
											variant="primary"
											size="small"
											onClick={ () =>
												handleMatch( transaction.id )
											}
											disabled={ matching }
											isBusy={ matching }
										>
											{ __( 'Match', 'fair-finance' ) }
										</Button>
									</td>
								</tr>
							) ) }
						</tbody>
					</table>
				) }

				<HStack justify="flex-end">
					<Button
						variant="tertiary"
						onClick={ onCancel }
						disabled={ matching }
					>
						{ __( 'Cancel', 'fair-finance' ) }
					</Button>
				</HStack>
			</VStack>
		</Modal>
	);
};

export default MatchModal;
