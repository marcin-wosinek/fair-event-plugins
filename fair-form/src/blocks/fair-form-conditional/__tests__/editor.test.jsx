/**
 * @jest-environment jsdom
 */
import '@testing-library/jest-dom';
import { render, screen, waitFor } from '@testing-library/react';

const mockUseSelect = jest.fn();
jest.mock( '@wordpress/data', () => ( {
	useSelect: ( ...args ) => mockUseSelect( ...args ),
} ) );

jest.mock( '@wordpress/api-fetch', () => jest.fn() );
// eslint-disable-next-line import/first
import apiFetch from '@wordpress/api-fetch';

jest.mock( '@wordpress/block-editor', () => ( {
	useBlockProps: ( props ) => props || {},
	useInnerBlocksProps: ( props ) => props || {},
	InspectorControls: ( { children } ) => children,
	InnerBlocks: Object.assign( () => null, {
		Content: () => null,
		ButtonBlockAppender: () => null,
	} ),
} ) );

jest.mock( '@wordpress/components', () => ( {
	PanelBody: ( { children } ) => children,
	SelectControl: ( { label, value, options, onChange } ) => (
		<label>
			{ label }
			<select
				value={ value }
				onChange={ ( e ) => onChange( e.target.value ) }
			>
				{ options.map( ( opt ) => (
					<option key={ opt.value } value={ opt.value }>
						{ opt.label }
					</option>
				) ) }
			</select>
		</label>
	),
	TextControl: ( { label, value, onChange } ) => (
		<label>
			{ label }
			<input
				value={ value }
				onChange={ ( e ) => onChange( e.target.value ) }
			/>
		</label>
	),
	Notice: ( { status, children } ) => (
		<div data-status={ status }>{ children }</div>
	),
	Button: ( { children, onClick } ) => (
		<button onClick={ onClick }>{ children }</button>
	),
	Spinner: () => null,
	CheckboxControl: ( { label, checked, onChange } ) => (
		<label>
			<input
				type="checkbox"
				checked={ checked }
				onChange={ ( e ) => onChange( e.target.checked ) }
			/>
			{ label }
		</label>
	),
} ) );

let capturedSettings;
jest.mock( '@wordpress/blocks', () => ( {
	registerBlockType: ( name, settings ) => {
		// The legacy fair-audience alias is registered too; keep the
		// canonical block's settings.
		if ( name.startsWith( 'fair-form/' ) ) {
			capturedSettings = settings;
		}
	},
} ) );

/**
 * Wire up mockUseSelect so the real formParentId-resolution logic in
 * editor.js runs against a small fake block tree: a Conditional Section
 * (clientId) nested one level inside a form-like block.
 *
 * @param {Object|null} formBlock Fake parent block ({ name, attributes }), or
 *                                null for a standalone Conditional Section.
 */
function mockFormParent( formBlock ) {
	mockUseSelect.mockImplementation( ( callback ) =>
		callback( ( store ) => {
			if ( store !== 'core/block-editor' ) {
				return {};
			}
			return {
				getBlockParents: () => ( formBlock ? [ 'form-1' ] : [] ),
				getBlock: ( id ) => ( id === 'form-1' ? formBlock : undefined ),
				getBlocks: () => [],
			};
		} )
	);
}

/**
 * Like mockFormParent(), with the form's question blocks.
 *
 * @param {Array} blocks Fake question blocks inside the Fair Form.
 */
function mockFormQuestions( blocks ) {
	mockUseSelect.mockImplementation( ( callback ) =>
		callback( ( store ) => {
			if ( store !== 'core/block-editor' ) {
				return {};
			}
			return {
				getBlockParents: () => [ 'form-1' ],
				getBlock: ( id ) =>
					id === 'form-1'
						? { name: 'fair-form/fair-form', attributes: {} }
						: undefined,
				getBlocks: () => blocks,
			};
		} )
	);
}

const categoryQuestion = {
	name: 'fair-form/fair-form-select-one',
	attributes: {
		questionKey: 'workshop',
		questionText: 'Workshop',
		optionSource: 'categoryChildren',
		parentCategoryId: 10,
	},
	innerBlocks: [
		{
			name: 'fair-form/fair-form-option',
			attributes: { value: 'Typed, hidden' },
		},
	],
};

const categoriesResponse = {
	headers: { get: () => '1' },
	json: async () => [
		{ id: 10, name: 'Workshops', parent: 0 },
		{ id: 11, name: 'Juggling', parent: 10 },
		{ id: 12, name: 'Aerial', parent: 10 },
	],
};

describe( 'Fair Form Conditional Edit', () => {
	let Edit;

	beforeAll( () => {
		require( '../editor.js' );
		Edit = capturedSettings.edit;
	} );

	beforeEach( () => {
		apiFetch.mockReset();
	} );

	afterEach( () => {
		delete window.fairEventsSignupBlock;
	} );

	const baseAttributes = {
		conditionSource: 'question',
		conditionQuestionKey: '',
		conditionOperator: 'equals',
		conditionValue: '',
		conditionOptionShortName: '',
		conditionTicketTypeIds: [],
	};

	const renderEdit = ( attributes = {}, setAttributes = () => {} ) =>
		render(
			<Edit
				attributes={ { ...baseAttributes, ...attributes } }
				setAttributes={ setAttributes }
				clientId="conditional-1"
			/>
		);

	it( 'offers "Ticket type" as a condition source when nested in an Event Signup connected via the block attribute', async () => {
		mockFormParent( {
			name: 'fair-events/event-signup',
			attributes: { eventDateId: 42 },
		} );
		apiFetch.mockResolvedValue( { ticket_types: [] } );
		renderEdit();

		const select = screen.getByLabelText( 'Condition source' );
		expect(
			Array.from( select.querySelectorAll( 'option' ) ).map(
				( o ) => o.value
			)
		).toEqual( [ 'question', 'eventOption', 'ticketType' ] );

		await waitFor( () => expect( apiFetch ).toHaveBeenCalled() );
	} );

	it( 'offers "Ticket type" resolving the event date from the post context global (the common case, since the block attribute itself is normally 0)', async () => {
		window.fairEventsSignupBlock = { postEventDateId: 42 };
		mockFormParent( {
			name: 'fair-events/event-signup',
			attributes: { eventDateId: 0 },
		} );
		apiFetch.mockResolvedValue( { ticket_types: [] } );
		renderEdit();

		const select = screen.getByLabelText( 'Condition source' );
		expect(
			Array.from( select.querySelectorAll( 'option' ) ).map(
				( o ) => o.value
			)
		).toEqual( [ 'question', 'eventOption', 'ticketType' ] );

		await waitFor( () =>
			expect( apiFetch ).toHaveBeenCalledWith( {
				path: '/fair-events/v1/event-dates/42/tickets',
			} )
		);
	} );

	it( 'does not offer "Ticket type" when standalone (not inside a signup form)', () => {
		mockFormParent( null );
		renderEdit();

		expect(
			screen.queryByLabelText( 'Condition source' )
		).not.toBeInTheDocument();
	} );

	it( 'does not offer "Ticket type" when inside an unconnected Event Signup (no attribute, no resolved post event date)', () => {
		mockFormParent( {
			name: 'fair-events/event-signup',
			attributes: { eventDateId: 0 },
		} );
		renderEdit();

		const select = screen.getByLabelText( 'Condition source' );
		expect(
			Array.from( select.querySelectorAll( 'option' ) ).map(
				( o ) => o.value
			)
		).toEqual( [ 'question', 'eventOption' ] );
	} );

	it( 'does not offer "Ticket type" when inside the legacy Event Signup', () => {
		mockFormParent( {
			name: 'fair-audience/event-signup',
			attributes: {},
		} );
		renderEdit();

		const select = screen.getByLabelText( 'Condition source' );
		expect(
			Array.from( select.querySelectorAll( 'option' ) ).map(
				( o ) => o.value
			)
		).toEqual( [ 'question', 'eventOption' ] );
	} );

	it( 'offers only question conditions over the shared questions inside Fair Events site-wide signup blocks', () => {
		mockUseSelect.mockImplementation( ( callback ) =>
			callback( ( store ) =>
				store === 'core/block-editor'
					? {
							getBlockParents: () => [ 'shared-1' ],
							getBlock: ( id ) =>
								id === 'shared-1'
									? {
											name: 'fair-events/shared-signup-blocks',
											attributes: {},
										}
									: undefined,
							getBlocks: () => [
								{
									name: 'fair-form/fair-form-phone',
									attributes: {
										questionKey: 'phone',
										questionText: 'Phone',
									},
									innerBlocks: [],
								},
							],
						}
					: {}
			)
		);
		renderEdit();

		expect(
			screen.queryByLabelText( 'Condition source' )
		).not.toBeInTheDocument();
		const question = screen.getByLabelText( 'Show when question' );
		expect(
			Array.from( question.querySelectorAll( 'option' ) ).map(
				( o ) => o.value
			)
		).toContain( 'phone' );
		expect( apiFetch ).not.toHaveBeenCalled();
	} );

	it( 'renders fetched ticket types as checkboxes and toggles conditionTicketTypeIds', async () => {
		mockFormParent( {
			name: 'fair-events/event-signup',
			attributes: { eventDateId: 42 },
		} );
		apiFetch.mockResolvedValue( {
			ticket_types: [
				{ id: 1, name: 'Adult' },
				{ id: 2, name: 'Child' },
			],
		} );
		const setAttributes = jest.fn();
		renderEdit( { conditionSource: 'ticketType' }, setAttributes );

		await waitFor( () =>
			expect( apiFetch ).toHaveBeenCalledWith( {
				path: '/fair-events/v1/event-dates/42/tickets',
			} )
		);

		const adultCheckbox = await screen.findByLabelText( 'Adult' );
		expect( adultCheckbox ).not.toBeChecked();

		adultCheckbox.click();
		expect( setAttributes ).toHaveBeenCalledWith( {
			conditionTicketTypeIds: [ 1 ],
		} );
	} );

	it( 'removes stale ticket types while preserving valid IDs in their stored order', async () => {
		mockFormParent( {
			name: 'fair-events/event-signup',
			attributes: { eventDateId: 42 },
		} );
		apiFetch.mockResolvedValue( {
			ticket_types: [
				{ id: 1, name: 'Adult' },
				{ id: 2, name: 'Child' },
			],
		} );
		const setAttributes = jest.fn();
		renderEdit(
			{
				conditionSource: 'ticketType',
				conditionTicketTypeIds: [ 2, 999, 1 ],
			},
			setAttributes
		);

		await waitFor( () =>
			expect( setAttributes ).toHaveBeenCalledWith( {
				conditionTicketTypeIds: [ 2, 1 ],
			} )
		);
		expect(
			screen.getByText( /Child, Adult is selected/ )
		).toBeInTheDocument();
	} );

	it( 'clears an entirely stale selection and displays no condition', async () => {
		mockFormParent( {
			name: 'fair-events/event-signup',
			attributes: { eventDateId: 42 },
		} );
		apiFetch.mockResolvedValue( {
			ticket_types: [ { id: 1, name: 'Adult' } ],
		} );
		const setAttributes = jest.fn();
		renderEdit(
			{
				conditionSource: 'ticketType',
				conditionTicketTypeIds: [ 999 ],
			},
			setAttributes
		);

		await waitFor( () =>
			expect( setAttributes ).toHaveBeenCalledWith( {
				conditionTicketTypeIds: [],
			} )
		);
		expect( screen.getByText( 'No condition set' ) ).toBeInTheDocument();
		expect(
			screen.getByText( 'No condition set' ).closest( 'div' )
		).toHaveClass( 'fair-form-conditional-editor--unconfigured' );
	} );

	it( 'leaves configured ticket types unchanged when loading fails', async () => {
		mockFormParent( {
			name: 'fair-events/event-signup',
			attributes: { eventDateId: 42 },
		} );
		apiFetch.mockRejectedValue( new Error( 'Request failed' ) );
		const setAttributes = jest.fn();
		renderEdit(
			{
				conditionSource: 'ticketType',
				conditionTicketTypeIds: [ 999 ],
			},
			setAttributes
		);

		await waitFor( () => expect( apiFetch ).toHaveBeenCalled() );
		await waitFor( () => expect( setAttributes ).not.toHaveBeenCalled() );
		expect( screen.getByText( /999 is selected/ ) ).toBeInTheDocument();
	} );

	it( 'does not update an already-valid selection', async () => {
		mockFormParent( {
			name: 'fair-events/event-signup',
			attributes: { eventDateId: 42 },
		} );
		apiFetch.mockResolvedValue( {
			ticket_types: [ { id: 1, name: 'Adult' } ],
		} );
		const setAttributes = jest.fn();
		renderEdit(
			{
				conditionSource: 'ticketType',
				conditionTicketTypeIds: [ 1 ],
			},
			setAttributes
		);

		await screen.findByLabelText( 'Adult' );
		expect( setAttributes ).not.toHaveBeenCalled();
	} );

	it( 'does not repeat cleanup after receiving the cleaned attributes', async () => {
		mockFormParent( {
			name: 'fair-events/event-signup',
			attributes: { eventDateId: 42 },
		} );
		apiFetch.mockResolvedValue( {
			ticket_types: [ { id: 1, name: 'Adult' } ],
		} );
		const setAttributes = jest.fn();
		const { rerender } = renderEdit(
			{
				conditionSource: 'ticketType',
				conditionTicketTypeIds: [ 1, 999 ],
			},
			setAttributes
		);

		await waitFor( () =>
			expect( setAttributes ).toHaveBeenCalledTimes( 1 )
		);
		rerender(
			<Edit
				attributes={ {
					...baseAttributes,
					conditionSource: 'ticketType',
					conditionTicketTypeIds: [ 1 ],
				} }
				setAttributes={ setAttributes }
				clientId="conditional-1"
			/>
		);

		await screen.findByLabelText( 'Adult' );
		expect( setAttributes ).toHaveBeenCalledTimes( 1 );
	} );

	describe( 'category-backed questions (#1999)', () => {
		const valueOptions = () =>
			Array.from(
				screen.getByLabelText( 'Value' ).querySelectorAll( 'option' )
			).map( ( o ) => o.textContent );

		it( 'offers the categories in scope as condition values', async () => {
			mockFormQuestions( [ categoryQuestion ] );
			apiFetch.mockResolvedValue( categoriesResponse );
			renderEdit( { conditionQuestionKey: 'workshop' } );

			await waitFor( () =>
				expect( valueOptions() ).toEqual( [
					'— Select a value —',
					'Aerial',
					'Juggling',
				] )
			);
			expect( apiFetch.mock.calls[ 0 ][ 0 ].path ).toMatch(
				/^\/wp\/v2\/categories\?/
			);
		} );

		it( 'keeps and flags a saved value that is no longer a category', async () => {
			mockFormQuestions( [ categoryQuestion ] );
			apiFetch.mockResolvedValue( categoriesResponse );
			const setAttributes = jest.fn();
			renderEdit(
				{
					conditionQuestionKey: 'workshop',
					conditionValue: 'Clowning',
				},
				setAttributes
			);

			await waitFor( () =>
				expect( valueOptions() ).toContain(
					'Clowning (no longer a choice)'
				)
			);
			expect( screen.getByLabelText( 'Value' ) ).toHaveValue(
				'Clowning'
			);
			expect(
				screen.getByText( /is no longer one of this question/ )
			).toBeInTheDocument();
			expect( setAttributes ).not.toHaveBeenCalled();
		} );

		it( 'keeps the saved value editable when categories fail to load', async () => {
			mockFormQuestions( [ categoryQuestion ] );
			apiFetch.mockRejectedValue( new Error( 'offline' ) );
			renderEdit( {
				conditionQuestionKey: 'workshop',
				conditionValue: 'Juggling',
			} );

			await screen.findByRole( 'button', { name: 'Try again' } );
			expect( screen.getByLabelText( 'Value' ) ).toHaveValue(
				'Juggling'
			);
		} );

		it( 'still uses typed options for manual questions without loading categories', () => {
			mockFormQuestions( [
				{
					...categoryQuestion,
					attributes: {
						...categoryQuestion.attributes,
						optionSource: 'manual',
					},
				},
			] );
			renderEdit( { conditionQuestionKey: 'workshop' } );

			expect( valueOptions() ).toEqual( [
				'— Select a value —',
				'Typed, hidden',
			] );
			expect( apiFetch ).not.toHaveBeenCalled();
		} );
	} );
} );
