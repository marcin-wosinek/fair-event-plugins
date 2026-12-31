/**
 * A failed stage of `npm run test:upgrade`.
 *
 * `failures` are the assertions that didn't hold; `details` is command output.
 * Exit code 2 means the run was refused before anything was created.
 */
export class UpgradeTestError extends Error {
	constructor(
		message,
		{ stage = null, failures = [], details = '', exitCode = 1 } = {}
	) {
		super( message );
		this.stage = stage;
		this.failures = failures;
		this.details = details;
		this.exitCode = exitCode;
	}
}

export function refusal( message, details = '' ) {
	return new UpgradeTestError( message, { details, exitCode: 2 } );
}

export function lastLines( text, count = 20 ) {
	return String( text ?? '' )
		.trim()
		.split( '\n' )
		.slice( -count )
		.join( '\n' );
}

/**
 * Awaits a command that has to succeed.
 *
 * @param {string}  message What failed, for the report.
 * @param {Promise} running An executor result: { code, stdout, stderr }.
 * @return {Promise<Object>} The result.
 */
export async function must( message, running ) {
	const result = await running;
	if ( result.code !== 0 ) {
		throw new UpgradeTestError( message, {
			details: lastLines( `${ result.stdout }\n${ result.stderr }` ),
		} );
	}
	return result;
}
