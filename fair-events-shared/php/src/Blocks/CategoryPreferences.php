<?php
/**
 * Category preferences of the mailing signup blocks (#2761)
 *
 * `fair-audience/mailing-signup` and `fair-form/fair-form-mailing-signup`
 * both let visitors pick the post categories they want to hear about. They
 * share the block attributes `showCategories`, `categoryIds` (the offered
 * categories; empty offers all) and `preselectedCategoryIds` (checked on
 * load), the category lookup and the checkbox fieldset. Each block keeps its
 * own field name, CSS classes and translated legend, and its own submission
 * handling. The editor twin is
 * `fair-events-shared/src/CategoryPreferencesPanel.js`.
 *
 * @package FairEventsShared
 */

namespace FairEventsShared\Blocks;

defined( 'WPINC' ) || die;

/**
 * Looks up and renders the category choices of a mailing signup block.
 */
class CategoryPreferences {

	/**
	 * Categories offered by a block, ordered by name.
	 *
	 * @param array $category_ids Offered category IDs; empty offers every category.
	 * @return \WP_Term[] Categories; empty when the lookup fails.
	 */
	public static function get_categories( $category_ids ) {
		$args = array(
			'taxonomy'   => 'category',
			'hide_empty' => false,
			'orderby'    => 'name',
			'order'      => 'ASC',
		);

		if ( ! empty( $category_ids ) ) {
			$args['include'] = array_map( 'intval', (array) $category_ids );
		}

		$categories = get_terms( $args );

		return is_wp_error( $categories ) ? array() : $categories;
	}

	/**
	 * Echo the category checkbox fieldset of a mailing signup block.
	 *
	 * Prints nothing when the block hides its categories or none are found.
	 *
	 * @param array $attributes Block attributes: showCategories, categoryIds, preselectedCategoryIds.
	 * @param array $args {
	 *     Block-specific markup.
	 *
	 *     @type string $field_name     Checkbox name, e.g. `mailing_categories[]`.
	 *     @type string $fieldset_class Fieldset CSS class.
	 *     @type string $label_class    CSS class of each checkbox label.
	 *     @type string $legend         Translated legend text.
	 * }
	 * @return void
	 */
	public static function render_fieldset( $attributes, $args ) {
		if ( empty( $attributes['showCategories'] ) ) {
			return;
		}

		$categories = self::get_categories( $attributes['categoryIds'] ?? array() );
		if ( empty( $categories ) ) {
			return;
		}

		$preselected_ids = $attributes['preselectedCategoryIds'] ?? array();
		?>
		<fieldset class="<?php echo esc_attr( $args['fieldset_class'] ); ?>">
			<legend><?php echo esc_html( $args['legend'] ); ?></legend>
			<?php foreach ( $categories as $category ) : ?>
			<label class="<?php echo esc_attr( $args['label_class'] ); ?>">
				<input
					type="checkbox"
					name="<?php echo esc_attr( $args['field_name'] ); ?>"
					value="<?php echo esc_attr( $category->term_id ); ?>"
					<?php checked( in_array( $category->term_id, $preselected_ids, true ) ); ?>
				/>
				<?php echo esc_html( $category->name ); ?>
			</label>
			<?php endforeach; ?>
		</fieldset>
		<?php
	}
}
