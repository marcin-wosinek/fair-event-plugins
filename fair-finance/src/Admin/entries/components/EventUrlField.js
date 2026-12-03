/**
 * WordPress dependencies
 */
import { __ } from '@wordpress/i18n';
import { decodeEntityText } from 'fair-events-shared/src/event-utils.js';
import {
	TextControl,
	Button,
	Spinner,
	__experimentalHStack as HStack,
} from '@wordpress/components';

/**
 * Internal dependencies
 */
import useEventLinkLookup from './useEventLinkLookup.js';

const EventUrlField = ( { value, onChange } ) => {
	const {
		searchTerm,
		setSearchTerm,
		results,
		isSearching,
		hasTypedUrl,
		applyTypedUrl,
		clear,
		getResultProps,
	} = useEventLinkLookup( onChange );

	if ( value ) {
		return (
			<div>
				<div style={ { marginBottom: '4px', fontWeight: '600' } }>
					{ __( 'Link', 'fair-finance' ) }
				</div>
				<HStack spacing={ 2 }>
					<a
						href={ value }
						target="_blank"
						rel="noopener noreferrer"
						style={ { wordBreak: 'break-all' } }
					>
						{ value }
					</a>
					<Button
						variant="tertiary"
						size="small"
						isDestructive
						onClick={ clear }
					>
						{ __( 'Clear', 'fair-finance' ) }
					</Button>
				</HStack>
			</div>
		);
	}

	return (
		<div>
			<div style={ { marginBottom: '4px', fontWeight: '600' } }>
				{ __( 'Link', 'fair-finance' ) }
			</div>
			<TextControl
				value={ searchTerm }
				onChange={ setSearchTerm }
				placeholder={ __(
					'Search events or paste a URL...',
					'fair-finance'
				) }
				autoComplete="off"
			/>
			{ hasTypedUrl && (
				<Button
					variant="primary"
					size="small"
					style={ { marginBottom: '8px' } }
					onClick={ applyTypedUrl }
				>
					{ __( 'Use this URL', 'fair-finance' ) }
				</Button>
			) }
			{ isSearching && <Spinner /> }
			{ results.length > 0 && (
				<div
					style={ {
						border: '1px solid #ddd',
						borderRadius: '4px',
						maxHeight: '200px',
						overflowY: 'auto',
					} }
				>
					{ results.map( ( event ) => (
						<div
							key={ event.id }
							style={ {
								padding: '8px 12px',
								cursor: 'pointer',
								borderBottom: '1px solid #eee',
							} }
							{ ...getResultProps( event ) }
						>
							<strong>{ decodeEntityText( event.title ) }</strong>
							<div
								style={ {
									fontSize: '12px',
									color: '#666',
								} }
							>
								{ event.start_date }
							</div>
						</div>
					) ) }
				</div>
			) }
		</div>
	);
};

export default EventUrlField;
