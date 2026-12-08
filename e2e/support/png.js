/**
 * Tiny image fixtures for specs that upload through the Media Library or
 * the core media route.
 */

import { deflateSync } from 'node:zlib';

/**
 * A solid-colour PNG of the given size.
 *
 * @param {number}   width  Width in pixels.
 * @param {number}   height Height in pixels.
 * @param {number[]} rgb    Colour.
 * @return {Buffer} PNG bytes.
 */
export function png( width, height, [ r, g, b ] = [ 90, 90, 90 ] ) {
	const crcTable = Array.from( { length: 256 }, ( _, n ) => {
		let c = n;
		for ( let k = 0; k < 8; k++ ) {
			c = c & 1 ? 0xedb88320 ^ ( c >>> 1 ) : c >>> 1;
		}
		return c >>> 0;
	} );
	const crc = ( buf ) => {
		let c = 0xffffffff;
		for ( const byte of buf ) {
			c = crcTable[ ( c ^ byte ) & 0xff ] ^ ( c >>> 8 );
		}
		return ( c ^ 0xffffffff ) >>> 0;
	};
	const chunk = ( type, data ) => {
		const len = Buffer.alloc( 4 );
		len.writeUInt32BE( data.length );
		const body = Buffer.concat( [ Buffer.from( type ), data ] );
		const sum = Buffer.alloc( 4 );
		sum.writeUInt32BE( crc( body ) );
		return Buffer.concat( [ len, body, sum ] );
	};
	const header = Buffer.alloc( 13 );
	header.writeUInt32BE( width, 0 );
	header.writeUInt32BE( height, 4 );
	header[ 8 ] = 8; // bit depth
	header[ 9 ] = 2; // truecolour
	const row = Buffer.concat( [
		Buffer.from( [ 0 ] ),
		Buffer.from(
			Array.from( { length: width }, () => [ r, g, b ] ).flat()
		),
	] );
	const raw = Buffer.concat( Array.from( { length: height }, () => row ) );
	return Buffer.concat( [
		Buffer.from( [ 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a ] ),
		chunk( 'IHDR', header ),
		chunk( 'IDAT', deflateSync( raw ) ),
		chunk( 'IEND', Buffer.alloc( 0 ) ),
	] );
}

// A 24×16 solid blue baseline JPEG written by PHP GD.
const JPEG_24X16 =
	'/9j/4AAQSkZJRgABAQEAYABgAAD//gA7Q1JFQVRPUjogZ2QtanBlZyB2MS4wICh1c2luZyBJSkcgSlBFRyB2ODApLCBxdWFsaXR5ID0gNjAK/9sAQwANCQoLCggNCwoLDg4NDxMgFRMSEhMnHB4XIC4pMTAuKS0sMzpKPjM2RjcsLUBXQUZMTlJTUjI+WmFaUGBKUVJP/9sAQwEODg4TERMmFRUmTzUtNU9PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09P/8AAEQgAEAAYAwEiAAIRAQMRAf/EAB8AAAEFAQEBAQEBAAAAAAAAAAABAgMEBQYHCAkKC//EALUQAAIBAwMCBAMFBQQEAAABfQECAwAEEQUSITFBBhNRYQcicRQygZGhCCNCscEVUtHwJDNicoIJChYXGBkaJSYnKCkqNDU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6g4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2drh4uPk5ebn6Onq8fLz9PX29/j5+v/EAB8BAAMBAQEBAQEBAQEAAAAAAAABAgMEBQYHCAkKC//EALURAAIBAgQEAwQHBQQEAAECdwABAgMRBAUhMQYSQVEHYXETIjKBCBRCkaGxwQkjM1LwFWJy0QoWJDThJfEXGBkaJicoKSo1Njc4OTpDREVGR0hJSlNUVVZXWFlaY2RlZmdoaWpzdHV2d3h5eoKDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uLj5OXm5+jp6vLz9PX29/j5+v/aAAwDAQACEQMRAD8Ao0UUV7x4gUUUUAf/2Q==';

/**
 * A small JPEG (24×16), for specs that need a JPEG as well as a PNG.
 *
 * @return {Buffer} JPEG bytes.
 */
export function jpeg() {
	return Buffer.from( JPEG_24X16, 'base64' );
}
