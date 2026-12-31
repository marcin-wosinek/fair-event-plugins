/**
 * What a response list shows as the respondent's name: a profile created
 * from a form has only an email, and a response without a profile neither.
 *
 * @param {Object} submission Row with participant_name and participant_email.
 * @return {string} Their name, else their email, else a dash.
 */
export const respondentName = ( submission ) =>
	( submission.participant_name || '' ).trim() ||
	submission.participant_email ||
	'—';
