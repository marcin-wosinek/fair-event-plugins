<?php
/**
 * Choice Question Renderer
 *
 * @package FairForm
 */

namespace FairForm\Services;

defined( 'WPINC' ) || die;

/**
 * Public markup of the choice questions: Select One and Multiselect (#2514).
 *
 * Both share the question setup from QuestionSetup, resolve their choices
 * once per render through QuestionOptions (typed option blocks, or
 * categories resolved on every render), and show the same message when a
 * category source has no choices. Select One renders a dropdown submitting
 * one value; Multiselect a checkbox group submitting an array, whose
 * required state is validated for the group by the shared frontend
 * validation rather than by a native attribute.
 */
class ChoiceQuestionRenderer {

	/**
	 * Render a Select One question.
	 *
	 * @param array     $attributes Block attributes.
	 * @param \WP_Block $block      Block instance, for the option blocks.
	 * @return string Escaped HTML, or '' when the question has no text.
	 */
	public static function render_select_one( array $attributes, $block ) {
		$setup = QuestionSetup::prepare( $attributes, 'select', 'fair-form-question-select-one' );
		if ( null === $setup ) {
			return '';
		}

		$options = QuestionOptions::resolve( $attributes, $block );

		$option_html = sprintf( '<option value="">%s</option>', esc_html__( 'Select an option...', 'fair-form' ) );
		foreach ( $options as $option ) {
			$option_html .= sprintf( '<option value="%1$s">%2$s</option>', esc_attr( $option ), esc_html( $option ) );
		}

		return $setup->wrap(
			sprintf(
				'<label for="%1$s">%2$s</label><select id="%1$s" name="%3$s"%4$s>%5$s</select>%6$s',
				esc_attr( $setup->field_id ),
				$setup->label_content(),
				esc_attr( $setup->field_name ),
				$setup->required ? ' required' : '',
				$option_html,
				self::empty_message( $attributes, $options )
			)
		);
	}

	/**
	 * Render a Multiselect question.
	 *
	 * @param array     $attributes Block attributes.
	 * @param \WP_Block $block      Block instance, for the option blocks.
	 * @return string Escaped HTML, or '' when the question has no text.
	 */
	public static function render_multiselect( array $attributes, $block ) {
		$setup = QuestionSetup::prepare( $attributes, 'multiselect', 'fair-form-question-multiselect' );
		if ( null === $setup ) {
			return '';
		}

		$options = QuestionOptions::resolve( $attributes, $block );

		$checkbox_html = '';
		foreach ( $options as $option ) {
			$checkbox_html .= sprintf(
				'<label class="fair-form-checkbox-label"><input type="checkbox" name="%1$s" value="%2$s" /> %3$s</label>',
				esc_attr( $setup->field_name . '[]' ),
				esc_attr( $option ),
				esc_html( $option )
			);
		}

		return $setup->wrap(
			sprintf(
				'<label>%1$s</label><fieldset id="%2$s" class="fair-form-checkbox-fieldset">%3$s</fieldset>%4$s',
				$setup->label_content(),
				esc_attr( $setup->field_id ),
				$checkbox_html,
				self::empty_message( $attributes, $options )
			)
		);
	}

	/**
	 * Message shown when a category source has no choices.
	 *
	 * @param array    $attributes Block attributes.
	 * @param string[] $options    Resolved choices.
	 * @return string Escaped HTML, or '' when not needed.
	 */
	private static function empty_message( array $attributes, array $options ) {
		if ( ! empty( $options ) || ! QuestionOptions::is_category_source( $attributes ) ) {
			return '';
		}
		return sprintf(
			'<p class="fair-form-question-empty">%s</p>',
			esc_html__( 'There are no choices to pick from yet.', 'fair-form' )
		);
	}
}
