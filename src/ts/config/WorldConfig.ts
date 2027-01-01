/**
 * Single source of truth for CRAY BOX world dimensions, architectural scale,
 * flat-base island elevation, lighting/shadow bounds, fog, sky, and water tokens.
 */

export const WorldConfig = {
	/** Horizontal world span along both X and Z axes (metres). */
	WORLD_SIZE: 8000,
	/** Half-width of the playable world (metres). */
	WORLD_HALF: 4000,
	/** Official sea-level elevation (metres). */
	SEA_LEVEL: 0.0,
	/** Flat GTA-style base elevation for Southeast BOX main island (metres). */
	ISLAND_BASE_Y: 2.0,
	/** Open-ocean floor elevation below sea level (metres). */
	SEABED_DEPTH: -12.0,
	/** Narrow northern canal bed elevation below sea level (metres). */
	CANAL_DEPTH: -3.5,
	/** Distance inland from the shoreline where the sandy beach reaches ISLAND_BASE_Y (metres). */
	BEACH_INLAND_DIST: 95,
	/** Distance seaward from the shoreline where seabed reaches shallow floor (metres). */
	BEACH_SEAWARD_DIST: 110,
	/** Half-width of the carved northern water canal at sea level (metres). */
	CANAL_HALF_WIDTH: 52,
	/** Maximum terrain elevation above sea level (reserved for future islands/hills). */
	MAX_ELEVATION: 420,
	/** Heightfield resolution (160 cells => 161 x 161 vertices, 50 m spacing). */
	GRID_RES: 160,
	/** Blueprint analysis resolution (8000 m / 512 px ≈ 15.6 m per pixel). */
	ANALYSIS_RES: 512,
	/** Static terrain diffuse texture size (px). */
	TERRAIN_TEXTURE_RES: 512,
	/** Static ocean depth/shoreline texture size (px). */
	OCEAN_TEXTURE_RES: 512,

	/** Real-world architectural & entity scale standards (metres). */
	LANE_WIDTH: 4.0,
	FLOOR_HEIGHT: 3.5,
	SIDEWALK_CURB: 0.18,
	CAR_LENGTH: 4.5,
	PLAYER_HEIGHT: 1.8,
	BRIDGE_DECK_Y: 35,

	/** Spatial streaming grid (metres / seconds). */
	CHUNK_SIZE: 250,
	CHUNK_UPDATE_INTERVAL: 0.5,
	/** Out-of-bounds margin past WORLD_HALF before respawn (metres). */
	OUT_OF_BOUNDS_MARGIN: 250,

	/** Camera frustum & sky dome bounds (metres). Sky sits safely inside CAMERA_FAR. */
	CAMERA_NEAR: 0.25,
	CAMERA_FAR: 6500,
	CAMERA_FOV: 72,
	SKY_DOME_RADIUS: 5800,
	/** Lightweight sky dome segments (exact 16x12 budget). */
	SKY_SEGMENTS_W: 16,
	SKY_SEGMENTS_H: 12,
	/** Single ocean plane span & low segment count (GPU GLSL shader only). */
	OCEAN_PLANE_SIZE: 13000,
	OCEAN_SEGMENTS: 16,

	/** Single-cascade sun shadow box half-size following the player (56 x 56 m). */
	SUN_SHADOW_HALF: 28,
	SUN_SHADOW_DISTANCE: 120,
	SUN_SHADOW_MAP_DESKTOP: 1024,
	SUN_SHADOW_MAP_MOBILE: 512,

	/** Golden Hour sunset atmospheric fog locked to warm horizon haze. */
	FOG_COLOR: 0xeaa068,
	FOG_DENSITY: 0.00022,

	/** Golden Hour sunset sky & sun colour palette (sRGB hex). */
	SKY_TOP_COLOR: 0x263868,
	SKY_MID_COLOR: 0x8f6288,
	SKY_HORIZON_COLOR: 0xf2a15c,
	SUN_COLOR: 0xffb347,

	/** Ocean depth colour palette (sRGB hex). */
	WATER_SHALLOW_COLOR: 0x2ecad3,
	WATER_MID_COLOR: 0x167fa8,
	WATER_DEEP_COLOR: 0x0b396b,
	WATER_FOAM_COLOR: 0xeaf8fc,
} as const;

export type WorldConfigType = typeof WorldConfig;

/** Distance between adjacent heightfield vertices (metres). */
export const GRID_CELL_SIZE = WorldConfig.WORLD_SIZE / WorldConfig.GRID_RES;

/** Validate that geometric, camera, sky, and ocean bounds cannot clip or z-fight. */
export function validateWorldConfig(cfg: WorldConfigType = WorldConfig): string[] {
	const issues: string[] = [];
	if (cfg.WORLD_HALF !== cfg.WORLD_SIZE / 2) {
		issues.push('WORLD_HALF must equal WORLD_SIZE / 2');
	}
	if (cfg.SKY_DOME_RADIUS >= cfg.CAMERA_FAR) {
		issues.push('SKY_DOME_RADIUS must be strictly smaller than CAMERA_FAR');
	}
	if (cfg.CAMERA_FAR / cfg.CAMERA_NEAR > 50000) {
		issues.push('Depth buffer ratio (CAMERA_FAR / CAMERA_NEAR) exceeds 50000:1');
	}
	if (cfg.GRID_RES <= 0 || cfg.ANALYSIS_RES <= 0) {
		issues.push('GRID_RES and ANALYSIS_RES must be positive');
	}
	if (cfg.ISLAND_BASE_Y <= cfg.SEA_LEVEL) {
		issues.push('ISLAND_BASE_Y must sit above SEA_LEVEL');
	}
	if (cfg.CANAL_DEPTH >= cfg.SEA_LEVEL) {
		issues.push('CANAL_DEPTH must lie below SEA_LEVEL');
	}
	if (cfg.SKY_SEGMENTS_W > 24 || cfg.SKY_SEGMENTS_H > 16) {
		issues.push('Sky dome segments exceed lightweight budget');
	}
	if (cfg.OCEAN_TEXTURE_RES > 1024 || cfg.GRID_RES > 256) {
		issues.push('Terrain/ocean budget exceeds lightweight target');
	}
	return issues;
}

/** Check whether a world coordinate lies outside the playable bounds. */
export function isOutsideWorldBounds(
	x: number,
	y: number,
	z: number,
	cfg: WorldConfigType = WorldConfig
): boolean {
	const limit = cfg.WORLD_HALF + cfg.OUT_OF_BOUNDS_MARGIN;
	return Math.abs(x) > limit || Math.abs(z) > limit || y < -60;
}
