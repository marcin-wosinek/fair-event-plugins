/**
 * How a participant profile is searched and shown in a selector.
 *
 * Profiles come from the Fair Audience participants endpoint: `id`, `name`,
 * `surname` and `email`, any of which but `id` may be empty.
 */

const clean = ( value ) => String( value ?? '' ).trim();

/**
 * The searchable text of a profile: name, surname, both together, and email.
 *
 * @param {Object} participant Profile.
 * @return {string[]} Searchable text.
 */
export const participantSearchFields = ( participant ) => [
	participant.name,
	participant.surname,
	clean( `${ participant.name || '' } ${ participant.surname || '' }` ),
	participant.email,
];

/**
 * The name and detail line a selector shows for a profile.
 *
 * The full name comes first, with the email as the detail that tells people
 * of the same name apart. Without a name, the email takes its place; without
 * either, `unnamedLabel` names the profile.
 *
 * @param {Object}   participant    Profile.
 * @param {Function} [unnamedLabel] Profile → label when it has no name or email (already translated).
 * @return {{name: string, detail: string}} Identity to display.
 */
export const participantIdentity = ( participant, unnamedLabel ) => {
	const name = clean(
		`${ participant.name || '' } ${ participant.surname || '' }`
	);
	const email = clean( participant.email );
	if ( name ) {
		return { name, detail: email };
	}
	if ( email ) {
		return { name: email, detail: '' };
	}
	return {
		name: unnamedLabel
			? unnamedLabel( participant )
			: `#${ participant.id }`,
		detail: '',
	};
};
