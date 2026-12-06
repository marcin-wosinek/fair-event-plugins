/**
 * WordPress dependencies
 */
import { __ } from '@wordpress/i18n';
import { useEffect, useRef, useState } from '@wordpress/element';
import { ComboboxControl } from '@wordpress/components';
import apiFetch from '@wordpress/api-fetch';

const USERS_PATH = '/wp/v2/users';

/**
 * Combobox option of a WordPress user.
 *
 * @param {Object} user User from the users endpoint (`context=edit`).
 * @return {Object} `{ value, label }`.
 */
export function userOption( user ) {
	const name = user.name || user.username || user.slug || '';
	const login = user.username || user.slug || '';
	return {
		value: String( user.id ),
		label: login && login !== name ? `${ name } (${ login })` : name,
	};
}

/**
 * The WordPress account linked to a team member profile (#2631). A linked
 * team member can review their events' marketing assets while signed in.
 *
 * Accounts are searched as the administrator types; the linked one is
 * loaded on its own so its name shows before any search.
 *
 * @param {Object}   props          Component props.
 * @param {number}   props.value    Linked user ID, 0 for none.
 * @param {Function} props.onChange Receives the new user ID, 0 to unlink.
 * @param {boolean}  props.disabled Whether the field is disabled.
 * @param {string}   props.error    Field error from the server.
 * @return {JSX.Element} The field.
 */
export default function AccountField( { value, onChange, disabled, error } ) {
	const [ options, setOptions ] = useState( [] );
	const [ loadError, setLoadError ] = useState( null );
	const timer = useRef( null );
	const latest = useRef( 0 );

	const search = ( term ) => {
		const request = ++latest.current;
		const query = new URLSearchParams( {
			context: 'edit',
			per_page: '20',
			_fields: 'id,name,username,slug',
		} );
		if ( term ) {
			query.set( 'search', term );
		}
		apiFetch( { path: `${ USERS_PATH }?${ query.toString() }` } )
			.then( ( users ) => {
				if ( request !== latest.current ) {
					return;
				}
				setLoadError( null );
				setOptions( ( current ) => {
					const selected = current.filter(
						( option ) => option.value === String( value )
					);
					const found = users.map( userOption );
					return [
						...selected.filter(
							( option ) =>
								! found.some(
									( f ) => f.value === option.value
								)
						),
						...found,
					];
				} );
			} )
			.catch( () => {
				if ( request === latest.current ) {
					setLoadError(
						__(
							'WordPress accounts could not be loaded. Try typing again.',
							'fair-events-experimental'
						)
					);
				}
			} );
	};

	useEffect( () => {
		search( '' );
		return () => clearTimeout( timer.current );
		// Initial list only; later searches follow typing.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [] );

	useEffect( () => {
		if (
			! value ||
			options.some( ( option ) => option.value === String( value ) )
		) {
			return;
		}
		apiFetch( {
			path: `${ USERS_PATH }/${ value }?context=edit&_fields=id,name,username,slug`,
		} )
			.then( ( user ) =>
				setOptions( ( current ) =>
					current.some( ( o ) => o.value === String( user.id ) )
						? current
						: [ userOption( user ), ...current ]
				)
			)
			.catch( () => {} );
	}, [ value, options ] );

	const help = error || loadError;

	return (
		<ComboboxControl
			label={ __( 'WordPress account', 'fair-events-experimental' ) }
			value={ value ? String( value ) : null }
			options={ options }
			onChange={ ( next ) => onChange( next ? Number( next ) : 0 ) }
			onFilterValueChange={ ( term ) => {
				clearTimeout( timer.current );
				timer.current = setTimeout( () => search( term ), 300 );
			} }
			disabled={ disabled }
			help={
				help ? (
					<span className="fair-events-team-member-form__error">
						{ help }
					</span>
				) : (
					__(
						'Optional. Lets this person review the marketing assets of their events while signed in. An account can belong to one team member only.',
						'fair-events-experimental'
					)
				)
			}
			__next40pxDefaultSize
			__nextHasNoMarginBottom
		/>
	);
}
