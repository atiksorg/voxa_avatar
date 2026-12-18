import type { AvatarAppearanceConfig } from '../contracts/appearance.js';
import type { AvatarPose, RenderMotionState, TimedPoseFrame } from '../contracts/pose.js';

export type { AvatarAppearanceConfig, AvatarPose, RenderMotionState, TimedPoseFrame };

/**
 * Vertex kinds:
 * 0 = face surface, brows, eyelids
 * 1 = iris, sclera, catchlights
 * 2 = free silhouette particles
 * 3 = lip margins (articulated)
 * 4 = inner mouth cavity / teeth
 * 5 = procedural 3D hair strands (moves with head + soft strand sway)
 * 6 = procedural 3D facial hair (beard/mustache articulated with jaw & lips)
 * 7 = procedural 3D glasses (rigid head-mounted frames & lens sheen)
 */
export interface AvatarPoint {
  x: number;
  y: number;
  z: number;
  lum: number;
  size: number;
  kind: number;
  phase: number;
  rate: number;
  red: number;
  green: number;
  blue: number;
  lid: number;
  dx: number;
  dy: number;
  dy2: number;
  jaw: number;
  round: number;
  fw: number;
  roll: number;
  smile: number;
  brow: number;
}
