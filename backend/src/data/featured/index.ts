import { LandmarkPhoto, Trail } from '@offgrid/shared';
// Built by `npm run data:featured` (backend/scripts/buildFeaturedTrails.ts) from
// OpenStreetMap, Open-Meteo elevation and Wikimedia Commons. Easy to hard:
import walden from './walden-pond.json';
import noanet from './noanet-peak.json';
import blueHills from './blue-hills-great-blue-hill.json';
import fells from './middlesex-fells-skyline.json';
import wachusett from './wachusett-summit.json';

export const FEATURED: { trail: Trail; photos: LandmarkPhoto[] }[] = [walden, noanet, blueHills, fells, wachusett].map((f) => ({
  trail: f.trail as Trail,
  photos: f.photos as LandmarkPhoto[],
}));
