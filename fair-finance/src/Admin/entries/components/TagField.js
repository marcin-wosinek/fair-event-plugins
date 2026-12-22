/**
 * WordPress dependencies
 */
import { useRef, useState } from '@wordpress/element';
import { __ } from '@wordpress/i18n';
import { Button, Popover, TextControl } from '@wordpress/components';

/**
 * Internal dependencies
 */
import { filterBySearch } from 'fair-events-shared/src/participant-selection/search.js';

const getSearchFields = ( tag ) => [ tag ];

const TagField = ( { value, tags, onChange } ) => {
	const [ showSuggestions, setShowSuggestions ] = useState( false );
	const inputRef = useRef( null );
	const reopenOnFocus = useRef( true );

	// An empty field suggests nothing, and the current tag is no suggestion.
	const suggestions = value
		? filterBySearch( tags ?? [], value, { getSearchFields } ).filter(
				( tag ) => tag !== value
			)
		: [];

	const closeAndFocusInput = () => {
		setShowSuggestions( false );
		// A focused suggestion disappears with the list; keep focus in the
		// field without reopening the list that just closed.
		reopenOnFocus.current = false;
		inputRef.current?.focus();
		reopenOnFocus.current = true;
	};

	const select = ( tag ) => {
		onChange( tag );
		closeAndFocusInput();
	};

	return (
		// The wrapper only observes focus and Escape from the input and the
		// suggestion buttons inside it; it is not a control itself.
		// eslint-disable-next-line jsx-a11y/no-static-element-interactions
		<div
			className="fair-finance-tag-field"
			// Keep the suggestions open while focus moves between the input
			// and a suggestion, so they can be reached with Tab.
			onBlur={ ( e ) => {
				if ( ! e.currentTarget.contains( e.relatedTarget ) ) {
					setShowSuggestions( false );
				}
			} }
			onKeyDown={ ( e ) => {
				if ( e.key === 'Escape' && showSuggestions ) {
					// Close the list without dismissing the surrounding modal.
					e.stopPropagation();
					closeAndFocusInput();
				}
			} }
		>
			<TextControl
				ref={ inputRef }
				label={ __( 'Tag', 'fair-finance' ) }
				value={ value || '' }
				onChange={ ( v ) => {
					onChange( v );
					setShowSuggestions( true );
				} }
				onFocus={ () => {
					if ( reopenOnFocus.current ) {
						setShowSuggestions( true );
					}
				} }
				placeholder={ __(
					'e.g. venue, catering, travel',
					'fair-finance'
				) }
				autoComplete="off"
				__next40pxDefaultSize
				__nextHasNoMarginBottom
			/>
			{ showSuggestions && suggestions.length > 0 && (
				// Inline and without taking focus, so the suggestions follow
				// the input in the tab order.
				<Popover
					className="fair-finance-tag-field__popover"
					inline
					focusOnMount={ false }
					placement="bottom-start"
					offset={ 4 }
					animate={ false }
				>
					<div className="fair-finance-tag-field__suggestions">
						{ suggestions.map( ( tag ) => (
							<Button
								key={ tag }
								className="fair-finance-tag-field__suggestion"
								__next40pxDefaultSize
								// Keep focus in the input until the click selects;
								// Safari does not focus a clicked button.
								onMouseDown={ ( e ) => e.preventDefault() }
								onClick={ () => select( tag ) }
							>
								{ tag }
							</Button>
						) ) }
					</div>
				</Popover>
			) }
		</div>
	);
};

export default TagField;
