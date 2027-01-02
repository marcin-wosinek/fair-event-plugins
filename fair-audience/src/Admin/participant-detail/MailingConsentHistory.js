/**
 * Mailing consent history of the participant detail (#2942)
 *
 * The recorded changes of a participant's mailing choice, read when an
 * administrator opens the section. Pending requests and withdrawals still
 * waiting to be recorded are shown elsewhere.
 *
 * @package FairAudience
 */

import { __, sprintf } from '@wordpress/i18n';
import { useCallback, useEffect, useRef, useState } from '@wordpress/element';
import { dateI18n, getSettings } from '@wordpress/date';
import apiFetch from '@wordpress/api-fetch';
import {
	Button,
	Card,
	CardBody,
	CardHeader,
	Notice,
	Spinner,
} from '@wordpress/components';
import { chevronDown, chevronUp } from '@wordpress/icons';

const PER_PAGE = 20;
const CONTENT_ID = 'fair-audience-mailing-consent-history';

export const EMAIL_PROFILE_DISPLAY = {
	minimal: __( 'Minimal', 'fair-audience' ),
	marketing: __( 'Marketing', 'fair-audience' ),
	declined: __( 'No marketing', 'fair-audience' ),
};

const SOURCE_DISPLAY = {
	admin_create: __( 'Participant added by an organizer', 'fair-audience' ),
	admin_edit: __( 'Participant edited by an organizer', 'fair-audience' ),
	verbal_admin: __(
		'Told an organizer, recorded on an event’s Audience tab',
		'fair-audience'
	),
	subscription_page: __( 'Subscription page', 'fair-audience' ),
	email_confirmation: __( 'Confirmation link in an email', 'fair-audience' ),
	signed_in: __( 'Signup while logged in', 'fair-audience' ),
	csv_import: __( 'Audience import', 'fair-audience' ),
	import_entradium: __( 'Entradium import', 'fair-audience' ),
	import_kit: __( 'Kit import', 'fair-audience' ),
	other_plugin: __( 'Another plugin', 'fair-audience' ),
	// Only in entries from before requests were kept apart from consent.
	pending_timeout: __(
		'Subscription not confirmed in time',
		'fair-audience'
	),
};

const notRecorded = () => __( 'Not recorded', 'fair-audience' );

function previousChoice( entry ) {
	if ( entry.old_profile ) {
		return EMAIL_PROFILE_DISPLAY[ entry.old_profile ] || entry.old_profile;
	}
	return entry.is_initial
		? __( 'None (new participant)', 'fair-audience' )
		: notRecorded();
}

function sourceLabel( source ) {
	return (
		SOURCE_DISPLAY[ source ] ||
		sprintf(
			/* translators: %s: internal name of where a mailing choice came from */
			__( 'Other source (%s)', 'fair-audience' ),
			source
		)
	);
}

function actingUser( user ) {
	if ( ! user ) {
		return '—';
	}
	return (
		user.display_name ||
		sprintf(
			/* translators: %d: ID of a WordPress user who no longer exists */
			__( 'Deleted user (#%d)', 'fair-audience' ),
			user.id
		)
	);
}

function ConsentTable( { entries } ) {
	const columns = [
		{
			label: __( 'Date', 'fair-audience' ),
			value: ( entry ) =>
				entry.created_at
					? dateI18n(
							getSettings().formats.datetime,
							entry.created_at
						)
					: notRecorded(),
		},
		{
			label: __( 'Previous choice', 'fair-audience' ),
			value: previousChoice,
		},
		{
			label: __( 'New choice', 'fair-audience' ),
			value: ( entry ) =>
				EMAIL_PROFILE_DISPLAY[ entry.new_profile ] || entry.new_profile,
		},
		{
			label: __( 'Source', 'fair-audience' ),
			value: ( entry ) => sourceLabel( entry.source ),
		},
		{
			label: __( 'Changed by', 'fair-audience' ),
			value: ( entry ) => actingUser( entry.performed_by ),
		},
	];
	return (
		<table className="widefat striped fair-audience-participant-detail__history-table">
			<thead>
				<tr>
					{ columns.map( ( { label } ) => (
						<th key={ label } scope="col">
							{ label }
						</th>
					) ) }
				</tr>
			</thead>
			<tbody>
				{ entries.map( ( entry ) => (
					<tr key={ entry.id }>
						{ columns.map( ( { label, value } ) => (
							// The label stands in for the header on phones.
							<td key={ label } data-label={ label }>
								{ value( entry ) }
							</td>
						) ) }
					</tr>
				) ) }
			</tbody>
		</table>
	);
}

/**
 * @param {Object} props
 * @param {number} props.participantId Participant whose history to show.
 * @param {number} props.version       Changes when the history may have new entries.
 * @return {Element} The collapsible section
 */
export default function MailingConsentHistory( { participantId, version } ) {
	const [ isOpen, setIsOpen ] = useState( false );
	// `entries` is null until the first page arrived; `page` is the last one
	// loaded, and `failedPage` the one a retry asks for.
	const [ history, setHistory ] = useState( {
		entries: null,
		page: 0,
		totalPages: 0,
		isLoading: false,
		failedPage: null,
	} );
	// Only the latest request may change the history.
	const latestRequest = useRef( 0 );

	const loadPage = useCallback(
		( page ) => {
			const request = ++latestRequest.current;
			setHistory( ( current ) => ( {
				...current,
				isLoading: true,
				failedPage: null,
			} ) );
			apiFetch( {
				path: `/fair-audience/v1/participants/${ participantId }/consent-log?page=${ page }&per_page=${ PER_PAGE }`,
			} )
				.then( ( response ) => ( current ) => {
					const shown = page === 1 ? [] : current.entries;
					const ids = new Set( shown.map( ( { id } ) => id ) );
					return {
						// A change recorded since the last page moves entries
						// to the next one; show those once.
						entries: [
							...shown,
							...response.items.filter(
								( { id } ) => ! ids.has( id )
							),
						],
						page,
						totalPages: response.total_pages,
						isLoading: false,
						failedPage: null,
					};
				} )
				.catch( () => ( current ) => ( {
					...current,
					isLoading: false,
					failedPage: page,
				} ) )
				.then( ( update ) => {
					if ( request === latestRequest.current ) {
						setHistory( update );
					}
				} );
		},
		[ participantId ]
	);

	// Reads the newest entries on opening, and again after an edit.
	useEffect( () => {
		if ( isOpen ) {
			loadPage( 1 );
		}
	}, [ isOpen, version, loadPage ] );

	useEffect(
		() => () => {
			latestRequest.current++;
		},
		[]
	);

	const { entries, page, totalPages, isLoading, failedPage } = history;

	return (
		<Card className="fair-audience-participant-detail__card">
			<CardHeader>
				<h2>
					<Button
						className="fair-audience-participant-detail__toggle"
						icon={ isOpen ? chevronUp : chevronDown }
						iconPosition="right"
						aria-expanded={ isOpen }
						aria-controls={ isOpen ? CONTENT_ID : undefined }
						onClick={ () => setIsOpen( ! isOpen ) }
					>
						{ __( 'Mailing consent history', 'fair-audience' ) }
					</Button>
				</h2>
			</CardHeader>
			{ isOpen && (
				<CardBody id={ CONTENT_ID }>
					<p className="fair-audience-participant-detail__history-note">
						{ __(
							'Mailing choices recorded for this participant, newest first. Earlier changes may be missing, because Fair Audience didn’t always record every change.',
							'fair-audience'
						) }
					</p>
					{ entries?.length === 0 && (
						<p>
							{ __(
								'No mailing consent changes recorded.',
								'fair-audience'
							) }
						</p>
					) }
					{ entries?.length > 0 && (
						<ConsentTable entries={ entries } />
					) }
					{ failedPage && (
						<Notice
							status="error"
							isDismissible={ false }
							actions={ [
								{
									label: __( 'Try again', 'fair-audience' ),
									onClick: () => loadPage( failedPage ),
								},
							] }
						>
							{ __(
								'The mailing consent history could not be loaded.',
								'fair-audience'
							) }
						</Notice>
					) }
					{ isLoading && ! entries && (
						<p>
							<Spinner />
							{ __(
								'Loading mailing consent history…',
								'fair-audience'
							) }
						</p>
					) }
					{ page < totalPages && ! failedPage && (
						<Button
							className="fair-audience-participant-detail__load-older"
							variant="secondary"
							isBusy={ isLoading }
							disabled={ isLoading }
							accessibleWhenDisabled
							onClick={ () => loadPage( page + 1 ) }
						>
							{ __( 'Load older changes', 'fair-audience' ) }
						</Button>
					) }
				</CardBody>
			) }
		</Card>
	);
}
