/**
 * Colours for the texture-free "grey model" display mode.
 *
 * Kept together so the terrain and the buildings can be tuned against each other:
 * the relief in this mode is readable only from shading, so the two tones have to stay
 * far enough apart that building volumes do not sink into flat ground.
 */

/** Terrain in "No Texture (Grey Model)" mode. Slightly darker than the buildings. */
export const TERRAIN_GREY = 0xb8b8b8;

/** Buildings, in every mode — unchanged from the per-building materials they replaced. */
export const BUILDING_GREY = 0xcccccc;
