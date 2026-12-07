/**
 * The OffGrid logo (designed by Lexi): mountains, pines and a winding trail under a location
 * arc, with the OFFGRID wordmark (a compass in the O).
 *
 * - assets/icon.png (and favicon, Android icons): the simple square logo,
 *   what you tap on the phone to open OffGrid.
 * - assets/logo-full.jpg: the full logo with the hiker and the tagline "Go off
 *   grid. Never out of reach.", on the landing page.
 * - assets/logo-wordmark.jpg: the same without the tagline, in the header.
 *
 * Both logo images sit on the brand cream (BRAND.cream), so put them on that
 * colour and they blend in.
 */
import { Image } from 'react-native';

/** Colours taken from the logo. */
export const BRAND = {
  green: '#48664c', // pines and GRID
  greenDark: '#334a37',
  greenLight: '#6f8d6c',
  mint: '#e6efe3',
  cream: '#fdf4e3', // the logo's background
  slate: '#7584a1', // mountains and OFF
  brown: '#8f6f4e', // the location pin
  white: '#ffffff',
};

const FULL = require('./assets/logo-full.jpg');
const WORDMARK = require('./assets/logo-wordmark.jpg');

/** The full logo with the hiker and tagline (landing page). */
export function FullLogo({ width = 360 }: { width?: number }) {
  return <Image source={FULL} accessibilityLabel="OffGrid: Go off grid. Never out of reach." style={{ width, height: (width * 524) / 900 }} resizeMode="contain" />;
}

/** The logo without the tagline, for the header. */
export function Wordmark({ height = 46 }: { height?: number }) {
  return <Image source={WORDMARK} accessibilityLabel="OffGrid" style={{ height, width: (height * 420) / 219 }} resizeMode="contain" />;
}
