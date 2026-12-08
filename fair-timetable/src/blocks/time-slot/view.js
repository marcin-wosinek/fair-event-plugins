/**
 * Registers the Time Slot block and makes clipped session titles reachable.
 *
 * A slot's height follows its duration, so a long title can exceed it. The
 * title keeps its full text in the DOM (screen readers read it unchanged);
 * visually it is cut at a whole line with an inline ellipsis and, when cut, becomes
 * focusable so a shared reveal shows the full title on hover, focus and tap.
 */
import './view.css';

const TITLE_SELECTOR = '.time-slot-content .wp-block-heading:first-child';

let reveal = null;
let revealOwner = null;

function getReveal() {
	if ( ! reveal ) {
		reveal = document.createElement( 'div' );
		reveal.className = 'time-slot-title-reveal';
		reveal.hidden = true;
		// The heading already exposes the full text to assistive technology.
		reveal.setAttribute( 'aria-hidden', 'true' );
		document.body.appendChild( reveal );
	}
	return reveal;
}

function hideReveal() {
	if ( reveal ) {
		reveal.hidden = true;
	}
	revealOwner = null;
}

function showReveal( title ) {
	const el = getReveal();
	el.textContent = title.dataset.fullTitle;
	el.hidden = false;
	revealOwner = title;

	const rect = title.getBoundingClientRect();
	const width = el.offsetWidth;
	const margin = 8;
	const left = Math.min(
		Math.max( margin, rect.left ),
		Math.max( margin, window.innerWidth - width - margin )
	);
	const below = rect.bottom + 4;
	const top =
		below + el.offsetHeight > window.innerHeight
			? Math.max( margin, rect.top - el.offsetHeight - 4 )
			: below;
	el.style.left = left + 'px';
	el.style.top = top + 'px';
}

function lineHeightOf( style ) {
	const lineHeight = Number.parseFloat( style.lineHeight );
	return Number.isNaN( lineHeight )
		? Number.parseFloat( style.fontSize ) * 1.2
		: lineHeight;
}

function countLines( node ) {
	const range = document.createRange();
	range.selectNodeContents( node );
	return new Set(
		Array.from( range.getClientRects(), ( rect ) => Math.round( rect.top ) )
	).size;
}

function clearTruncation( title ) {
	title.classList.remove( 'is-truncated' );
	title.removeAttribute( 'tabindex' );
	if ( title.dataset.fullTitle !== undefined ) {
		title.textContent = title.dataset.fullTitle;
	}
	if ( revealOwner === title ) {
		hideReveal();
	}
}

/**
 * Replaces the title's text with the longest prefix that, followed by an
 * ellipsis, still fits in `lines` lines. The ellipsis is real text, so it
 * lands right after the last visible character, and the badge float keeps
 * shortening only the lines beside it. The full title stays in a visually
 * hidden span so assistive technology reads it unchanged.
 */
function truncateTitle( title, lines ) {
	const full = title.dataset.fullTitle;
	const visible = document.createElement( 'span' );
	visible.className = 'time-slot-title-text';
	visible.setAttribute( 'aria-hidden', 'true' );
	const hidden = document.createElement( 'span' );
	hidden.className = 'time-slot-title-full';
	hidden.textContent = full;
	title.textContent = '';
	title.append( visible, hidden );

	const render = ( length ) => {
		visible.textContent = full.slice( 0, length ).trimEnd() + '\u2026';
		return countLines( visible ) <= lines;
	};

	let low = 0;
	let high = full.length;
	while ( low < high ) {
		const mid = Math.ceil( ( low + high ) / 2 );
		if ( render( mid ) ) {
			low = mid;
		} else {
			high = mid - 1;
		}
	}
	render( low );
}

function updateTitle( slot, title ) {
	if ( title.dataset.fullTitle === undefined ) {
		title.dataset.fullTitle = title.textContent.trim();
	}
	clearTruncation( title );

	// Reserve exactly the badge's width: it varies with locale and font.
	const badge = slot.querySelector( '.time-annotation' );
	if ( badge ) {
		slot.style.setProperty(
			'--time-slot-badge-width',
			badge.offsetWidth + 'px'
		);
	}

	const slotStyle = window.getComputedStyle( slot );
	const slotBottom =
		slot.getBoundingClientRect().bottom -
		Number.parseFloat( slotStyle.paddingBottom ) -
		Number.parseFloat( slotStyle.borderBottomWidth );
	const available = slotBottom - title.getBoundingClientRect().top;
	const lineHeight = lineHeightOf( window.getComputedStyle( title ) );
	const lines = Math.max( 1, Math.floor( available / lineHeight + 0.01 ) );

	// Count the text's lines rather than comparing heights: scrollHeight
	// includes the badge's float, and a text rect is taller than its line.
	if ( countLines( title ) <= lines ) {
		return;
	}

	title.classList.add( 'is-truncated' );
	title.setAttribute( 'tabindex', '0' );
	truncateTitle( title, lines );
}

function initSlot( slot ) {
	const title = slot.querySelector( TITLE_SELECTOR );
	if ( ! title ) {
		return;
	}

	const update = () => updateTitle( slot, title );
	update();

	if ( typeof ResizeObserver !== 'undefined' ) {
		new ResizeObserver( update ).observe( slot );
	}

	title.addEventListener( 'mouseenter', () => {
		if ( title.classList.contains( 'is-truncated' ) ) {
			showReveal( title );
		}
	} );
	title.addEventListener( 'mouseleave', hideReveal );
	title.addEventListener( 'focus', () => {
		if ( title.classList.contains( 'is-truncated' ) ) {
			showReveal( title );
		}
	} );
	title.addEventListener( 'blur', hideReveal );
	// Tap: touch has no hover, so toggle on click.
	title.addEventListener( 'click', () => {
		if ( ! title.classList.contains( 'is-truncated' ) ) {
			return;
		}
		if ( revealOwner === title ) {
			hideReveal();
		} else {
			showReveal( title );
		}
	} );
	title.addEventListener( 'keydown', ( event ) => {
		if ( event.key === 'Escape' ) {
			hideReveal();
		}
	} );

	return update;
}

function init() {
	const updates = [];
	document.querySelectorAll( '.time-slot-container' ).forEach( ( slot ) => {
		const update = initSlot( slot );
		if ( update ) {
			updates.push( update );
		}
	} );

	// Webfonts change line wrapping after the first measurement.
	if ( document.fonts ) {
		void document.fonts.ready
			.then( () => updates.forEach( ( u ) => u() ) )
			.catch( () => {} );
	}

	document.addEventListener( 'click', ( event ) => {
		if ( revealOwner && ! revealOwner.contains( event.target ) ) {
			hideReveal();
		}
	} );
	// The reveal is fixed-position: follow its title while the page scrolls.
	window.addEventListener(
		'scroll',
		() => {
			if ( revealOwner ) {
				showReveal( revealOwner );
			}
		},
		{ passive: true }
	);
}

if ( document.readyState === 'loading' ) {
	document.addEventListener( 'DOMContentLoaded', init );
} else {
	init();
}
