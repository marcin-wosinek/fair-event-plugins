<?php
/**
 * Sales Open Content Block - Server-side rendering
 *
 * Only reached while the event's ticket sales are open: hidden instances
 * are short-circuited before their nested blocks render, in
 * \FairEvents\Services\SalesOpenContent::filter_pre_render_block().
 *
 * @package FairEvents
 *
 * @var array    $attributes Block attributes.
 * @var string   $content    Rendered nested blocks.
 * @var WP_Block $block      Block instance.
 */

defined( 'WPINC' ) || die;

if ( '' === trim( $content ) ) {
	return;
}

printf(
	'<div %s>%s</div>',
	get_block_wrapper_attributes(), // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- Escaped by WordPress.
	$content // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- Rendered nested blocks.
);
