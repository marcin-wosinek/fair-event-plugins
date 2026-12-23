import { __ } from '@wordpress/i18n';
import { useState, useEffect, useRef } from '@wordpress/element';
import apiFetch from '@wordpress/api-fetch';
import { Button, Notice } from '@wordpress/components';
import { Icon, caution } from '@wordpress/icons';
import SingleParticipantSelector from 'fair-events-shared/src/participant-selection/SingleParticipantSelector.js';

const SUGGESTION_DELAY_MS = 300;

/**
 * WordPress accounts matching a search. Only the `edit` context returns
 * email addresses.
 *
 * @param {Object}      query           Query arguments, `search` included.
 * @param {string}      query.context   `edit` or `view`.
 * @param {AbortSignal} signal          Cancels the request.
 * @return {Promise<Array<{id: number, display_name: string, email: (string|undefined)}>>} Accounts.
 */
const fetchAccounts = async ( query, signal ) => {
	const params = new URLSearchParams( {
		_fields: 'id,name,email',
		...query,
	} );
	const users = await apiFetch( {
		path: `/wp/v2/users?${ params }`,
		signal,
	} );
	return users.map( ( { id, name, email } ) => ( {
		id,
		display_name: name,
		email,
	} ) );
};

/**
 * Search accounts by name or email. Someone who may not list users gets what
 * WordPress shows them publicly: names, without email addresses.
 *
 * @param {string}      search         Search text.
 * @param {Object}      options        Options.
 * @param {AbortSignal} options.signal Cancels the request.
 * @return {Promise<Array>} Accounts.
 */
const searchAccounts = async ( search, { signal } ) => {
	try {
		return await fetchAccounts( { context: 'edit', search }, signal );
	} catch ( err ) {
		if ( err?.code !== 'rest_forbidden_context' ) {
			throw err;
		}
		return fetchAccounts( { context: 'view', search }, signal );
	}
};

const accountIdentity = ( { id, display_name: name, email } ) => ( {
	name: name || email || `#${ id }`,
	detail: ( name && email ) || '',
} );

const sameEmail = ( a, b ) => a.toLowerCase() === b.toLowerCase();

/**
 * The account whose email is the participant's, while none is linked.
 *
 * @param {string}  participantEmail Participant's email.
 * @param {boolean} isLinked         Whether an account is linked already.
 * @return {Object|null} Suggested account.
 */
function useSuggestedAccount( participantEmail, isLinked ) {
	const [ suggestion, setSuggestion ] = useState( null );
	const email = ( participantEmail || '' ).trim();

	useEffect( () => {
		setSuggestion( null );
		if ( isLinked || ! email.includes( '@' ) ) {
			return undefined;
		}

		const controller = new AbortController();
		const { signal } = controller;
		const timer = setTimeout( async () => {
			try {
				// The search also matches longer addresses containing this one.
				const accounts = await fetchAccounts(
					{ context: 'edit', search: email, per_page: 100 },
					signal
				);
				if ( ! signal.aborted ) {
					setSuggestion(
						accounts.find(
							( account ) =>
								account.email &&
								sameEmail( account.email, email )
						) || null
					);
				}
			} catch {
				// A suggestion is optional; the search reports its own errors.
			}
		}, SUGGESTION_DELAY_MS );

		return () => {
			clearTimeout( timer );
			controller.abort();
		};
	}, [ email, isLinked ] );

	return suggestion;
}

/**
 * Component for linking a participant to a WordPress user.
 *
 * @param {Object}   props                  Component props.
 * @param {Object}   props.linkedUser       Currently linked WP user object { id, display_name, email } or null.
 * @param {string}   props.participantEmail Participant's email for auto-suggestion matching.
 * @param {Function} props.onLink           Callback when a user is linked. Receives user object.
 * @param {Function} props.onUnlink         Callback when user is unlinked.
 */
export default function UserLinkSection( {
	linkedUser,
	participantEmail,
	onLink,
	onUnlink,
} ) {
	const sectionRef = useRef( null );
	const suggestedUser = useSuggestedAccount(
		participantEmail,
		!! linkedUser
	);

	// Linking and unlinking replace the control that was used: keep the
	// keyboard focus in the section instead of losing it.
	const handleLink = ( user ) => {
		if ( user ) {
			onLink( user );
			sectionRef.current?.focus();
		}
	};
	const handleUnlink = () => {
		onUnlink();
		sectionRef.current?.focus();
	};

	const hasEmailMismatch =
		linkedUser?.email &&
		participantEmail &&
		! sameEmail( linkedUser.email, participantEmail );

	return (
		<div
			ref={ sectionRef }
			className="user-link-section"
			role="group"
			aria-label={ __( 'WordPress User', 'fair-audience' ) }
			tabIndex={ -1 }
			style={ {
				display: 'flex',
				flexDirection: 'column',
				gap: '8px',
				overflowWrap: 'anywhere',
			} }
		>
			<p style={ { margin: '1em 0 0' } }>
				<strong>{ __( 'WordPress User', 'fair-audience' ) }</strong>
			</p>

			{ linkedUser && (
				<>
					<div
						style={ {
							display: 'flex',
							flexWrap: 'wrap',
							alignItems: 'center',
							gap: '8px',
							padding: '8px',
							backgroundColor: '#f0f0f0',
							borderRadius: '4px',
						} }
					>
						<span style={ { minWidth: 0 } }>
							{ linkedUser.display_name }
							{ linkedUser.email && ` (${ linkedUser.email })` }
						</span>
						{ hasEmailMismatch && (
							<span
								title={ __(
									'Email addresses do not match',
									'fair-audience'
								) }
								style={ { color: '#d63638' } }
							>
								<Icon icon={ caution } size={ 20 } />
							</span>
						) }
						<Button
							variant="secondary"
							isDestructive
							size="small"
							onClick={ handleUnlink }
						>
							{ __( 'Unlink', 'fair-audience' ) }
						</Button>
					</div>
					{ hasEmailMismatch && (
						<Notice status="warning" isDismissible={ false }>
							{ __(
								'The participant email does not match the WordPress user email.',
								'fair-audience'
							) }
						</Notice>
					) }
				</>
			) }

			{ ! linkedUser && suggestedUser && (
				<Notice status="info" isDismissible={ false }>
					{ __(
						'Suggested user with matching email:',
						'fair-audience'
					) }{ ' ' }
					<strong>{ accountIdentity( suggestedUser ).name }</strong>
					<Button
						variant="link"
						onClick={ () => handleLink( suggestedUser ) }
						style={ { marginLeft: '8px' } }
					>
						{ __( 'Link this user', 'fair-audience' ) }
					</Button>
				</Notice>
			) }

			{ ! linkedUser && (
				<SingleParticipantSelector
					label={ __( 'Search WordPress users', 'fair-audience' ) }
					value={ null }
					onChange={ handleLink }
					searchFn={ searchAccounts }
					minSearchLength={ 2 }
					getIdentity={ accountIdentity }
					help={ __(
						'Search by name or email (min 2 chars)',
						'fair-audience'
					) }
					labels={ {
						selected: __( 'User selected.', 'fair-audience' ),
						searchError: __(
							'The WordPress users could not be searched. Try again.',
							'fair-audience'
						),
					} }
				/>
			) }
		</div>
	);
}
