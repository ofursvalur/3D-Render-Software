// Where the sun is for a place, date and time, for shadow studies. Accurate to about a degree, enough for
// pictures: solar time (no time zones or equation of time), a simple declination formula.

const rad = Math.PI / 180;

/** Day of the year (1..365) of a month (1..12) and day. */
export function dayOfYear(month, day) {
  const days = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return days.slice(0, month - 1).reduce((s, d) => s + d, 0) + day;
}

/**
 * The sun seen from latitude lat (degrees, north positive) on day N at solar hour h (12 = noon).
 * Returns { altitude, azimuth } in degrees; azimuth clockwise from north (90 = east, 180 = south).
 */
export function sunPosition(lat, N, h) {
  const decl = 23.44 * Math.sin(((360 / 365) * (284 + N)) * rad);
  const H = 15 * (h - 12); // hour angle: negative in the morning
  const phi = lat * rad, d = decl * rad, ha = H * rad;
  const sinAlt = Math.sin(phi) * Math.sin(d) + Math.cos(phi) * Math.cos(d) * Math.cos(ha);
  const altitude = Math.asin(Math.max(-1, Math.min(1, sinAlt))) / rad;
  // Azimuth from south, then turned to be from north.
  const az = Math.atan2(Math.sin(ha), Math.cos(ha) * Math.sin(phi) - Math.tan(d) * Math.cos(phi)) / rad + 180;
  return { altitude, azimuth: ((az % 360) + 360) % 360 };
}

/**
 * Direction towards the sun in the scene (x = plan right, y up, z = plan down) for sun settings
 * { lat, month, day, hour, north } — north: degrees clockwise from the top of the plan to north.
 */
export function sunDirection(sun) {
  const { altitude, azimuth } = sunPosition(sun.lat ?? 64.1, dayOfYear(sun.month ?? 6, sun.day ?? 21), sun.hour ?? 14);
  const a = (azimuth + (sun.north || 0)) * rad, alt = Math.max(altitude, 2) * rad;
  return { x: Math.sin(a) * Math.cos(alt), y: Math.sin(alt), z: -Math.cos(a) * Math.cos(alt), altitude, azimuth };
}

const COMPASS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
/** "35° up, from the south-west" */
export function describeSun(altitude, azimuth) {
  if (altitude < 0) return 'below the horizon (shown low, as at sunset)';
  return `${Math.round(altitude)}° up, from the ${COMPASS[Math.round(azimuth / 45) % 8]}`;
}
