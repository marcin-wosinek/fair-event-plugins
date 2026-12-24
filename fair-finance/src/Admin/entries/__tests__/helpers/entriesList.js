/**
 * Finding rows and their actions in the rendered entries list.
 */
import { act, fireEvent, screen, within } from '@testing-library/react';

/**
 * @param {string} description Entry description, as displayed.
 * @return {HTMLElement} The entry's row.
 */
export const rowOf = ( description ) =>
	screen
		.getByText( description, {
			selector: '.fair-admin-table__identity-name',
			normalizer: ( text ) => text,
		} )
		.closest( 'tr' );

/**
 * A button of an entry's row, e.g. its visible action.
 *
 * @param {string} entry Entry description.
 * @param {string} name  Button name.
 * @return {HTMLElement} The button.
 */
export const rowButton = ( entry, name ) =>
	within( rowOf( entry ) ).getByRole( 'button', { name } );

/**
 * Open the menu with every action of an entry.
 *
 * @param {string} entry Entry description.
 * @return {Promise<{toggle: HTMLElement, menu: HTMLElement}>} Trigger and menu.
 */
export const openRowMenu = async ( entry ) => {
	await screen.findByText( entry, {
		selector: '.fair-admin-table__identity-name',
		normalizer: ( text ) => text,
	} );
	const toggle = rowButton( entry, 'Actions' );
	act( () => toggle.focus() );
	await act( async () => fireEvent.click( toggle ) );
	return { toggle, menu: await screen.findByRole( 'menu' ) };
};

/**
 * Choose an item of an entry's menu.
 *
 * @param {string} entry Entry description.
 * @param {string} item  Menu item label.
 * @return {Promise<HTMLElement>} The menu's trigger.
 */
export const chooseMenuItem = async ( entry, item ) => {
	const { toggle, menu } = await openRowMenu( entry );
	await act( async () =>
		fireEvent.click(
			within( menu ).getByRole( 'menuitem', { name: item } )
		)
	);
	return toggle;
};

/**
 * What an entry's menu offers. Closes the menu again.
 *
 * @param {string} entry Entry description.
 * @return {Promise<{labels: string[], items: HTMLElement[]}>} Menu items.
 */
export const menuLabels = async ( entry ) => {
	const { menu } = await openRowMenu( entry );
	const items = within( menu ).getAllByRole( 'menuitem' );
	const labels = items.map( ( item ) => item.textContent );
	await act( async () => {
		fireEvent.keyDown( menu, { key: 'Escape' } );
	} );
	return { labels, items };
};
