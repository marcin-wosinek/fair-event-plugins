<?php
/**
 * Render callback for the Fair Form Mailing Sign Up block
 *
 * @package FairForm
 * @param array    $attributes Block attributes.
 * @param string   $content    Block content.
 * @param WP_Block $block      Block instance.
 * @return string Rendered block HTML.
 *
 * phpcs:disable WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedVariableFound
 * Variables in block render templates are scoped to the template and don't need prefixing.
 */

defined( 'WPINC' ) || die;

use FairEventsShared\Blocks\CategoryPreferences;

// Generate unique ID for this block instance.
$block_id = 'fair-form-mailing-' . wp_unique_id();

$wrapper_attributes = get_block_wrapper_attributes(
	array(
		'class'                         => 'fair-form-mailing-signup',
		'data-fair-form-mailing-signup' => '',
	)
);
?>

<div <?php echo wp_kses_data( $wrapper_attributes ); ?>>
	<p>
		<label for="<?php echo esc_attr( $block_id ); ?>-optin">
			<input
				type="checkbox"
				id="<?php echo esc_attr( $block_id ); ?>-optin"
				name="fair_form_mailing_signup"
				value="1"
			/>
			<?php echo esc_html__( 'Sign me up for the mailing list', 'fair-form' ); ?>
		</label>
	</p>

	<?php
	CategoryPreferences::render_fieldset(
		$attributes,
		array(
			'field_name'     => 'fair_form_mailing_categories[]',
			'fieldset_class' => 'fair-form-mailing-signup-categories',
			'label_class'    => 'fair-form-mailing-signup-category-label',
			'legend'         => __( 'I am interested in:', 'fair-form' ),
		)
	);
	?>
</div>
