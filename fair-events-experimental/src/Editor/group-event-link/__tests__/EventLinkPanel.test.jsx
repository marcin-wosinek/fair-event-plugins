import { render, screen, fireEvent, within } from '@testing-library/react';
import '@testing-library/jest-dom';

import EventLinkPanel, { indicatorText } from '../EventLinkPanel.js';
import { buildTargets, linkStatus } from '../targets.js';
import { ATTRIBUTE, linkKey } from '../claims.js';

const config = {
	enabled: true,
	eventId: 7,
	teamAvailable: true,
	schedule: [
		{ id: 3, label: 'Opening workshop' },
		{ id: 4, label: 'Evening social' },
	],
	team: [ { id: 3, label: 'Ana Example' } ],
};
const targets = buildTargets( config );

function renderPanel( {
	link = null,
	claimant = null,
	takenKeys = new Set(),
	findOtherLinkedBy = () => null,
	panelConfig = config,
	panelTargets = targets,
} = {} ) {
	const setAttributes = jest.fn();
	const status = linkStatus( link, panelTargets, claimant, 'me' );
	render(
		<EventLinkPanel
			clientId="me"
			link={ link }
			config={ panelConfig }
			targets={ panelTargets }
			status={ status }
			takenKeys={ takenKeys }
			findOtherLinkedBy={ findOtherLinkedBy }
			setAttributes={ setAttributes }
		/>
	);
	return { setAttributes, status };
}

// Notice text is mirrored in the a11y-speak region, so read the notices.
const notices = () =>
	Array.from(
		document.querySelectorAll( '.components-notice__content' ),
		( node ) => node.textContent
	).join( '\n' );

const picker = () => screen.getByRole( 'combobox', { name: 'Linked to' } );
const optionLabels = () =>
	within( picker() )
		.getAllByRole( 'option' )
		.filter( ( option ) => ! option.disabled && option.value )
		.map( ( option ) => option.textContent );

describe( 'EventLinkPanel', () => {
	it( 'links a schedule item with the event ID', () => {
		const { setAttributes } = renderPanel();
		expect( optionLabels() ).toEqual( [
			'Opening workshop',
			'Evening social',
			'Ana Example',
		] );
		fireEvent.change( picker(), { target: { value: 'schedule:4' } } );
		expect( setAttributes ).toHaveBeenCalledWith( {
			[ ATTRIBUTE ]: { eventId: 7, type: 'schedule', id: 4 },
		} );
	} );

	it( 'hides targets other Groups link, but keeps its own', () => {
		renderPanel( {
			link: { eventId: 7, type: 'schedule', id: 3 },
			takenKeys: new Set( [
				linkKey( { eventId: 7, type: 'schedule', id: 4 } ),
			] ),
		} );
		expect( optionLabels() ).toEqual( [
			'Opening workshop',
			'Ana Example',
		] );
		expect( picker() ).toHaveValue( 'schedule:3' );
	} );

	it( 'refuses a target another Group took meanwhile', () => {
		const { setAttributes } = renderPanel( {
			findOtherLinkedBy: () => 'other',
		} );
		fireEvent.change( picker(), { target: { value: 'team:3' } } );
		expect( setAttributes ).not.toHaveBeenCalled();
		expect( notices() ).toContain(
			'Ana Example is already linked from another group in this article. Choose something else or remove that link first.'
		);
	} );

	describe( 'public team association', () => {
		const toggle = () =>
			screen.queryByRole( 'checkbox', {
				name: 'Show this link in public campaign facts',
			} );

		it( 'starts off for a team member link saved without it', () => {
			renderPanel( { link: { eventId: 7, type: 'team', id: 3 } } );
			expect( toggle() ).not.toBeChecked();
			expect(
				screen.getByText( /say that this group is about Ana Example/ )
			).toBeInTheDocument();
		} );

		it( 'is stored on the link when turned on, and removed when off', () => {
			const { setAttributes } = renderPanel( {
				link: { eventId: 7, type: 'team', id: 3 },
			} );
			fireEvent.click( toggle() );
			expect( setAttributes ).toHaveBeenLastCalledWith( {
				[ ATTRIBUTE ]: {
					eventId: 7,
					type: 'team',
					id: 3,
					publicAssociation: true,
				},
			} );
		} );

		it( 'turns off without keeping the permission', () => {
			const { setAttributes } = renderPanel( {
				link: {
					eventId: 7,
					type: 'team',
					id: 3,
					publicAssociation: true,
				},
			} );
			expect( toggle() ).toBeChecked();
			fireEvent.click( toggle() );
			expect( setAttributes ).toHaveBeenLastCalledWith( {
				[ ATTRIBUTE ]: { eventId: 7, type: 'team', id: 3 },
			} );
		} );

		it( 'is cleared when the Group is relinked to another target', () => {
			const { setAttributes } = renderPanel( {
				link: {
					eventId: 7,
					type: 'team',
					id: 3,
					publicAssociation: true,
				},
			} );
			fireEvent.change( picker(), { target: { value: 'schedule:3' } } );
			expect( setAttributes ).toHaveBeenLastCalledWith( {
				[ ATTRIBUTE ]: { eventId: 7, type: 'schedule', id: 3 },
			} );
		} );

		it( 'is not offered for schedule items', () => {
			renderPanel( { link: { eventId: 7, type: 'schedule', id: 3 } } );
			expect( toggle() ).not.toBeInTheDocument();
		} );

		it( 'is not offered for a member no longer on the event', () => {
			renderPanel( { link: { eventId: 7, type: 'team', id: 99 } } );
			expect( toggle() ).not.toBeInTheDocument();
		} );
	} );

	it( 'removes a link', () => {
		const { setAttributes } = renderPanel( {
			link: { eventId: 7, type: 'team', id: 3 },
		} );
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Remove link' } )
		);
		expect( setAttributes ).toHaveBeenCalledWith( {
			[ ATTRIBUTE ]: undefined,
		} );
	} );

	it( 'marks a removed target as unavailable and offers repair', () => {
		const { status } = renderPanel( {
			link: { eventId: 7, type: 'schedule', id: 99 },
		} );
		expect( status.state ).toBe( 'unavailable' );
		expect( indicatorText( status ) ).toBe( 'Event link unavailable' );
		expect( picker() ).toHaveValue( 'unavailable' );
		expect( notices() ).toMatch( /is no longer part of this event/ );
		expect(
			screen.getByRole( 'button', { name: 'Remove link' } )
		).toBeInTheDocument();
	} );

	it( 'flags a duplicate claimed by another Group', () => {
		const { status } = renderPanel( {
			link: { eventId: 7, type: 'schedule', id: 3 },
			claimant: 'other',
		} );
		expect( status.state ).toBe( 'duplicate' );
		expect( indicatorText( status ) ).toBe(
			'Event link: Opening workshop (also linked from another group)'
		);
		expect( notices() ).toContain(
			'Another group in this article is already linked to Opening workshop. Choose something else for this group or remove its link.'
		);
	} );

	it( 'leaves team members out while team management is off', () => {
		const offConfig = { ...config, teamAvailable: false };
		const offTargets = buildTargets( offConfig );
		const { status } = renderPanel( {
			link: { eventId: 7, type: 'team', id: 3 },
			panelConfig: offConfig,
			panelTargets: offTargets,
		} );
		expect( status.state ).toBe( 'unavailable' );
		expect( optionLabels() ).toEqual( [
			'Opening workshop',
			'Evening social',
		] );
	} );

	it( 'says when there is nothing to link', () => {
		const emptyConfig = { ...config, schedule: [], team: [] };
		renderPanel( {
			panelConfig: emptyConfig,
			panelTargets: buildTargets( emptyConfig ),
		} );
		expect(
			screen.getByText(
				'This event has no schedule entries or team members to link yet.'
			)
		).toBeInTheDocument();
		expect(
			screen.queryByRole( 'combobox', { name: 'Linked to' } )
		).not.toBeInTheDocument();
	} );

	it( 'names a linked target in the indicator', () => {
		const status = linkStatus(
			{ eventId: 7, type: 'team', id: 3 },
			targets,
			'me',
			'me'
		);
		expect( indicatorText( status ) ).toBe( 'Event link: Ana Example' );
	} );
} );
