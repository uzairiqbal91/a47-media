import type React from 'react';

export type Anchor =
  | 'top-left'
  | 'top-center'
  | 'top-right'
  | 'center-left'
  | 'center'
  | 'center-right'
  | 'bottom-left'
  | 'bottom-center'
  | 'bottom-right';

export interface Position {
  x: number | string;
  y: number | string;
  anchor: Anchor;
  width?: number | string;
  height?: number | string;
}

export type PositionPreset = keyof typeof positions;

export const positions = {
  'lower-third': { x: '5%', y: '82%', anchor: 'bottom-left' as const, width: '90%' },
  'top-bar': { x: '50%', y: '5%', anchor: 'top-center' as const, width: '80%' },
  center: { x: '50%', y: '50%', anchor: 'center' as const },
  headline: { x: '50%', y: '20%', anchor: 'top-center' as const, width: '80%' },
  'caption-bottom': { x: '50%', y: '85%', anchor: 'bottom-center' as const, width: '90%' },
  'watermark-tr': { x: '95%', y: '5%', anchor: 'top-right' as const },
  'watermark-tl': { x: '5%', y: '5%', anchor: 'top-left' as const },
  'data-center': { x: '50%', y: '45%', anchor: 'center' as const, width: '70%' },
} as const;

/** Convert a Position spec into absolute CSS positioning styles */
export function positionToStyle(pos: Position): React.CSSProperties {
  const style: React.CSSProperties = {
    position: 'absolute',
  };

  // Set width/height if specified
  if (pos.width) style.width = pos.width;
  if (pos.height) style.height = pos.height;

  // Map anchor to CSS positioning
  const [vAnchor, hAnchor] = parseAnchor(pos.anchor);

  // Horizontal
  if (hAnchor === 'left') {
    style.left = pos.x;
  } else if (hAnchor === 'right') {
    style.right = typeof pos.x === 'string' ? `calc(100% - ${pos.x})` : undefined;
  } else {
    // center
    style.left = pos.x;
    style.transform = 'translateX(-50%)';
  }

  // Vertical
  if (vAnchor === 'top') {
    style.top = pos.y;
  } else if (vAnchor === 'bottom') {
    style.bottom = typeof pos.y === 'string' ? `calc(100% - ${pos.y})` : undefined;
  } else {
    // center
    style.top = pos.y;
    const existingTransform = style.transform || '';
    style.transform = existingTransform
      ? `${existingTransform} translateY(-50%)`
      : 'translateY(-50%)';
  }

  return style;
}

function parseAnchor(anchor: Anchor): ['top' | 'center' | 'bottom', 'left' | 'center' | 'right'] {
  const parts = anchor.split('-');
  if (parts.length === 1) return ['center', 'center'];
  return [parts[0] as 'top' | 'center' | 'bottom', parts[1] as 'left' | 'center' | 'right'];
}
