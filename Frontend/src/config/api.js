const normalizeBase = (value) => String(value || "").trim().replace(/\/+$/, "");

const FALLBACK_API_BASE_URL = "http://10.1.41.97:8000";

export const API_BASE_URL = normalizeBase(process.env.EXPO_PUBLIC_API_BASE_URL || FALLBACK_API_BASE_URL);
export const API_PREFIX = `${API_BASE_URL}/api`;

export const AUTH_BASE_URL = `${API_PREFIX}/auth`;
export const DRIVER_BASE_URL = `${API_PREFIX}/driver`;
export const PICKUP_BASE_URL = `${API_PREFIX}/pickup`;
export const LOCATION_BASE_URL = `${API_PREFIX}/location`;
export const ADMIN_BASE_URL = `${API_PREFIX}/admin`;
export const NOTIFICATION_BASE = `${API_PREFIX}/notifications`;

