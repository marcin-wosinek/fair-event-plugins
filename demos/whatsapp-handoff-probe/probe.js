/*
 * Device-check probe for issue #2783: copy a message, then open a WhatsApp
 * Click to Chat link that carries only the phone number.
 *
 * The phone number and message are never stored or sent anywhere. The run
 * log keeps only the message length and hash in sessionStorage so it
 * survives same-tab navigation to WhatsApp and back.
 */
( function () {
	'use strict';

	var LOG_KEY = 'whatsapp-handoff-probe-log';
	var SAMPLE_MESSAGE = [
		'Probe 🧪 for #2783, please ignore',
		'Línea dos: ¿qué tal? ñ á é í ó ú ü',
		'Zażółć gęślą jaźń „low quotes” «guillemets»',
		'日本語のテキスト · emoji 👩🏽‍💻 🇪🇸 ✅',
		'',
		'After an empty line, with a trailing space ',
		'+34 600 000 000 & 100% done',
	].join( '\n' );

	var el = function ( id ) {
		return document.getElementById( id );
	};

	var form = el( 'probe-form' );
	var phoneInput = el( 'phone' );
	var messageInput = el( 'message' );

	// One per-page model; the DOM is rendered from it.
	var state = {
		phoneError: '',
		messageError: '',
		messageHash: '',
		busy: false,
		fallbackUrl: '',
		permission: 'unknown',
		log: readLog(),
	};

	function readLog() {
		try {
			return JSON.parse( sessionStorage.getItem( LOG_KEY ) ) || [];
		} catch ( error ) {
			return [];
		}
	}

	function saveLog() {
		try {
			sessionStorage.setItem( LOG_KEY, JSON.stringify( state.log ) );
		} catch ( error ) {
			// Private modes may refuse storage; the in-memory log still works.
		}
	}

	function codePoints( text ) {
		return Array.from( text );
	}

	function hashText( text ) {
		if ( ! window.crypto || ! window.crypto.subtle ) {
			return Promise.resolve( 'unavailable' );
		}
		return window.crypto.subtle
			.digest( 'SHA-256', new TextEncoder().encode( text ) )
			.then( function ( buffer ) {
				return Array.from( new Uint8Array( buffer ) )
					.slice( 0, 6 )
					.map( function ( byte ) {
						return byte.toString( 16 ).padStart( 2, '0' );
					} )
					.join( '' );
			} );
	}

	function refreshMessageMeta() {
		var text = messageInput.value;
		hashText( text )
			.then( function ( hash ) {
				if ( text !== messageInput.value ) {
					return;
				}
				state.messageHash = hash;
				el( 'message-meta' ).textContent =
					codePoints( text ).length +
					' characters, ' +
					( text === '' ? 0 : text.split( '\n' ).length ) +
					' lines, SHA-256 starts ' +
					hash;
			} )
			.catch( function () {
				state.messageHash = 'unavailable';
			} );
	}

	function validatePhone( raw ) {
		var value = raw.trim();
		if ( value === '' ) {
			return { error: 'Enter a phone number with its country code.' };
		}
		if ( ! /^\+?[\d\s\-().]+$/.test( value ) ) {
			return {
				error: 'Use only digits, spaces, hyphens, and a leading plus sign.',
			};
		}
		var digits = value.replace( /\D/g, '' );
		if ( digits.charAt( 0 ) === '0' ) {
			return {
				error: 'Start with the country code, for example +34, not 0 or 00.',
			};
		}
		if ( digits.length < 8 || digits.length > 15 ) {
			return {
				error: 'A phone number with its country code has 8 to 15 digits.',
			};
		}
		return { digits: digits };
	}

	function whatsappUrl( digits ) {
		return 'https://wa.me/' + digits;
	}

	function renderErrors() {
		[
			[ phoneInput, el( 'phone-error' ), state.phoneError ],
			[ messageInput, el( 'message-error' ), state.messageError ],
		].forEach( function ( row ) {
			row[ 0 ].setAttribute(
				'aria-invalid',
				row[ 2 ] ? 'true' : 'false'
			);
			row[ 1 ].textContent = row[ 2 ];
			row[ 1 ].hidden = ! row[ 2 ];
		} );
	}

	function renderFallback() {
		var box = el( 'fallback' );
		box.hidden = ! state.fallbackUrl;
		if ( state.fallbackUrl ) {
			var link = el( 'fallback-link' );
			link.href = state.fallbackUrl;
			var newTab = el( 'mode' ).value.indexOf( 'new-tab' ) === 0;
			if ( newTab ) {
				link.target = '_blank';
			} else {
				link.removeAttribute( 'target' );
			}
		}
	}

	function setStatus( id, text ) {
		el( id ).textContent = text;
	}

	function describeError( error ) {
		if ( ! error ) {
			return 'unknown error';
		}
		return ( error.name || 'Error' ) + ': ' + ( error.message || '' );
	}

	function queryPermission() {
		if ( ! navigator.permissions || ! navigator.permissions.query ) {
			state.permission = 'Permissions API unsupported';
			return Promise.resolve( state.permission );
		}
		return navigator.permissions
			.query( { name: 'clipboard-write' } )
			.then( function ( status ) {
				state.permission = status.state;
				return status.state;
			} )
			.catch( function ( error ) {
				state.permission =
					'clipboard-write not queryable (' + error.name + ')';
				return state.permission;
			} );
	}

	function copyWithExecCommand( text ) {
		var area = document.createElement( 'textarea' );
		area.value = text;
		area.setAttribute( 'readonly', '' );
		area.style.position = 'fixed';
		area.style.top = '-1000px';
		document.body.appendChild( area );
		area.select();
		area.setSelectionRange( 0, text.length );
		var ok = false;
		try {
			ok = document.execCommand( 'copy' );
		} finally {
			document.body.removeChild( area );
		}
		return ok
			? Promise.resolve()
			: Promise.reject(
					new Error( 'document.execCommand returned false' )
				);
	}

	// Must be called synchronously inside the click handler.
	function startCopy( text ) {
		if ( el( 'simulate-failure' ).checked ) {
			var simulated = new Error( 'Simulated clipboard failure' );
			simulated.name = 'NotAllowedError';
			return Promise.reject( simulated );
		}
		if ( el( 'copy-method' ).value === 'exec-command' ) {
			// The executor runs synchronously, and a throw becomes a rejection.
			return new Promise( function ( resolve ) {
				resolve( copyWithExecCommand( text ) );
			} );
		}
		if ( ! navigator.clipboard || ! navigator.clipboard.writeText ) {
			return Promise.reject(
				new Error( 'navigator.clipboard.writeText is unavailable' )
			);
		}
		return new Promise( function ( resolve ) {
			resolve( navigator.clipboard.writeText( text ) );
		} );
	}

	function addLogEntry( entry ) {
		state.log.push( entry );
		saveLog();
		renderLog();
		return entry;
	}

	function updateLogEntry( entry, changes ) {
		Object.keys( changes ).forEach( function ( key ) {
			entry[ key ] = changes[ key ];
		} );
		saveLog();
		renderLog();
	}

	function onCopyFailed( entry, error, url ) {
		updateLogEntry( entry, {
			clipboard: 'rejected, ' + describeError( error ),
		} );
		state.fallbackUrl = url;
		state.busy = false;
		renderFallback();
		setStatus(
			'form-status',
			"Couldn't copy the message (" +
				describeError( error ) +
				'). Both fields are kept.'
		);
		messageInput.focus();
		messageInput.select();
	}

	function onContinue( event ) {
		event.preventDefault();
		if ( state.busy ) {
			return;
		}

		var phone = validatePhone( phoneInput.value );
		var message = messageInput.value;
		state.phoneError = phone.error || '';
		state.messageError =
			message.trim() === '' ? 'Enter the message to copy.' : '';
		state.fallbackUrl = '';
		renderErrors();
		renderFallback();
		if ( state.phoneError || state.messageError ) {
			setStatus(
				'form-status',
				'Fix the highlighted field. Nothing was copied.'
			);
			( state.phoneError ? phoneInput : messageInput ).focus();
			return;
		}

		var url = whatsappUrl( phone.digits );
		var mode = el( 'mode' ).value;
		var entry = {
			time: new Date().toISOString(),
			mode: mode,
			copyMethod: el( 'simulate-failure' ).checked
				? 'simulated failure'
				: el( 'copy-method' ).value,
			permissionBefore: state.permission,
			messageCharacters: codePoints( message ).length,
			messageHash: state.messageHash,
			clipboard: 'pending',
			navigation: 'not started',
		};

		state.busy = true;
		// Start the copy synchronously, inside the click's user activation.
		var copy = startCopy( message );
		addLogEntry( entry );
		setStatus( 'form-status', 'Copying…' );

		if ( mode === 'same-tab-no-wait' ) {
			copy.then(
				function () {
					updateLogEntry( entry, { clipboard: 'resolved' } );
				},
				function ( error ) {
					updateLogEntry( entry, {
						clipboard: 'rejected, ' + describeError( error ),
					} );
				}
			);
			updateLogEntry( entry, {
				navigation: 'location.assign before the copy settled',
			} );
			window.location.assign( url );
			return;
		}

		if ( mode === 'new-tab-from-click' ) {
			var opened = window.open( url, '_blank', 'noopener' );
			updateLogEntry( entry, {
				navigation:
					'window.open in the click handler (returned ' +
					( opened
						? 'a window'
						: 'null, as expected with noopener' ) +
					')',
			} );
		}

		copy.then(
			function () {
				updateLogEntry( entry, { clipboard: 'resolved' } );
				state.busy = false;
				setStatus( 'form-status', 'Message copied. Opening WhatsApp…' );
				if ( mode === 'same-tab-after-copy' ) {
					updateLogEntry( entry, {
						navigation: 'location.assign after the copy resolved',
					} );
					window.location.assign( url );
				} else if ( mode === 'new-tab-after-copy' ) {
					var win = window.open( url, '_blank', 'noopener' );
					updateLogEntry( entry, {
						navigation:
							'window.open after the copy resolved (returned ' +
							( win ? 'a window' : 'null' ) +
							')',
					} );
				} else {
					setStatus( 'form-status', 'Message copied.' );
				}
			},
			function ( error ) {
				onCopyFailed( entry, error, url );
			}
		);
	}

	function compareClipboard() {
		var pasted = el( 'compare' ).value;
		var expected = messageInput.value;
		if ( pasted === '' ) {
			setStatus( 'compare-result', '' );
			return;
		}
		if ( pasted === expected ) {
			setStatus(
				'compare-result',
				'Exact match with the current message.'
			);
			return;
		}
		var a = codePoints( pasted );
		var b = codePoints( expected );
		var index = 0;
		while (
			index < a.length &&
			index < b.length &&
			a[ index ] === b[ index ]
		) {
			index++;
		}
		var show = function ( chars ) {
			return (
				JSON.stringify( chars.slice( index, index + 8 ).join( '' ) ) +
				' [' +
				chars
					.slice( index, index + 4 )
					.map( function ( c ) {
						return (
							'U+' +
							c.codePointAt( 0 ).toString( 16 ).toUpperCase()
						);
					} )
					.join( ' ' ) +
				']'
			);
		};
		setStatus(
			'compare-result',
			'Different. Pasted ' +
				a.length +
				' characters, expected ' +
				b.length +
				'. First difference at character ' +
				( index + 1 ) +
				': pasted ' +
				show( a ) +
				', expected ' +
				show( b ) +
				'.'
		);
	}

	function buildPrefillLink() {
		var base = window.location.origin + window.location.pathname;
		var href =
			base +
			'?phone=' +
			encodeURIComponent( phoneInput.value ) +
			'&message=' +
			encodeURIComponent( messageInput.value );
		var link = el( 'prefill-link' );
		link.href = href;
		link.textContent = href;
		link.hidden = false;
	}

	function prefillFromUrl() {
		var params = new URLSearchParams( window.location.search );
		var phone = params.get( 'phone' );
		var message = params.get( 'message' );
		if ( phone !== null ) {
			phoneInput.value = phone;
		}
		if ( message !== null ) {
			messageInput.value = message;
		}
		var lines = [
			'location.search: ' + ( window.location.search || '(empty)' ),
			'phone parsed as: ' + JSON.stringify( phone ),
			'message parsed as: ' + JSON.stringify( message ),
		];
		if ( /[?&]phone=\+/.test( window.location.search ) ) {
			lines.push(
				'Note: an unencoded "+" in a query string decodes as a space. Encode it as %2B.'
			);
		}
		el( 'query-diagnostics' ).textContent = lines.join( '\n' );
	}

	function environment() {
		var uaData = navigator.userAgentData;
		return [
			[ 'User agent', navigator.userAgent ],
			[
				'Platform',
				( uaData && uaData.platform ) ||
					navigator.platform ||
					'unknown',
			],
			[ 'Secure context', String( window.isSecureContext ) ],
			[
				'Clipboard API',
				navigator.clipboard && navigator.clipboard.writeText
					? 'available'
					: 'unavailable',
			],
			[ 'clipboard-write permission', state.permission ],
			[
				'Installed app mode',
				window.matchMedia( '(display-mode: standalone)' ).matches
					? 'yes'
					: 'no',
			],
		];
	}

	function renderLog() {
		var env = el( 'environment' );
		env.textContent = '';
		environment().forEach( function ( row ) {
			var dt = document.createElement( 'dt' );
			dt.textContent = row[ 0 ];
			var dd = document.createElement( 'dd' );
			dd.textContent = row[ 1 ];
			env.appendChild( dt );
			env.appendChild( dd );
		} );

		var list = el( 'run-log' );
		list.textContent = '';
		state.log.forEach( function ( entry ) {
			var item = document.createElement( 'li' );
			item.textContent = formatEntry( entry );
			list.appendChild( item );
		} );
		el( 'report-preview' ).textContent = buildReport();
	}

	function formatEntry( entry ) {
		return (
			entry.time +
			' | mode ' +
			entry.mode +
			' | copy ' +
			entry.copyMethod +
			' | permission ' +
			entry.permissionBefore +
			' | clipboard ' +
			entry.clipboard +
			' | ' +
			entry.navigation +
			' | message ' +
			entry.messageCharacters +
			' chars, hash ' +
			entry.messageHash
		);
	}

	function buildReport() {
		var last = state.log[ state.log.length - 1 ];
		var lines = [ '### WhatsApp handoff probe result', '' ];
		environment().forEach( function ( row ) {
			lines.push( '- ' + row[ 0 ] + ': ' + row[ 1 ] );
		} );
		lines.push(
			'- Clipboard permission state set: ' +
				( el( 'obs-permission' ).value || 'not recorded' ),
			'- Last run: ' + ( last ? formatEntry( last ) : 'none' ),
			'- Handoff: ' + ( el( 'obs-chat' ).value || 'not recorded' ),
			'- Paste in WhatsApp: ' +
				( el( 'obs-paste' ).value || 'not recorded' ),
			'- Clipboard compare on this page: ' +
				( el( 'compare-result' ).textContent || 'not run' ),
			'- Notes: ' + ( el( 'obs-notes' ).value.trim() || 'none' )
		);
		if ( state.log.length > 1 ) {
			lines.push( '', '<details><summary>All runs</summary>', '' );
			state.log.forEach( function ( entry ) {
				lines.push( '- ' + formatEntry( entry ) );
			} );
			lines.push( '', '</details>' );
		}
		return lines.join( '\n' );
	}

	function copyReport() {
		var report = buildReport();
		el( 'report-preview' ).textContent = report;
		var done = function () {
			setStatus(
				'report-status',
				'Report copied. Paste it into the issue.'
			);
		};
		var failed = function () {
			var details = el( 'report-preview' ).closest( 'details' );
			details.open = true;
			window.getSelection().selectAllChildren( el( 'report-preview' ) );
			setStatus(
				'report-status',
				"Couldn't copy the report. It's selected in the preview below; copy it by hand."
			);
		};
		if ( navigator.clipboard && navigator.clipboard.writeText ) {
			navigator.clipboard.writeText( report ).then( done, failed );
		} else {
			failed();
		}
	}

	prefillFromUrl();
	refreshMessageMeta();

	form.addEventListener( 'submit', onContinue );
	phoneInput.addEventListener( 'input', function () {
		if ( state.phoneError ) {
			state.phoneError = '';
			renderErrors();
		}
	} );
	messageInput.addEventListener( 'input', function () {
		if ( state.messageError ) {
			state.messageError = '';
			renderErrors();
		}
		refreshMessageMeta();
		compareClipboard();
	} );
	el( 'sample' ).addEventListener( 'click', function () {
		messageInput.value = SAMPLE_MESSAGE;
		messageInput.dispatchEvent( new Event( 'input' ) );
	} );
	el( 'mode' ).addEventListener( 'change', renderFallback );
	el( 'compare' ).addEventListener( 'input', compareClipboard );
	el( 'build-link' ).addEventListener( 'click', buildPrefillLink );
	el( 'copy-report' ).addEventListener( 'click', copyReport );
	el( 'clear-log' ).addEventListener( 'click', function () {
		state.log = [];
		saveLog();
		renderLog();
		setStatus( 'report-status', 'Log cleared.' );
	} );
	[ 'obs-chat', 'obs-paste', 'obs-permission', 'obs-notes' ].forEach(
		function ( id ) {
			el( id ).addEventListener( 'input', renderLog );
			el( id ).addEventListener( 'change', renderLog );
		}
	);
	window.addEventListener( 'pageshow', function () {
		// Returning from WhatsApp may restore this page from the back/forward
		// cache with a stale busy flag.
		state.busy = false;
		state.log = readLog();
		queryPermission().then( renderLog, renderLog );
	} );

	queryPermission().then( renderLog, renderLog );
	renderLog();
} )();
