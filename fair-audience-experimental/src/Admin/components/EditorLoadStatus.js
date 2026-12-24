import { __ } from '@wordpress/i18n';
import { Notice, Spinner } from '@wordpress/components';

/**
 * What an editor shows in place of its form until the form can be used:
 * a spinner, or why loading failed with ways to go on. Never the form, so
 * a record that failed to load can't be mistaken for a new one.
 *
 * @param {Object}      props
 * @param {string|null} props.error     Why loading failed; null while loading.
 * @param {Function}    props.onRetry   Loads again.
 * @param {string}      props.backLabel Text of the link back to the list.
 * @param {string}      props.backUrl   URL of the list.
 * @return {JSX.Element} The status.
 */
export default function EditorLoadStatus( {
	error,
	onRetry,
	backLabel,
	backUrl,
} ) {
	if ( ! error ) {
		return <Spinner />;
	}

	return (
		<Notice
			status="error"
			isDismissible={ false }
			actions={ [
				{
					label: __( 'Try again', 'fair-audience-experimental' ),
					onClick: onRetry,
				},
				{ label: backLabel, url: backUrl },
			] }
		>
			{ error }
		</Notice>
	);
}
