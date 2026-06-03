const EARTH_RADIUS_KM = 6371;

const toRadians = (deg) => (deg * Math.PI) / 180;

const toNumberOrNull = (value) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

const haversineDistanceKm = (start, end) => {
  const lat1 = toNumberOrNull(start?.lat ?? start?.latitude);
  const lng1 = toNumberOrNull(start?.lng ?? start?.longitude);
  const lat2 = toNumberOrNull(end?.lat ?? end?.latitude);
  const lng2 = toNumberOrNull(end?.lng ?? end?.longitude);

  if (lat1 === null || lng1 === null || lat2 === null || lng2 === null) return null;

  const dLat = toRadians(lat2 - lat1);
  const dLng = toRadians(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(lat1)) * Math.cos(toRadians(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_KM * c;
};

const estimateEtaMinutes = (distanceKm, speedKmh) => {
  if (!Number.isFinite(distanceKm) || distanceKm < 0) return null;
  if (!Number.isFinite(speedKmh) || speedKmh <= 0) return null;
  const minutes = (distanceKm / speedKmh) * 60;
  if (!Number.isFinite(minutes)) return null;
  return Math.max(1, Math.round(minutes));
};

module.exports = {
  haversineDistanceKm,
  estimateEtaMinutes,
  toNumberOrNull,
};
