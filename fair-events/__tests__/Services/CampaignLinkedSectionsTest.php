<?php
/**
 * CampaignLinkedSections unit tests (#2552): which Group links count, which
 * Group claims each target per article, and the plain text exported from
 * supported blocks only.
 *
 * @package FairEvents
 */

namespace FairEvents\Tests\Services;

// phpcs:disable Squiz.Commenting.FunctionComment.Missing

use FairEvents\Services\CampaignLinkedSections;
use PHPUnit\Framework\TestCase;

/**
 * Tests CampaignLinkedSections.
 */
class CampaignLinkedSectionsTest extends TestCase {

	/**
	 * A parsed block, as parse_blocks() returns it: one null in
	 * innerContent per inner block, between the given HTML parts.
	 *
	 * @param string   $name   Block name.
	 * @param string[] $html   HTML parts around the inner blocks (one more than inner blocks).
	 * @param array[]  $inner  Inner blocks.
	 * @param array    $attrs  Attributes.
	 * @return array
	 */
	private static function block( $name, array $html, array $inner = array(), array $attrs = array() ) {
		$content = array();
		foreach ( $html as $index => $part ) {
			if ( $index > 0 ) {
				$content[] = null;
			}
			$content[] = $part;
		}

		return array(
			'blockName'    => $name,
			'attrs'        => $attrs,
			'innerBlocks'  => $inner,
			'innerHTML'    => implode( '', $html ),
			'innerContent' => $content,
		);
	}

	private static function paragraph( $html ) {
		return self::block( 'core/paragraph', array( "\n<p>{$html}</p>\n" ) );
	}

	private static function group( array $inner, $link = null ) {
		$html = array_merge( array( '<div class="wp-block-group">' ), array_fill( 0, max( 0, count( $inner ) - 1 ), "\n\n" ), array( '</div>' ) );
		if ( ! $inner ) {
			$html = array( '<div class="wp-block-group"></div>' );
		}

		return self::block( 'core/group', $html, $inner, null === $link ? array() : array( CampaignLinkedSections::ATTRIBUTE => $link ) );
	}

	private static function link( $type, $id, array $extra = array() ) {
		return array_merge(
			array(
				'eventId' => 7,
				'type'    => $type,
				'id'      => $id,
			),
			$extra
		);
	}

	public function test_a_link_counts_only_when_it_names_the_event_and_a_typed_target() {
		$this->assertSame(
			array(
				'type'   => 'team',
				'id'     => 3,
				'public' => false,
			),
			CampaignLinkedSections::link(
				array(
					'eventId' => '7',
					'type'    => 'team',
					'id'      => 3,
				),
				7
			)
		);
		$this->assertTrue( CampaignLinkedSections::link( self::link( 'team', 3, array( 'publicAssociation' => true ) ), 7 )['public'] );
		$this->assertFalse( CampaignLinkedSections::link( self::link( 'team', 3, array( 'publicAssociation' => 'yes' ) ), 7 )['public'] );

		foreach ( array(
			'another event' => self::link( 'schedule', 3, array( 'eventId' => 8 ) ),
			'unknown type'  => self::link( 'venue', 3 ),
			'zero id'       => self::link( 'schedule', 0 ),
			'fractional id' => self::link( 'schedule', '3.5' ),
			'missing event' => array(
				'type' => 'schedule',
				'id'   => 3,
			),
			'not an object' => 'schedule:3',
			'empty'         => array(),
		) as $label => $value ) {
			$this->assertNull( CampaignLinkedSections::link( $value, 7 ), $label );
		}
	}

	public function test_linked_groups_are_found_in_document_order_with_nested_groups() {
		$blocks = array(
			self::group(
				array(
					self::paragraph( 'Outer' ),
					self::group( array( self::paragraph( 'Inner' ) ), self::link( 'team', 3 ) ),
				),
				self::link( 'schedule', 3 )
			),
			self::group( array( self::paragraph( 'Other event' ) ), self::link( 'schedule', 4, array( 'eventId' => 8 ) ) ),
			self::group( array( self::paragraph( 'Unlinked' ) ) ),
		);

		$groups = CampaignLinkedSections::linked_groups( $blocks, 7 );

		$this->assertSame(
			array( 'schedule:3', 'team:3' ),
			array_map(
				static function ( $group ) {
					return $group['type'] . ':' . $group['id'];
				},
				$groups
			)
		);
	}

	public function test_the_first_eligible_group_per_article_and_target_is_the_section() {
		$candidate  = static function ( $post_id, $type, $id, $text, $is_public = false ) {
			return array(
				'post_id' => $post_id,
				'type'    => $type,
				'id'      => $id,
				'public'  => $is_public,
				'block'   => self::group( array( self::paragraph( $text ) ) ),
			);
		};
		$candidates = array(
			$candidate( 10, 'schedule', 3, 'Deleted item first' ),
			$candidate( 10, 'schedule', 4, 'Workshop copy' ),
			$candidate( 10, 'team', 4, 'Teacher copy' ),
			$candidate( 10, 'schedule', 4, 'Duplicate claim' ),
			$candidate( 11, 'schedule', 4, 'Second article copy' ),
			$candidate( 11, 'team', 9, 'Unassigned member' ),
		);
		$eligible   = array(
			'schedule' => array( 4 => true ),
			'team'     => array( 4 => true ),
		);

		$this->assertSame(
			array(
				array(
					'sourcePostId' => 10,
					'targetId'     => 'schedule-item:4',
					'text'         => 'Workshop copy',
				),
				array(
					'sourcePostId' => 10,
					'targetId'     => 'team-member:4',
					'text'         => 'Teacher copy',
				),
				array(
					'sourcePostId' => 11,
					'targetId'     => 'schedule-item:4',
					'text'         => 'Second article copy',
				),
			),
			CampaignLinkedSections::sections( $candidates, $eligible, false )
		);
	}

	public function test_public_team_sections_need_the_groups_permission() {
		$candidates = array(
			array(
				'post_id' => 10,
				'type'    => 'team',
				'id'      => 4,
				'public'  => false,
				'block'   => self::group( array( self::paragraph( 'Not shared' ) ) ),
			),
			array(
				'post_id' => 11,
				'type'    => 'team',
				'id'      => 4,
				'public'  => true,
				'block'   => self::group( array( self::paragraph( 'Shared' ) ) ),
			),
		);
		$eligible   = array(
			'schedule' => array(),
			'team'     => array( 4 => true ),
		);

		$this->assertSame( array( 'Shared' ), array_column( CampaignLinkedSections::sections( $candidates, $eligible, true ), 'text' ) );
		$this->assertSame( array( 'Not shared', 'Shared' ), array_column( CampaignLinkedSections::sections( $candidates, $eligible, false ), 'text' ) );
	}

	public function test_a_section_without_text_is_left_out() {
		$candidates = array(
			array(
				'post_id' => 10,
				'type'    => 'schedule',
				'id'      => 4,
				'public'  => false,
				'block'   => self::group( array( self::block( 'core/image', array( '<figure><img src="x.jpg" alt="Hidden"/></figure>' ) ) ) ),
			),
		);

		$this->assertSame(
			array(),
			CampaignLinkedSections::sections(
				$candidates,
				array(
					'schedule' => array( 4 => true ),
					'team'     => array(),
				),
				false
			)
		);
	}

	public function test_text_comes_from_supported_blocks_only() {
		$list  = self::block(
			'core/list',
			array( '<ul>', '', '</ul>' ),
			array(
				self::block( 'core/list-item', array( '<li>Bring <strong>water</strong></li>' ) ),
				self::block(
					'core/list-item',
					array( '<li>Shoes', '</li>' ),
					array(
						self::block( 'core/list', array( '<ul>', '</ul>' ), array( self::block( 'core/list-item', array( '<li>Clean soles</li>' ) ) ) ),
					)
				),
			)
		);
		$group = self::group(
			array(
				self::block( 'core/heading', array( '<h2>Acro &amp; balance</h2>' ) ),
				self::paragraph( 'Line one<br>line   two&nbsp;&#8220;quoted&#8221;' ),
				$list,
				self::block(
					'core/columns',
					array( '<div class="wp-block-columns">', '</div>' ),
					array( self::block( 'core/column', array( '<div>', '</div>' ), array( self::paragraph( 'In a column' ) ) ) )
				),
				self::block( 'core/quote', array( '<blockquote>', '<cite>A teacher</cite></blockquote>' ), array( self::paragraph( 'Breathe.' ) ) ),
				self::block( 'core/html', array( '<p>Custom HTML</p>' ) ),
				self::block( 'core/shortcode', array( '[gallery]' ) ),
				self::block( 'core/block', array( '' ), array(), array( 'ref' => 12 ) ),
				self::block( 'core/cover', array( '<div>', '</div>' ), array( self::paragraph( 'Inside an unsupported container' ) ) ),
				self::block( 'core/paragraph', array( '<p>Visible<script>alert(1)</script><style>p{}</style></p>' ) ),
			)
		);

		$this->assertSame(
			"Acro & balance\n\nLine one\nline two \u{201C}quoted\u{201D}\n\nBring water\nShoes\nClean soles\n\nIn a column\n\nBreathe.\n\nA teacher\n\nVisible",
			CampaignLinkedSections::text( $group )
		);
	}
}
