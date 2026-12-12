/**
 * Category preferences inspector panel shared by the mailing signup blocks
 * (`fair-audience/mailing-signup` and `fair-form/fair-form-mailing-signup`).
 *
 * It edits three block attributes: `showCategories`, `categoryIds` (the
 * categories offered; an empty list offers all of them) and
 * `preselectedCategoryIds` (checked when the form loads).
 *
 * Labels are untranslated English by default. A shared module cannot declare
 * a text domain that `wp i18n make-pot` can extract, so each block passes
 * `labels` built from literal `__()` calls under its own domain (the same
 * approach as `DurationOptions`).
 *
 * Import this module by path: it depends on `@wordpress/core-data`, which
 * the package root entry must not pull into every consumer.
 */

import {
	PanelBody,
	ToggleControl,
	CheckboxControl,
	Spinner,
} from '@wordpress/components';
import { useSelect } from '@wordpress/data';
import { store as coreStore } from '@wordpress/core-data';

/**
 * Default (untranslated) labels; see the module comment.
 */
export const DEFAULT_CATEGORY_PREFERENCES_LABELS = {
	title: 'Category Preferences',
	toggle: 'Show category preferences',
	toggleHelp:
		'Let subscribers choose which categories of content they want to receive.',
	selectionHelp:
		'Select which categories to show in the form. If none are selected, all categories will be shown.',
	available: 'Available categories',
	preselected: 'Preselected categories',
	preselectedHelp: 'Categories checked by default when the form loads.',
};

const CATEGORY_QUERY = { per_page: 100, hide_empty: false };

/**
 * A list with `id` added, or removed when it is already there.
 *
 * @param {number[]} list Category IDs.
 * @param {number}   id   Category ID to toggle.
 * @return {number[]} New list.
 */
export function toggleCategoryId( list, id ) {
	return list.includes( id )
		? list.filter( ( cid ) => cid !== id )
		: [ ...list, id ];
}

/**
 * Categories that can be preselected: the offered ones, or all of them when
 * no filter is set.
 *
 * @param {Object[]} categories  Category records.
 * @param {number[]} categoryIds Offered category IDs; empty offers all.
 * @return {Object[]} Category records.
 */
export function preselectableCategories( categories, categoryIds ) {
	return categoryIds.length > 0
		? categories.filter( ( cat ) => categoryIds.includes( cat.id ) )
		: categories;
}

/**
 * Inspector panel for a mailing signup block's category preferences.
 *
 * @param {Object}   props               Component props.
 * @param {Object}   props.attributes    Block attributes.
 * @param {Function} props.setAttributes Block attribute setter.
 * @param {Object}   props.labels        Translated labels; see DEFAULT_CATEGORY_PREFERENCES_LABELS.
 * @return {Element} Panel.
 */
export default function CategoryPreferencesPanel( {
	attributes,
	setAttributes,
	labels: customLabels = {},
} ) {
	const labels = {
		...DEFAULT_CATEGORY_PREFERENCES_LABELS,
		...customLabels,
	};
	const { showCategories, categoryIds, preselectedCategoryIds } = attributes;

	const { categories, isLoading } = useSelect(
		( select ) => {
			if ( ! showCategories ) {
				return { categories: [], isLoading: false };
			}
			return {
				categories:
					select( coreStore ).getEntityRecords(
						'taxonomy',
						'category',
						CATEGORY_QUERY
					) || [],
				isLoading: select( coreStore ).isResolving(
					'getEntityRecords',
					[ 'taxonomy', 'category', CATEGORY_QUERY ]
				),
			};
		},
		[ showCategories ]
	);

	const toggle = ( attr, id ) =>
		setAttributes( {
			[ attr ]: toggleCategoryId( attributes[ attr ], id ),
		} );

	return (
		<PanelBody title={ labels.title }>
			<ToggleControl
				label={ labels.toggle }
				checked={ showCategories }
				onChange={ ( value ) =>
					setAttributes( { showCategories: value } )
				}
				help={ labels.toggleHelp }
			/>
			{ showCategories && isLoading && <Spinner /> }
			{ showCategories && ! isLoading && categories.length > 0 && (
				<>
					<p className="components-base-control__help">
						{ labels.selectionHelp }
					</p>
					<fieldset className="fair-audience-category-fieldset">
						<legend className="components-base-control__label">
							{ labels.available }
						</legend>
						{ categories.map( ( cat ) => (
							<CheckboxControl
								key={ cat.id }
								label={ cat.name }
								checked={ categoryIds.includes( cat.id ) }
								onChange={ () =>
									toggle( 'categoryIds', cat.id )
								}
							/>
						) ) }
					</fieldset>
					<fieldset className="fair-audience-category-fieldset">
						<legend className="components-base-control__label">
							{ labels.preselected }
						</legend>
						<p className="components-base-control__help">
							{ labels.preselectedHelp }
						</p>
						{ preselectableCategories(
							categories,
							categoryIds
						).map( ( cat ) => (
							<CheckboxControl
								key={ cat.id }
								label={ cat.name }
								checked={ preselectedCategoryIds.includes(
									cat.id
								) }
								onChange={ () =>
									toggle( 'preselectedCategoryIds', cat.id )
								}
							/>
						) ) }
					</fieldset>
				</>
			) }
		</PanelBody>
	);
}
