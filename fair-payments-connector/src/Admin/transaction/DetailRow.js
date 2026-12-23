/**
 * One labelled row of a transaction detail table.
 *
 * @param {Object}  props          Component props.
 * @param {string}  props.label    Translated row label.
 * @param {Element} props.children Row content.
 * @return {Element} Table row.
 */
const DetailRow = ( { label, children } ) => (
	<tr>
		<th
			style={ {
				textAlign: 'left',
				padding: '6px 12px 6px 0',
				verticalAlign: 'top',
				whiteSpace: 'nowrap',
				fontWeight: 'normal',
				color: '#646970',
				width: '160px',
			} }
		>
			{ label }
		</th>
		<td style={ { padding: '6px 0' } }>{ children }</td>
	</tr>
);

export default DetailRow;
