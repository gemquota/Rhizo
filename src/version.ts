/**
 * App version info, shown in the settings/control drawer footer.
 * Bump APP_VERSION / TRANCHE each tranche; snapshot format and grid
 * dimensions are read from their owning modules so they cannot drift.
 */
import { GRID_H, GRID_W, WORLD_H, WORLD_W } from './simulation/types';
import { SNAPSHOT_VERSION } from './simulation/snapshot';

export const APP_VERSION = '0.8.0';
export const TRANCHE = 8;

export const VERSION_INFO = {
  app: APP_VERSION,
  tranche: TRANCHE,
  snapshotVersion: SNAPSHOT_VERSION,
  grid: `${GRID_W}x${GRID_H}`,
  world: `${WORLD_W}x${WORLD_H}`,
  label: `Rhizosphere v${APP_VERSION} · tranche ${TRANCHE} · grid ${GRID_W}×${GRID_H} · snapshot v${SNAPSHOT_VERSION}`,
} as const;
