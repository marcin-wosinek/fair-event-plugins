<?php
/**
 * SVG source files of marketing assets.
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\Services;

use DOMDocument;
use DOMElement;
use DOMNode;
use WP_Error;

defined( 'WPINC' ) || die;

// phpcs:disable WordPress.NamingConventions.ValidVariableName.UsedPropertyNotSnakeCase -- DOM properties.

/**
 * Validates, stores and describes the optional SVG source of a marketing
 * asset (#2599).
 *
 * A source is an ordinary Media Library attachment, served from its
 * standard URL. Because anyone with that URL can open it, and a browser
 * runs scripts in an SVG opened directly, only static drawings are
 * accepted: well-formed SVG without a DOCTYPE, processing instructions,
 * scripts, event handlers, animation, embedded HTML, or references to
 * anything outside the file (raster images and TrueType fonts embedded as
 * `data:` URIs are the exceptions).
 *
 * The bytes are checked before WordPress moves the upload into the uploads
 * folder, and the stored file is checked again afterwards, since upload
 * filters of other plugins may rewrite it. The SHA-256 of the stored file
 * is kept on the attachment. Linking an attachment whose file no longer
 * matches that hash, or has none (an SVG uploaded through the Media Library,
 * see {@see MediaSvgUploads}, or changed after upload), validates the
 * stored bytes again and refuses the file when they fail.
 */
class MarketingAssetSvg {

	/**
	 * MIME type of a source.
	 */
	public const MIME_TYPE = 'image/svg+xml';

	/**
	 * Largest accepted source, in bytes.
	 */
	public const MAX_BYTES = 10485760;

	/**
	 * Attachment meta holding the SHA-256 of the validated bytes.
	 */
	public const HASH_META = '_fair_events_marketing_svg_sha256';

	/**
	 * SVG namespace, without its fixed `http` scheme ({@see self::ns_id()}).
	 * Namespace names are identifiers, never fetched.
	 */
	private const SVG_NS = 'www.w3.org/2000/svg';

	/**
	 * Namespaces of editor metadata (Inkscape, Sodipodi, RDF, Creative
	 * Commons, Dublin Core, Adobe Illustrator, Sketch, Serif). Browsers
	 * don't render their elements; their attributes are still checked.
	 * Without their fixed `http` scheme, like {@see self::SVG_NS}.
	 */
	private const METADATA_NS = array(
		'www.inkscape.org/namespaces/inkscape',
		'sodipodi.sourceforge.net/DTD/sodipodi-0.dtd',
		'www.w3.org/1999/02/22-rdf-syntax-ns#',
		'creativecommons.org/ns#',
		'web.resource.org/cc/',
		'purl.org/dc/elements/1.1/',
		'ns.adobe.com/AdobeIllustrator/10.0/',
		'ns.adobe.com/AdobeSVGViewerExtensions/3.0/',
		'ns.adobe.com/Extensibility/1.0/',
		'ns.adobe.com/Graphs/1.0/',
		'ns.adobe.com/SaveForWeb/1.0/',
		'ns.adobe.com/Variables/1.0/',
		'ns.adobe.com/xap/1.0/',
		'www.bohemiancoding.com/sketch/ns',
		'www.serif.com/',
	);

	/**
	 * Static SVG elements that are accepted.
	 */
	private const ELEMENTS = array(
		'svg',
		'g',
		'defs',
		'desc',
		'title',
		'metadata',
		'symbol',
		'use',
		'switch',
		'view',
		'style',
		'path',
		'rect',
		'circle',
		'ellipse',
		'line',
		'polyline',
		'polygon',
		'text',
		'tspan',
		'textPath',
		'image',
		'clipPath',
		'mask',
		'pattern',
		'marker',
		'linearGradient',
		'radialGradient',
		'stop',
		'filter',
		'feBlend',
		'feColorMatrix',
		'feComponentTransfer',
		'feComposite',
		'feConvolveMatrix',
		'feDiffuseLighting',
		'feDisplacementMap',
		'feDistantLight',
		'feDropShadow',
		'feFlood',
		'feFuncA',
		'feFuncB',
		'feFuncG',
		'feFuncR',
		'feGaussianBlur',
		'feImage',
		'feMerge',
		'feMergeNode',
		'feMorphology',
		'feOffset',
		'fePointLight',
		'feSpecularLighting',
		'feSpotLight',
		'feTile',
		'feTurbulence',
	);

	/**
	 * A namespace name without its `http` scheme, to compare with the
	 * constants; null for any other scheme, so matching stays exact.
	 *
	 * @param string|null $uri Namespace URI of a node.
	 * @return string|null
	 */
	private static function ns_id( $uri ) {
		$parts = explode( '://', (string) $uri, 2 );
		return 2 === count( $parts ) && 'http' === $parts[0] ? $parts[1] : null;
	}

	/**
	 * Validate SVG bytes.
	 *
	 * @param string $bytes File content.
	 * @return true|WP_Error `marketing_asset_source_invalid` (not a well-formed SVG), `marketing_asset_source_unsafe` (active content or external references) or `marketing_asset_source_too_large`.
	 */
	public static function validate( $bytes ) {
		if ( ! is_string( $bytes ) || '' === $bytes ) {
			return self::invalid();
		}
		if ( strlen( $bytes ) > self::MAX_BYTES ) {
			return self::too_large();
		}
		if ( ! class_exists( DOMDocument::class ) ) {
			return new WP_Error(
				'marketing_asset_source_unsupported',
				__( 'This site cannot check SVG files, so SVG sources cannot be uploaded. Ask the site administrator to enable the PHP DOM extension.', 'fair-events-experimental' ),
				array( 'status' => 500 )
			);
		}

		// Entity declarations live in a DOCTYPE; refuse it before parsing.
		if ( false !== stripos( $bytes, '<!DOCTYPE' ) || false !== stripos( $bytes, '<!ENTITY' ) ) {
			return self::unsafe();
		}

		$previous = libxml_use_internal_errors( true );
		$doc      = new DOMDocument();
		$loaded   = $doc->loadXML( $bytes, LIBXML_NONET | LIBXML_COMPACT );
		libxml_clear_errors();
		libxml_use_internal_errors( $previous );

		if ( ! $loaded || ! $doc->documentElement ) {
			return self::invalid();
		}
		if ( null !== $doc->doctype ) {
			return self::unsafe();
		}

		$root = $doc->documentElement;
		if ( 'svg' !== $root->localName || self::SVG_NS !== self::ns_id( $root->namespaceURI ) ) {
			return self::invalid();
		}

		foreach ( $doc->childNodes as $node ) {
			if ( XML_PI_NODE === $node->nodeType ) {
				return self::unsafe();
			}
		}

		return self::check_element( $root ) ? true : self::unsafe();
	}

	/**
	 * Whether an element and its descendants are static and self-contained.
	 *
	 * @param DOMElement $element Element.
	 * @return bool
	 */
	private static function check_element( DOMElement $element ) {
		$ns = self::ns_id( $element->namespaceURI );
		if ( self::SVG_NS === $ns ) {
			if ( ! in_array( $element->localName, self::ELEMENTS, true ) ) {
				return false;
			}
		} elseif ( ! in_array( $ns, self::METADATA_NS, true ) ) {
			return false;
		}

		foreach ( $element->attributes as $attribute ) {
			if ( ! self::check_attribute( $element, $attribute ) ) {
				return false;
			}
		}

		foreach ( $element->childNodes as $child ) {
			if ( ! self::check_node( $element, $child ) ) {
				return false;
			}
		}

		return true;
	}

	/**
	 * Whether a child node is acceptable.
	 *
	 * @param DOMElement $container Parent element.
	 * @param DOMNode    $node      Child node.
	 * @return bool
	 */
	private static function check_node( DOMElement $container, DOMNode $node ) {
		switch ( $node->nodeType ) {
			case XML_ELEMENT_NODE:
				return $node instanceof DOMElement && self::check_element( $node );
			case XML_TEXT_NODE:
			case XML_CDATA_SECTION_NODE:
				if ( 'style' === $container->localName && self::SVG_NS === self::ns_id( $container->namespaceURI ) ) {
					return self::is_safe_css( (string) $node->nodeValue );
				}
				return true;
			case XML_COMMENT_NODE:
				return true;
			default:
				// Processing instructions and entity references.
				return false;
		}
	}

	/**
	 * Whether an attribute is acceptable.
	 *
	 * @param DOMElement $element   Element.
	 * @param DOMNode    $attribute Attribute.
	 * @return bool
	 */
	private static function check_attribute( DOMElement $element, DOMNode $attribute ) {
		$name  = strtolower( (string) $attribute->localName );
		$value = (string) $attribute->nodeValue;

		// Event handlers, and xml:base, which would re-root references.
		if ( 0 === strpos( $name, 'on' ) || 'base' === $name ) {
			return false;
		}

		if ( 'href' === $name || 'src' === $name ) {
			return self::is_safe_reference( $element, $value );
		}

		return self::is_safe_css( $value );
	}

	/**
	 * Whether a link points inside the file, or is an embedded raster image.
	 *
	 * @param DOMElement $element Element.
	 * @param string     $value   Reference.
	 * @return bool
	 */
	private static function is_safe_reference( DOMElement $element, $value ) {
		$value = trim( $value );
		if ( '' === $value || '#' === $value[0] ) {
			return true;
		}
		return in_array( $element->localName, array( 'image', 'feImage' ), true )
			&& 1 === preg_match( '#^data:image/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/=\s]*$#', $value );
	}

	/**
	 * Whether a style sheet or attribute value refers to nothing outside
	 * the file and runs nothing.
	 *
	 * @param string $css CSS or attribute value.
	 * @return bool
	 */
	private static function is_safe_css( $css ) {
		// Undo CSS escapes so `u\72l(` can't hide a reference.
		$unescaped = (string) preg_replace_callback(
			'/\\\\([0-9a-fA-F]{1,6})\s?|\\\\(.)/s',
			static function ( $m ) {
				if ( isset( $m[1] ) && '' !== $m[1] ) {
					return mb_chr( (int) hexdec( $m[1] ), 'UTF-8' );
				}
				return $m[2];
			},
			$css
		);
		$unescaped = (string) preg_replace( '#/\*.*?\*/#s', '', $unescaped );

		// Embedded TrueType fonts are checked on the original case, since
		// Base64 is case sensitive, and replaced by a local reference.
		$unescaped = self::replace_embedded_fonts( $unescaped );
		$plain     = strtolower( $unescaped );

		if ( preg_match( '/@import|expression\s*\(|javascript:|vbscript:|-moz-binding|behavior\s*:/', $plain ) ) {
			return false;
		}

		if ( preg_match_all( '/url\s*\(\s*([\'"]?)\s*([^\'")\s]*)/', $plain, $matches, PREG_SET_ORDER ) ) {
			foreach ( $matches as $match ) {
				$target = $match[2];
				if ( '' !== $target && '#' !== $target[0] && ! preg_match( '#^data:image/(?:png|jpeg|gif|webp);base64,#', $target ) ) {
					return false;
				}
			}
		}

		return true;
	}

	/**
	 * Replace valid embedded TrueType fonts in `@font-face` `src` lists with
	 * a local reference, so the remaining reference check ignores them.
	 * Anything else, including other font types, stays and is refused.
	 *
	 * @param string $css Unescaped CSS without comments.
	 * @return string
	 */
	private static function replace_embedded_fonts( $css ) {
		return (string) preg_replace_callback(
			'/@font-face\s*\{[^}]*\}/i',
			static function ( $block ) {
				return (string) preg_replace_callback(
					'/((?:\bsrc\s*:|,)\s*)url\(\s*([\'"]?)\s*data:font\/ttf;base64,([A-Za-z0-9+\/=\s]*?)\s*\2\s*\)/i',
					static function ( $m ) {
						// phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.obfuscation_base64_decode -- Only the header of a font payload is read; nothing is executed.
						$font = base64_decode( (string) preg_replace( '/\s+/', '', $m[3] ), true );
						$head = false === $font ? '' : substr( $font, 0, 4 );
						if ( "\x00\x01\x00\x00" !== $head && 'true' !== $head ) {
							return $m[0];
						}
						return $m[1] . 'url(#font)';
					},
					$block[0]
				);
			},
			$css
		);
	}

	/**
	 * Validate an uploaded file and add it to the Media Library.
	 *
	 * Nothing reaches the uploads folder unless the bytes pass validate().
	 *
	 * @param array $file Entry of the request's file parameters (`name`, `tmp_name`, `error`, `size`).
	 * @return array|WP_Error The new source, as describe() returns it.
	 */
	public static function upload( array $file ) {
		$error = (int) ( $file['error'] ?? UPLOAD_ERR_NO_FILE );
		if ( UPLOAD_ERR_INI_SIZE === $error || UPLOAD_ERR_FORM_SIZE === $error ) {
			return self::too_large();
		}
		if ( UPLOAD_ERR_OK !== $error || empty( $file['tmp_name'] ) || ! is_uploaded_file( $file['tmp_name'] ) ) {
			return new WP_Error(
				'marketing_asset_source_missing',
				__( 'Choose an SVG file to upload.', 'fair-events-experimental' ),
				array( 'status' => 400 )
			);
		}

		if ( (int) filesize( $file['tmp_name'] ) > self::MAX_BYTES ) {
			return self::too_large();
		}

		// phpcs:ignore WordPress.WP.AlternativeFunctions.file_get_contents_file_get_contents -- Local temporary upload.
		$bytes = file_get_contents( $file['tmp_name'] );
		$valid = self::validate( false === $bytes ? '' : $bytes );
		if ( is_wp_error( $valid ) ) {
			return $valid;
		}

		// The name keeps only its base; the extension is always .svg.
		$base = sanitize_file_name( pathinfo( (string) ( $file['name'] ?? '' ), PATHINFO_FILENAME ) );
		$base = '' === $base ? 'source' : $base;

		require_once ABSPATH . 'wp-admin/includes/file.php';
		$moved = wp_handle_upload(
			array_merge( $file, array( 'name' => $base . '.svg' ) ),
			array(
				'test_form' => false,
				// Checked above; WordPress has no SVG type check of its own.
				'test_type' => false,
				'mimes'     => array( 'svg' => self::MIME_TYPE ),
			)
		);
		if ( isset( $moved['error'] ) || empty( $moved['file'] ) ) {
			return self::store_failed();
		}

		// Upload filters may have rewritten the file: check what was stored.
		// phpcs:ignore WordPress.WP.AlternativeFunctions.file_get_contents_file_get_contents -- Local file just stored.
		$stored = file_get_contents( $moved['file'] );
		$valid  = self::validate( false === $stored ? '' : $stored );
		if ( is_wp_error( $valid ) ) {
			wp_delete_file( $moved['file'] );
			return $valid;
		}
		$hash = hash( 'sha256', $stored );

		$attachment_id = wp_insert_attachment(
			array(
				'post_mime_type' => self::MIME_TYPE,
				'post_title'     => $base,
				'post_content'   => '',
				'post_status'    => 'inherit',
				'guid'           => $moved['url'],
			),
			$moved['file'],
			0,
			true
		);
		if ( is_wp_error( $attachment_id ) || ! $attachment_id ) {
			wp_delete_file( $moved['file'] );
			return self::store_failed();
		}

		update_post_meta( $attachment_id, self::HASH_META, $hash );
		wp_update_attachment_metadata( $attachment_id, array( 'filesize' => strlen( $stored ) ) );

		return self::describe( $attachment_id );
	}

	/**
	 * Describe a source attachment for the editor and team screens.
	 *
	 * `unavailable_reason` is `missing`, `trashed`, `unsupported_type`,
	 * `missing_file` or `unvalidated` (never validated or, when
	 * `$verify_bytes` is set, its stored bytes fail validation).
	 *
	 * @param int  $attachment_id Attachment ID.
	 * @param bool $verify_bytes  Also check that the file still has the validated bytes (when linking it).
	 * @return array{attachment_id: int, available: bool, unavailable_reason: string|null, url: string|null, filename: string|null, filesize: int|null, title: string}
	 */
	public static function describe( $attachment_id, $verify_bytes = false ) {
		$out = array(
			'attachment_id'      => (int) $attachment_id,
			'available'          => false,
			'unavailable_reason' => 'missing',
			'url'                => null,
			'filename'           => null,
			'filesize'           => null,
			'title'              => '',
		);

		$post = get_post( (int) $attachment_id );
		if ( ! $post || 'attachment' !== $post->post_type ) {
			return $out;
		}

		$out['title'] = get_the_title( $post );

		if ( 'trash' === $post->post_status ) {
			$out['unavailable_reason'] = 'trashed';
			return $out;
		}

		if ( self::MIME_TYPE !== $post->post_mime_type ) {
			$out['unavailable_reason'] = 'unsupported_type';
			return $out;
		}

		$url  = wp_get_attachment_url( $post->ID );
		$file = get_attached_file( $post->ID );
		if ( ! $url || ! $file || ! is_readable( $file ) ) {
			$out['unavailable_reason'] = 'missing_file';
			return $out;
		}

		$hash = (string) get_post_meta( $post->ID, self::HASH_META, true );
		if ( $verify_bytes ) {
			$valid = self::verify_stored( $post->ID, $file, $hash );
		} else {
			$valid = '' !== $hash;
		}
		if ( ! $valid ) {
			$out['unavailable_reason'] = 'unvalidated';
			return $out;
		}

		return array_merge(
			$out,
			array(
				'available'          => true,
				'unavailable_reason' => null,
				'url'                => $url,
				'filename'           => wp_basename( $file ),
				'filesize'           => (int) filesize( $file ),
			)
		);
	}

	/**
	 * Whether a stored file has validated bytes. A file whose SHA-256 still
	 * matches the stored hash passes; any other file, such as an SVG
	 * uploaded through the Media Library (#2734) or changed since, is
	 * validated now, and its hash kept when it passes.
	 *
	 * @param int    $attachment_id Attachment ID.
	 * @param string $file          Path to the stored file.
	 * @param string $hash          Stored hash, or ''.
	 * @return bool
	 */
	private static function verify_stored( $attachment_id, $file, $hash ) {
		$current = (string) hash_file( 'sha256', $file );
		if ( '' !== $hash && hash_equals( $hash, $current ) ) {
			return true;
		}
		if ( (int) filesize( $file ) > self::MAX_BYTES ) {
			return false;
		}
		// phpcs:ignore WordPress.WP.AlternativeFunctions.file_get_contents_file_get_contents -- Local stored file.
		$bytes = file_get_contents( $file );
		if ( false === $bytes || true !== self::validate( $bytes ) ) {
			return false;
		}
		update_post_meta( $attachment_id, self::HASH_META, hash( 'sha256', $bytes ) );
		return true;
	}

	/**
	 * Field error for a source that cannot be linked.
	 *
	 * @param string|null $reason Unavailable reason from describe().
	 * @return array{code: string, message: string}
	 */
	public static function link_error( $reason ) {
		if ( 'unsupported_type' === $reason ) {
			return array(
				'code'    => 'marketing_asset_source_type',
				'message' => __( 'Only SVG files can be used as the source. Choose or upload an SVG file.', 'fair-events-experimental' ),
			);
		}
		if ( 'unvalidated' === $reason ) {
			return array(
				'code'    => 'marketing_asset_source_unvalidated',
				'message' => __( 'This SVG file is not a valid static SVG: it may contain scripts, animation or links to other files. Export it as a plain SVG and upload it again.', 'fair-events-experimental' ),
			);
		}
		return array(
			'code'    => 'marketing_asset_source_not_found',
			'message' => __( 'This SVG source is not available in the Media Library. Choose or upload another one.', 'fair-events-experimental' ),
		);
	}

	/**
	 * Error for a file over the size limit.
	 *
	 * @return WP_Error
	 */
	private static function too_large() {
		return new WP_Error(
			'marketing_asset_source_too_large',
			sprintf(
				/* translators: %s: maximum file size, such as "10 MB" */
				__( 'The SVG source can be up to %s. Upload a smaller file.', 'fair-events-experimental' ),
				size_format( self::MAX_BYTES )
			),
			array( 'status' => 400 )
		);
	}

	/**
	 * Error for a file that is not a well-formed SVG.
	 *
	 * @return WP_Error
	 */
	private static function invalid() {
		return new WP_Error(
			'marketing_asset_source_invalid',
			__( 'This file is not a valid SVG. Export the design as SVG and upload it again.', 'fair-events-experimental' ),
			array( 'status' => 400 )
		);
	}

	/**
	 * Error for an SVG with active content or external references.
	 *
	 * @return WP_Error
	 */
	private static function unsafe() {
		return new WP_Error(
			'marketing_asset_source_unsafe',
			__( 'This SVG contains scripts, animation, embedded web content or links to other files, which are not allowed. Export it as a plain SVG, with images embedded, and upload it again.', 'fair-events-experimental' ),
			array( 'status' => 400 )
		);
	}

	/**
	 * Error for an upload that could not be stored.
	 *
	 * @return WP_Error
	 */
	private static function store_failed() {
		return new WP_Error(
			'marketing_asset_source_upload_failed',
			__( 'The SVG source could not be saved to the Media Library. Try again.', 'fair-events-experimental' ),
			array( 'status' => 500 )
		);
	}
}
