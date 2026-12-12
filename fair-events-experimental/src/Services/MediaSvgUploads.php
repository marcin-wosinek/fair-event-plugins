<?php
/**
 * SVG uploads through the Media Library.
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\Services;

use WP_Error;

defined( 'WPINC' ) || die;

/**
 * Lets users who can upload media add static SVG files to the Media Library
 * while Marketing assets are available (#2734).
 *
 * SVG is added to the allowed upload types before multisite's own filter
 * runs, so a network's allowed file types still apply. Every SVG upload,
 * through the Media Library, the REST media route or a sideload, is checked
 * with {@see MarketingAssetSvg::validate()} before WordPress moves it into
 * the uploads folder, and the stored file is checked again afterwards (an
 * upload filter of another plugin may rewrite it). A refused upload leaves
 * no attachment and no file.
 *
 * The hooks are registered only while the bundle is available: turned off,
 * WordPress and other active plugins decide about SVG uploads again.
 */
class MediaSvgUploads {

	/**
	 * Register the upload hooks.
	 *
	 * @return void
	 */
	public static function init() {
		// Before multisite's check_upload_mimes() (priority 10), so a
		// network's allowed file types still decide.
		add_filter( 'upload_mimes', array( self::class, 'allow_svg' ), 5, 2 );
		add_filter( 'wp_check_filetype_and_ext', array( self::class, 'check_filetype' ), 10, 4 );
		add_filter( 'wp_handle_upload_prefilter', array( self::class, 'check_upload' ) );
		add_filter( 'wp_handle_sideload_prefilter', array( self::class, 'check_upload' ) );
		add_filter( 'wp_handle_upload', array( self::class, 'check_stored' ) );
	}

	/**
	 * Allow SVG uploads for users who can upload media.
	 *
	 * @param array             $mimes Allowed types, keyed by extension pattern.
	 * @param int|\WP_User|null $user  User the types are for; the current user when null.
	 * @return array
	 */
	public static function allow_svg( $mimes, $user = null ) {
		if ( ! is_array( $mimes ) ) {
			return $mimes;
		}
		$can = null === $user ? current_user_can( 'upload_files' ) : user_can( $user, 'upload_files' );
		if ( $can ) {
			$mimes['svg'] = MarketingAssetSvg::MIME_TYPE;
		}
		return $mimes;
	}

	/**
	 * Accept an allowed `.svg` file whose content the server's file type
	 * detection doesn't report as SVG (for example `text/xml`), once its
	 * bytes pass the validator. Any other file keeps WordPress's verdict.
	 *
	 * @param array      $data     `ext`, `type` and `proper_filename` as WordPress found them.
	 * @param string     $file     Full path to the file.
	 * @param string     $filename Name of the file.
	 * @param array|null $mimes    Allowed types; null for the site's.
	 * @return array
	 */
	public static function check_filetype( $data, $file, $filename, $mimes ) {
		if ( ! is_array( $data ) || ( ! empty( $data['ext'] ) && ! empty( $data['type'] ) ) ) {
			return $data;
		}
		if ( 'svg' !== strtolower( pathinfo( (string) $filename, PATHINFO_EXTENSION ) ) ) {
			return $data;
		}
		$allowed = wp_check_filetype( (string) $filename, is_array( $mimes ) ? $mimes : null );
		if ( MarketingAssetSvg::MIME_TYPE !== $allowed['type'] ) {
			return $data;
		}
		if ( true !== self::validate_file( $file ) ) {
			return $data;
		}
		return array(
			'ext'             => 'svg',
			'type'            => MarketingAssetSvg::MIME_TYPE,
			'proper_filename' => $data['proper_filename'] ?? false,
		);
	}

	/**
	 * Refuse an SVG upload whose temporary file fails validation, before
	 * WordPress moves it.
	 *
	 * @param array $file Upload: `name`, `type`, `tmp_name`, `error`, `size`.
	 * @return array The upload, with `error` set when refused.
	 */
	public static function check_upload( $file ) {
		if ( ! is_array( $file ) || ! empty( $file['error'] ) ) {
			return $file;
		}
		if ( ! self::is_svg( $file['name'] ?? '', $file['type'] ?? '' ) || empty( $file['tmp_name'] ) ) {
			return $file;
		}
		$valid = self::validate_file( $file['tmp_name'] );
		if ( is_wp_error( $valid ) ) {
			$file['error'] = self::message( $valid );
		}
		return $file;
	}

	/**
	 * Check a stored SVG again after the move, and remove it when it no
	 * longer passes, so no attachment is created for it.
	 *
	 * @param array $upload `file`, `url` and `type`, or `error`.
	 * @return array
	 */
	public static function check_stored( $upload ) {
		if ( ! is_array( $upload ) || isset( $upload['error'] ) || empty( $upload['file'] ) ) {
			return $upload;
		}
		if ( ! self::is_svg( $upload['file'], $upload['type'] ?? '' ) ) {
			return $upload;
		}
		$valid = self::validate_file( $upload['file'] );
		if ( is_wp_error( $valid ) ) {
			wp_delete_file( $upload['file'] );
			return array( 'error' => self::message( $valid ) );
		}
		return $upload;
	}

	/**
	 * Whether a file is meant as an SVG, by its name or its claimed type.
	 *
	 * @param string $name Filename or path.
	 * @param string $type Claimed MIME type.
	 * @return bool
	 */
	private static function is_svg( $name, $type ) {
		$ext = strtolower( pathinfo( (string) $name, PATHINFO_EXTENSION ) );
		return in_array( $ext, array( 'svg', 'svgz' ), true )
			|| MarketingAssetSvg::MIME_TYPE === strtolower( trim( (string) $type ) );
	}

	/**
	 * Validate a local file's bytes.
	 *
	 * @param string $path Path to the file.
	 * @return true|WP_Error
	 */
	private static function validate_file( $path ) {
		if ( ! is_string( $path ) || '' === $path || ! is_readable( $path ) ) {
			return new WP_Error( 'marketing_asset_source_invalid', '' );
		}
		if ( (int) filesize( $path ) > MarketingAssetSvg::MAX_BYTES ) {
			return new WP_Error( 'marketing_asset_source_too_large', '' );
		}
		// phpcs:ignore WordPress.WP.AlternativeFunctions.file_get_contents_file_get_contents -- Local upload.
		$bytes = file_get_contents( $path );
		return MarketingAssetSvg::validate( false === $bytes ? '' : $bytes );
	}

	/**
	 * Upload error message for a failed validation.
	 *
	 * @param WP_Error $error Validation error.
	 * @return string
	 */
	private static function message( WP_Error $error ) {
		if ( 'marketing_asset_source_too_large' === $error->get_error_code() ) {
			return sprintf(
				/* translators: %s: maximum file size, such as "10 MB" */
				__( 'SVG files can be up to %s. Upload a smaller file.', 'fair-events-experimental' ),
				size_format( MarketingAssetSvg::MAX_BYTES )
			);
		}
		$message = $error->get_error_message();
		return '' !== $message
			? $message
			: __( 'This file is not a valid SVG. Export the design as SVG and upload it again.', 'fair-events-experimental' );
	}
}
