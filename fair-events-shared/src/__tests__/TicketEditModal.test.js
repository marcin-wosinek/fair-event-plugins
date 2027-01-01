/**
 * @jest-environment jsdom
 *
 * Component tests for the shared ticket editor (#1709), opened from both the
 * List tab and the Audience tab, including its pending, failure and retry
 * behaviour (#1934), and the ticket's holder, purchaser and holder changes
 * (#2133).
 */
import '@testing-library/jest-dom';
import {
	render,
	screen,
	fireEvent,
	waitFor,
	within,
	act,
} from '@testing-library/react';
import apiFetch from '@wordpress/api-fetch';
import { getSettings, setSettings } from '@wordpress/date';
import TicketEditModal, { activityRuleProblem } from '../TicketEditModal.js';

jest.mock( '@wordpress/api-fetch' );

// jsdom has no layout engine; @wordpress/components' Flex uses matchMedia
// for responsive values, which jsdom doesn't implement.
beforeAll( () => {
	window.matchMedia =
		window.matchMedia ||
		function () {
			return {
				matches: false,
				addListener: () => {},
				removeListener: () => {},
			};
		};
} );

// What the server accepts.
const REQUEST_ID = /^[A-Za-z0-9_-]{16,128}$/;

const PATH = '/fair-audience/v1/event-dates/5/tickets/12';

const TYPES = [
	{
		id: 1,
		label: 'Regular',
		current: true,
		capacity: 20,
		remaining: 15,
		activities_enabled: true,
		minimum_activities: 0,
		maximum_activities: 2,
	},
	{
		id: 2,
		label: 'Reduced',
		current: false,
		capacity: 3,
		remaining: 0,
		activities_enabled: true,
		minimum_activities: 0,
		maximum_activities: 1,
	},
	{
		id: 3,
		label: 'Standing',
		current: false,
		capacity: null,
		remaining: null,
		activities_enabled: false,
		minimum_activities: 0,
		maximum_activities: null,
	},
];

function response( ticket = {} ) {
	return {
		ticket: {
			id: 12,
			position: 2,
			reference: 'AE2671B5',
			signup_id: 4,
			ticket_type_id: 1,
			ticket_type_name: 'Regular',
			status: 'confirmed',
			attended_at: null,
			activity_ids: [ 7 ],
			over_capacity_activity_ids: [],
			participant_name: 'Alex Demo',
			editable: true,
			...ticket,
		},
		ticket_types: TYPES,
		activities: [
			{ id: 7, name: 'Pottery', capacity: 2, remaining: 0 },
			{ id: 8, name: 'Dinner', capacity: null, remaining: null },
		],
	};
}

/**
 * Route apiFetch: GET returns the ticket, each PUT takes the next result.
 *
 * @param {Object} data       GET response.
 * @param {Array}  putResults PUT responses in call order; Errors reject.
 */
function mockApi( data = response(), putResults = [ { id: 12 } ] ) {
	const puts = [ ...putResults ];
	apiFetch.mockImplementation( ( { method } ) => {
		if ( method === 'PUT' ) {
			const result = puts.shift();
			return result instanceof Error
				? Promise.reject( result )
				: Promise.resolve( result );
		}
		return Promise.resolve( data );
	} );
}

function puts() {
	return apiFetch.mock.calls
		.map( ( [ args ] ) => args )
		.filter( ( args ) => args.method === 'PUT' );
}

async function renderModal( props = {} ) {
	const onClose = jest.fn();
	const onSaved = jest.fn();
	render(
		<TicketEditModal
			eventDateId={ 5 }
			ticketId={ 12 }
			onClose={ onClose }
			onSaved={ onSaved }
			{ ...props }
		/>
	);
	const modal = await screen.findByRole( 'dialog', {
		name: 'Edit ticket — Alex Demo',
	} );
	return { modal, onClose, onSaved };
}

function capacityError() {
	const error = new Error( 'Reduced would have 4 of 3 places taken.' );
	error.code = 'capacity_exceeded';
	const typeProjection = {
		scope: 'ticket_type',
		id: 2,
		label: 'Reduced',
		taken: 3,
		capacity: 3,
		after: 4,
	};
	error.data = {
		status: 409,
		projection: typeProjection,
		projections: [
			typeProjection,
			{
				scope: 'ticket_option',
				id: 8,
				event_date_id: 5,
				label: 'Dinner',
				taken: 10,
				capacity: 10,
				after: 11,
			},
		],
	};
	return error;
}

afterEach( () => {
	jest.clearAllMocks();
} );

describe( 'TicketEditModal', () => {
	it( 'shows the participant, the ticket label, and its current state', async () => {
		mockApi();
		const { modal } = await renderModal();

		expect( apiFetch ).toHaveBeenCalledWith( { path: PATH } );
		expect(
			within( modal ).getByText( 'Ticket 2 (AE2671B5)' )
		).toBeInTheDocument();
		expect(
			within( modal ).getByText( 'Status: Confirmed' )
		).toBeInTheDocument();
		expect(
			within( modal ).getByRole( 'combobox', { name: 'Ticket type' } )
		).toHaveValue( '1' );
		expect(
			within( modal ).getByRole( 'option', { name: 'Regular (current)' } )
		).toBeInTheDocument();
		expect(
			within( modal ).getByRole( 'option', { name: 'Reduced — Full' } )
		).toBeInTheDocument();
		expect(
			within( modal ).getByRole( 'checkbox', { name: 'Pottery' } )
		).toBeChecked();
		expect(
			within( modal ).getByRole( 'checkbox', { name: 'Dinner' } )
		).not.toBeChecked();
		expect(
			within( modal ).getByRole( 'checkbox', { name: 'Checked in' } )
		).not.toBeChecked();
		expect(
			within( modal ).getByText(
				'The amount paid stays the same: no charge or refund is made for a price difference.'
			)
		).toBeInTheDocument();
		expect(
			within( modal ).getByRole( 'button', { name: 'Save ticket' } )
		).toBeDisabled();
		expect(
			within( modal ).getByText( 'No unsaved changes.' )
		).toBeInTheDocument();
	} );

	it( 'saves the type, activities and check-in in one request', async () => {
		mockApi();
		const { modal, onSaved } = await renderModal();

		fireEvent.change(
			within( modal ).getByRole( 'combobox', { name: 'Ticket type' } ),
			{ target: { value: '2' } }
		);
		fireEvent.click(
			within( modal ).getByRole( 'checkbox', { name: 'Pottery' } )
		);
		fireEvent.click(
			within( modal ).getByRole( 'checkbox', { name: 'Dinner' } )
		);
		fireEvent.click(
			within( modal ).getByRole( 'checkbox', { name: 'Checked in' } )
		);
		fireEvent.click(
			within( modal ).getByRole( 'button', { name: 'Save ticket' } )
		);

		await waitFor( () =>
			expect( onSaved ).toHaveBeenCalledWith( { id: 12 } )
		);
		expect( puts() ).toEqual( [
			{
				path: PATH,
				method: 'PUT',
				data: {
					ticket_type_id: 2,
					activity_ids: [ 8 ],
					attended: true,
					request_id: expect.stringMatching( REQUEST_ID ),
				},
			},
		] );
	} );

	it( 'shows every projected excess and requires a reason before going over capacity', async () => {
		mockApi( response(), [ capacityError(), { id: 12 } ] );
		const { modal, onSaved } = await renderModal();

		fireEvent.change(
			within( modal ).getByRole( 'combobox', { name: 'Ticket type' } ),
			{ target: { value: '2' } }
		);
		fireEvent.click(
			within( modal ).getByRole( 'checkbox', { name: 'Pottery' } )
		);
		fireEvent.click(
			within( modal ).getByRole( 'button', { name: 'Save ticket' } )
		);

		expect(
			await within( modal ).findByText(
				'Reduced would have 4 of 3 places taken.'
			)
		).toBeInTheDocument();
		expect(
			within( modal ).getByText(
				'Dinner would have 11 of 10 places taken.'
			)
		).toBeInTheDocument();
		expect( onSaved ).not.toHaveBeenCalled();
		// The administrator's edits stay in place.
		expect(
			within( modal ).getByRole( 'combobox', { name: 'Ticket type' } )
		).toHaveValue( '2' );

		const override = within( modal ).getByRole( 'button', {
			name: 'Save over capacity',
		} );
		expect( override ).toBeDisabled();
		expect(
			within( modal ).getByText( 'Enter a reason to go over capacity.' )
		).toBeInTheDocument();

		fireEvent.change(
			within( modal ).getByRole( 'textbox', {
				name: 'Reason for going over capacity',
			} ),
			{ target: { value: 'Speaker guest' } }
		);
		fireEvent.click( override );

		await waitFor( () => expect( onSaved ).toHaveBeenCalled() );
		expect( puts()[ 1 ].data ).toEqual( {
			ticket_type_id: 2,
			activity_ids: [],
			override_reason: 'Speaker guest',
			request_id: expect.stringMatching( REQUEST_ID ),
		} );
		// Going over capacity is another edit than the refused one.
		expect( puts()[ 1 ].data.request_id ).not.toBe(
			puts()[ 0 ].data.request_id
		);
	} );

	it( 'keeps the popup open with the edits and an error when saving fails', async () => {
		mockApi( response(), [ new Error( 'Failed to update the ticket.' ) ] );
		const { modal, onSaved, onClose } = await renderModal();

		fireEvent.click(
			within( modal ).getByRole( 'checkbox', { name: 'Dinner' } )
		);
		fireEvent.click(
			within( modal ).getByRole( 'button', { name: 'Save ticket' } )
		);

		expect(
			await within( modal ).findByText( 'Failed to update the ticket.' )
		).toBeInTheDocument();
		expect(
			within( modal ).getByRole( 'checkbox', { name: 'Dinner' } )
		).toBeChecked();
		expect( onSaved ).not.toHaveBeenCalled();
		expect( onClose ).not.toHaveBeenCalled();
	} );

	it( 'sends an edit again under its ID, and another edit under a new one', async () => {
		const refused = new Error( 'This ticket is no longer active.' );
		refused.data = { status: 409 };
		mockApi( response(), [
			new Error( 'The response got lost.' ),
			refused,
			{ id: 12 },
		] );
		const { modal, onSaved } = await renderModal();
		const saveTicket = () =>
			fireEvent.click(
				within( modal ).getByRole( 'button', { name: 'Save ticket' } )
			);
		const retryHint =
			'You can safely try again: changes that were already saved are not repeated.';

		fireEvent.click(
			within( modal ).getByRole( 'checkbox', { name: 'Dinner' } )
		);
		saveTicket();
		expect(
			await within( modal ).findByText( retryHint )
		).toBeInTheDocument();

		// The same edit, now refused for certain.
		saveTicket();
		expect(
			await within( modal ).findByText(
				'This ticket is no longer active.'
			)
		).toBeInTheDocument();
		expect( within( modal ).queryByText( retryHint ) ).toBeNull();

		fireEvent.click(
			within( modal ).getByRole( 'checkbox', { name: 'Checked in' } )
		);
		saveTicket();
		await waitFor( () => expect( onSaved ).toHaveBeenCalled() );

		const [ first, repeated, edited ] = puts().map(
			( { data } ) => data.request_id
		);
		expect( first ).toMatch( REQUEST_ID );
		expect( repeated ).toBe( first );
		expect( edited ).toMatch( REQUEST_ID );
		expect( edited ).not.toBe( first );
	} );

	it( 'blocks dismissal, Cancel, the fields and a second request while saving', async () => {
		mockApi();
		let finish;
		const route = apiFetch.getMockImplementation();
		apiFetch.mockImplementation( ( args ) =>
			args.method === 'PUT'
				? new Promise( ( resolve ) => {
						finish = resolve;
					} )
				: route( args )
		);
		const { modal, onSaved, onClose } = await renderModal();

		fireEvent.click(
			within( modal ).getByRole( 'checkbox', { name: 'Checked in' } )
		);
		const save = within( modal ).getByRole( 'button', {
			name: 'Save ticket',
		} );
		// Both clicks land before React re-renders the popup.
		act( () => {
			save.click();
			save.click();
		} );

		expect( puts() ).toHaveLength( 1 );
		expect( save ).toHaveAttribute( 'aria-disabled', 'true' );
		expect( save ).toHaveClass( 'is-busy' );
		expect(
			within( modal ).getByRole( 'button', { name: 'Cancel' } )
		).toBeDisabled();
		expect(
			within( modal ).getByRole( 'checkbox', { name: 'Checked in' } )
		).toBeDisabled();
		expect(
			within( modal ).getByRole( 'checkbox', { name: 'Dinner' } )
		).toBeDisabled();
		expect(
			within( modal ).getByRole( 'combobox', { name: 'Ticket type' } )
		).toBeDisabled();
		expect(
			within( modal ).queryByRole( 'button', { name: 'Close' } )
		).not.toBeInTheDocument();
		fireEvent.keyDown( modal, { key: 'Escape', code: 'Escape' } );
		expect( onClose ).not.toHaveBeenCalled();

		await act( async () => {
			finish( { id: 12 } );
		} );
		expect( onSaved ).toHaveBeenCalledTimes( 1 );
		expect( puts() ).toHaveLength( 1 );
	} );

	it( 'keeps the edits and the reason after a failed override, shows a fallback and retries', async () => {
		mockApi( response(), [ capacityError(), new Error( '' ), { id: 12 } ] );
		const { modal, onSaved, onClose } = await renderModal();

		fireEvent.change(
			within( modal ).getByRole( 'combobox', { name: 'Ticket type' } ),
			{ target: { value: '2' } }
		);
		fireEvent.click(
			within( modal ).getByRole( 'checkbox', { name: 'Pottery' } )
		);
		fireEvent.click(
			within( modal ).getByRole( 'button', { name: 'Save ticket' } )
		);
		const reason = await within( modal ).findByRole( 'textbox', {
			name: 'Reason for going over capacity',
		} );
		fireEvent.change( reason, { target: { value: 'Speaker guest' } } );
		const override = within( modal ).getByRole( 'button', {
			name: 'Save over capacity',
		} );

		fireEvent.click( override );
		expect(
			await within( modal ).findByText( 'Failed to save the ticket.', {
				selector: '.components-notice__content',
			} )
		).toBeInTheDocument();
		expect(
			within( modal ).getByRole( 'combobox', { name: 'Ticket type' } )
		).toHaveValue( '2' );
		expect(
			within( modal ).getByRole( 'checkbox', { name: 'Pottery' } )
		).not.toBeChecked();
		expect( reason ).toHaveValue( 'Speaker guest' );
		expect( override ).toBeEnabled();
		expect( onClose ).not.toHaveBeenCalled();

		// Retrying clears the stale error and sends the same override.
		fireEvent.click( override );
		expect(
			within( modal ).queryByText( 'Failed to save the ticket.', {
				selector: '.components-notice__content',
			} )
		).not.toBeInTheDocument();
		await waitFor( () => expect( onSaved ).toHaveBeenCalled() );
		expect( puts() ).toHaveLength( 3 );
		expect( puts()[ 2 ].data ).toEqual( puts()[ 1 ].data );
		expect( puts()[ 2 ].data.override_reason ).toBe( 'Speaker guest' );
	} );

	it( 'explains why saving is unavailable when the activities break the chosen type’s rules', async () => {
		mockApi();
		const { modal } = await renderModal();

		fireEvent.change(
			within( modal ).getByRole( 'combobox', { name: 'Ticket type' } ),
			{ target: { value: '3' } }
		);

		expect(
			within( modal ).getByText(
				'The chosen ticket type does not include activities. Clear them to save.'
			)
		).toBeInTheDocument();
		expect(
			within( modal ).getByRole( 'button', { name: 'Save ticket' } )
		).toBeDisabled();
		// Only activities already chosen can still be changed.
		expect(
			within( modal ).getByRole( 'checkbox', { name: 'Dinner' } )
		).toBeDisabled();

		fireEvent.click(
			within( modal ).getByRole( 'checkbox', { name: 'Pottery' } )
		);
		expect(
			within( modal ).getByRole( 'button', { name: 'Save ticket' } )
		).toBeEnabled();
	} );

	it( 'shows a ticket awaiting payment read-only', async () => {
		mockApi(
			response( {
				status: 'pending_payment',
				editable: false,
			} )
		);
		const { modal, onClose } = await renderModal();

		expect(
			within( modal ).getByText( 'Status: Awaiting payment' )
		).toBeInTheDocument();
		expect(
			within( modal ).getByText(
				'This ticket is awaiting payment. It can be edited once the payment is complete.'
			)
		).toBeInTheDocument();
		expect( within( modal ).queryByRole( 'combobox' ) ).toBeNull();
		expect( within( modal ).queryByRole( 'checkbox' ) ).toBeNull();
		expect(
			within( modal ).queryByRole( 'button', { name: 'Save ticket' } )
		).toBeNull();

		fireEvent.click(
			within( modal ).getByText( 'Close', { selector: 'button' } )
		);
		expect( onClose ).toHaveBeenCalled();
	} );

	it( 'shows the answers collected for this ticket', async () => {
		mockApi(
			response( {
				answers: [
					{
						question_key: 'diet',
						question_text: 'Dietary needs?',
						question_type: 'short_text',
						answer_value: 'Vegan',
					},
					{
						question_key: 'sizes',
						question_text: 'T-shirt sizes',
						question_type: 'multiselect',
						answer_value: '["M","L"]',
					},
					{
						question_key: 'cv',
						question_text: 'CV',
						question_type: 'file_upload',
						answer_value: '41',
						file_url: 'https://example.test/cv.pdf',
					},
				],
				answers_need_review: false,
			} )
		);
		const { modal } = await renderModal();

		const section = within( modal )
			.getByRole( 'heading', { name: 'Signup answers' } )
			.closest( 'section' );
		expect( within( section ).getByText( 'Dietary needs?' ) ).toBeVisible();
		expect( within( section ).getByText( 'Vegan' ) ).toBeVisible();
		expect( within( section ).getByText( 'M, L' ) ).toBeVisible();
		expect(
			within( section ).getByRole( 'link', { name: 'View file' } )
		).toHaveAttribute( 'href', 'https://example.test/cv.pdf' );
		expect(
			within( section ).queryByText(
				/attached to this ticket automatically/
			)
		).toBeNull();
	} );

	it( 'flags answers attached automatically for review, also while awaiting payment', async () => {
		mockApi(
			response( {
				status: 'pending_payment',
				editable: false,
				answers: [
					{
						question_key: 'diet',
						question_text: 'Dietary needs?',
						question_type: 'short_text',
						answer_value: 'Vegan',
					},
				],
				answers_need_review: true,
			} )
		);
		const { modal } = await renderModal();

		expect( within( modal ).getByText( 'Vegan' ) ).toBeVisible();
		expect(
			within( modal ).getByText(
				'These answers were collected before answers were recorded per ticket, so they were attached to this ticket automatically. Check that they belong to this attendee.'
			)
		).toBeVisible();
	} );

	it( 'shows no answers section for a ticket without answers', async () => {
		mockApi( response( { answers: [] } ) );
		const { modal } = await renderModal();

		expect(
			within( modal ).queryByRole( 'heading', { name: 'Signup answers' } )
		).toBeNull();
	} );

	it( 'names the holder and the purchaser, and lists holder changes in the site’s timezone', async () => {
		const JANE = {
			participant_id: 10,
			name: 'Jane Doe',
			email: 'jane@example.com',
		};
		const CASEY = {
			participant_id: 20,
			name: 'Casey Companion',
			email: 'casey@example.com',
		};
		const original = getSettings();
		setSettings( {
			...original,
			formats: { ...original.formats, datetime: 'Y-m-d H:i' },
			timezone: { offset: 1, offsetFormatted: '+01:00', string: '' },
		} );
		try {
			mockApi(
				response( {
					purchaser: JANE,
					assignee: CASEY,
					transfers: [
						{
							id: 1,
							transferred_at: '2026-11-08T10:15:00+00:00',
							from: JANE,
							// Anonymized since.
							to: null,
							by: 'Ada Admin',
						},
						{
							id: 2,
							transferred_at: '2026-11-09T08:00:00+00:00',
							from: null,
							to: CASEY,
							by: null,
						},
					],
				} )
			);
			const { modal } = await renderModal();

			const people = modal.querySelector(
				'.fair-events-ticket-edit__people'
			);
			expect( people ).toHaveTextContent(
				'Ticket holderCasey Companion (casey@example.com)'
			);
			expect( people ).toHaveTextContent(
				'Purchased byJane Doe (jane@example.com)'
			);

			const history = within( modal )
				.getByRole( 'heading', { name: 'Holder changes' } )
				.closest( 'section' );
			const items = within( history ).getAllByRole( 'listitem' );
			expect( items.map( ( item ) => item.textContent ) ).toEqual( [
				'2026-11-08 11:15: from Jane Doe (jane@example.com) to Unavailable (deleted or anonymized participant), by Ada Admin',
				'2026-11-09 09:00: from Unavailable (deleted or anonymized participant) to Casey Companion (casey@example.com), by a deleted user',
			] );
		} finally {
			setSettings( original );
		}
	} );

	it( 'shows no holder changes for a ticket never transferred', async () => {
		mockApi( response( { transfers: [] } ) );
		const { modal } = await renderModal();

		expect(
			within( modal ).queryByRole( 'heading', { name: 'Holder changes' } )
		).toBeNull();
	} );

	it( 'closes without saving on Cancel', async () => {
		mockApi();
		const { modal, onClose } = await renderModal();

		fireEvent.click(
			within( modal ).getByRole( 'checkbox', { name: 'Dinner' } )
		);
		fireEvent.click(
			within( modal ).getByRole( 'button', { name: 'Cancel' } )
		);

		expect( onClose ).toHaveBeenCalled();
		expect( puts() ).toEqual( [] );
	} );

	it( 'shows a load failure', async () => {
		apiFetch.mockRejectedValue(
			new Error( 'Ticket not found for this event date.' )
		);
		render(
			<TicketEditModal
				eventDateId={ 5 }
				ticketId={ 12 }
				onClose={ jest.fn() }
				onSaved={ jest.fn() }
			/>
		);

		expect(
			await screen.findByText( 'Ticket not found for this event date.', {
				selector: '.components-notice__content',
			} )
		).toBeInTheDocument();
	} );
} );

describe( 'activityRuleProblem', () => {
	it( 'checks the minimum and maximum of the chosen type', () => {
		const type = {
			activities_enabled: true,
			minimum_activities: 1,
			maximum_activities: 2,
		};
		expect( activityRuleProblem( type, 0 ) ).toBe(
			'Choose at least 1 activity for this ticket type.'
		);
		expect( activityRuleProblem( type, 1 ) ).toBeNull();
		expect( activityRuleProblem( type, 3 ) ).toBe(
			'Choose at most 2 activities for this ticket type.'
		);
		expect( activityRuleProblem( undefined, 5 ) ).toBeNull();
	} );
} );
