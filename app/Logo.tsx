/**
 * The OffGrid logo: a white mountain on a forest-green tile, a dashed trail
 * winding up to a location pin at the summit, and a small "no signal" mark
 * (the point of the app: it still works up there). Drawn with
 * react-native-svg so it's crisp at any size; app/assets/logo.svg is the same
 * drawing, used to generate the app icon and favicon.
 */
import Svg, { Circle, Defs, G, LinearGradient, Path, Rect, Stop } from 'react-native-svg';

export const BRAND = {
  green: '#1f6b45',
  greenDark: '#164f33',
  greenLight: '#3f9b6a',
  mint: '#e7f4ec',
  white: '#ffffff',
};

export function Logo({ size = 96, tile = true }: { size?: number; tile?: boolean }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 512 512" accessibilityLabel="OffGrid logo">
      <Defs>
        <LinearGradient id="og-bg" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={BRAND.greenLight} />
          <Stop offset="1" stopColor={BRAND.greenDark} />
        </LinearGradient>
      </Defs>
      {tile && <Rect x="0" y="0" width="512" height="512" rx="112" fill="url(#og-bg)" />}
      {/* back ridge */}
      <Path d="M40 404 L178 246 L246 316 L330 214 L472 404 Z" fill={BRAND.white} opacity={0.35} />
      {/* main peak */}
      <Path d="M72 420 L262 150 L452 420 Z" fill={BRAND.white} />
      {/* snow line */}
      <Path d="M210 224 L262 150 L314 224 L288 210 L262 236 L236 210 Z" fill={BRAND.mint} />
      {/* winding trail to the summit */}
      <Path
        d="M168 420 C 214 380, 318 382, 300 338 C 284 300, 214 308, 236 268 C 252 240, 266 226, 262 196"
        fill="none"
        stroke={BRAND.green}
        strokeWidth={14}
        strokeLinecap="round"
        strokeDasharray="4 26"
      />
      {/* summit pin */}
      <G>
        <Path d="M262 74 C 236 74, 218 94, 218 118 C 218 148, 262 188, 262 188 C 262 188, 306 148, 306 118 C 306 94, 288 74, 262 74 Z" fill={BRAND.white} stroke={BRAND.green} strokeWidth={10} />
        <Circle cx="262" cy="118" r="15" fill={BRAND.green} />
      </G>
      {/* "no signal" mark, top right */}
      <G opacity={0.95}>
        <Rect x="384" y="112" width="14" height="22" rx="4" fill={BRAND.white} />
        <Rect x="406" y="98" width="14" height="36" rx="4" fill={BRAND.white} />
        <Rect x="428" y="84" width="14" height="50" rx="4" fill={BRAND.white} />
        <Path d="M378 88 L452 140" stroke={BRAND.greenDark} strokeWidth={20} strokeLinecap="round" />
        <Path d="M378 88 L452 140" stroke={BRAND.white} strokeWidth={9} strokeLinecap="round" />
      </G>
    </Svg>
  );
}
