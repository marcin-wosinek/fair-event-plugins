/**
 * Category selector bound to a block's `categories` attribute.
 *
 * Shared by the Events Calendar and Events Week editors so each block
 * instance stores its own numeric category term IDs.
 *
 * @package FairEvents
 */

import CategorySelector from './CategorySelector.js';

/**
 * @param {Object}   props
 * @param {Object}   props.attributes    - The selected block's attributes.
 * @param {Function} props.setAttributes - The selected block's attribute setter.
 */
export default function BlockCategorySelector( { attributes, setAttributes } ) {
	return (
		<CategorySelector
			selectedCategories={ attributes.categories }
			onChange={ ( ids ) => setAttributes( { categories: ids } ) }
		/>
	);
}
