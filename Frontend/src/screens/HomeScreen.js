import React, { useState, useEffect, useCallback, useRef } from "react";
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  ActivityIndicator,
  Alert,
  Modal,
} from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { Ionicons, MaterialIcons } from "@expo/vector-icons";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Location from "expo-location";
import * as WebBrowser from "expo-web-browser";
import PolylineDecoder from "@mapbox/polyline";
import MapComponent from "../components/MapComponent";
import { AUTH_BASE_URL, DRIVER_BASE_URL, LOCATION_BASE_URL, PICKUP_BASE_URL } from "../config/api";

const BASE_URL = AUTH_BASE_URL;
const DRIVER_URL = DRIVER_BASE_URL;
const PICKUP_URL = PICKUP_BASE_URL;
const GOOGLE_MAPS_KEY = "AIzaSyCFCwUaKAG8Jn9qbNVv1X30z_woGbb-I38";
const LIVE_REFRESH_MS = 12000;

const getStatusStyles = (status) => {
  if (status === "Empty") return { statusColor: "#D1FAE5", statusTextColor: "#065F46" };
  if (status === "Half") return { statusColor: "#FEF3C7", statusTextColor: "#92400E" };
  return { statusColor: "#FEE2E2", statusTextColor: "#991B1B" };
};

const safeCoord = (coord) => {
  const lat = Number(coord?.lat ?? coord?.latitude);
  const lng = Number(coord?.lng ?? coord?.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return { latitude: lat, longitude: lng };
};

const normalizeDriver = (driver) => {
  const status = driver?.status || "Empty";
  const styles = getStatusStyles(status);
  const fromName = driver?.route?.from?.name ?? driver?.route?.from ?? "Unknown";
  const toName = driver?.route?.to?.name ?? driver?.route?.to ?? "Unknown";
  const trackMeta = driver?.tracking || {};

  return {
    id: driver?.busId || driver?._id || driver?.id,
    driverId: driver?._id || driver?.driverId || driver?.id,
    route: `${fromName} - ${toName}`,
    routeFromCoord: safeCoord(driver?.route?.from),
    routeToCoord: safeCoord(driver?.route?.to),
    status,
    isOnline: !!driver?.isOnline,
    isTrackable: !!trackMeta?.isTrackable,
    etaMinutes: Number.isFinite(trackMeta?.etaToDestinationMinutes) ? trackMeta.etaToDestinationMinutes : null,
    destinationDistanceKm: Number.isFinite(trackMeta?.destinationDistanceKm) ? trackMeta.destinationDistanceKm : null,
    pickupDistanceKm: Number.isFinite(trackMeta?.pickupDistanceKm) ? trackMeta.pickupDistanceKm : null,
    progressPercent: Number.isFinite(trackMeta?.progressPercent) ? trackMeta.progressPercent : null,
    speedKmh: Number.isFinite(trackMeta?.speedKmh) ? trackMeta.speedKmh : null,
    currentLocation: safeCoord(driver?.liveLocation),
    ...styles,
  };
};

const formatEta = (minutes) => {
  if (!Number.isFinite(minutes) || minutes <= 0) return "ETA unavailable";
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
};

const formatDistance = (km) => {
  if (!Number.isFinite(km)) return "--";
  if (km < 1) return `${Math.round(km * 1000)} m`;
  return `${km.toFixed(1)} km`;
};

const formatMinorAmount = (amount, currency = "pkr") => {
  const cents = Number(amount);
  if (!Number.isFinite(cents) || cents <= 0) return "--";
  try {
    return new Intl.NumberFormat("en-PK", {
      style: "currency",
      currency: String(currency || "pkr").toUpperCase(),
      maximumFractionDigits: 0,
    }).format(cents / 100);
  } catch (_e) {
    return `PKR ${(cents / 100).toFixed(0)}`;
  }
};

const popupSeatsSanitized = (value) => String(value || "").replace(/[^0-9]/g, "");

const HomeScreen = () => {
  const [fromLocation, setFromLocation] = useState("");
  const [toLocation, setToLocation] = useState("");
  const [name, setName] = useState("");
  const [userType, setUserType] = useState("");

  const [fromOptions, setFromOptions] = useState([]);
  const [loadingFromOptions, setLoadingFromOptions] = useState(false);
  const [fromOptionsError, setFromOptionsError] = useState(null);
  const [showFromDropdown, setShowFromDropdown] = useState(false);
  const [selectedFromId, setSelectedFromId] = useState(null);

  const [toOptions, setToOptions] = useState([]);
  const [loadingToOptions, setLoadingToOptions] = useState(false);
  const [toOptionsError, setToOptionsError] = useState(null);
  const [showToDropdown, setShowToDropdown] = useState(false);
  const [selectedToId, setSelectedToId] = useState(null);

  const [searchResults, setSearchResults] = useState([]);
  const [loadingSearch, setLoadingSearch] = useState(false);
  const [searchError, setSearchError] = useState(null);
  const [searchPerformed, setSearchPerformed] = useState(false);

  const [availableBuses, setAvailableBuses] = useState([]);
  const [loadingAvailable, setLoadingAvailable] = useState(false);
  const [availableError, setAvailableError] = useState(null);

  const [fromCoord, setFromCoord] = useState(null);
  const [toCoord, setToCoord] = useState(null);
  const [routeCoords, setRouteCoords] = useState([]);
  const [locPermissionChecked, setLocPermissionChecked] = useState(false);

  const [trackedBusId, setTrackedBusId] = useState(null);
  const [trackedBus, setTrackedBus] = useState(null);
  const [loadingTracking, setLoadingTracking] = useState(false);
  const [trackingError, setTrackingError] = useState(null);

  const [pickupModalVisible, setPickupModalVisible] = useState(false);
  const [selectedBusForPickup, setSelectedBusForPickup] = useState(null);
  const [pickupPassengerName, setPickupPassengerName] = useState("");
  const [pickupStopLabel, setPickupStopLabel] = useState("");
  const [pickupSeats, setPickupSeats] = useState("1");
  const [pickupLocation, setPickupLocation] = useState(null);
  const [pickupLoadingLocation, setPickupLoadingLocation] = useState(false);
  const [submittingPickup, setSubmittingPickup] = useState(false);
  const [processingPayment, setProcessingPayment] = useState(false);
  const [farePreview, setFarePreview] = useState(null);
  const [farePreviewLoading, setFarePreviewLoading] = useState(false);
  const [farePreviewError, setFarePreviewError] = useState("");
  const [passengerOfferAmount, setPassengerOfferAmount] = useState(0);
  const passengerOfferRef = useRef(0);

  // Active request tracking for real-time fare negotiation polling
  const [activeRequest, setActiveRequest] = useState(null);
  const [pollingRequest, setPollingRequest] = useState(false);
  const activeRequestPollRef = useRef(null);
  const fareLockedAlertShownRef = useRef(false);

  // Live tracking: real-time passenger location and ETA to pickup
  const [livePassengerLocation, setLivePassengerLocation] = useState(null);
  const [etaToPassengerMinutes, setEtaToPassengerMinutes] = useState(null);
  const [distanceToPassengerKm, setDistanceToPassengerKm] = useState(null);
  const liveLocationIntervalRef = useRef(null);
  const trackedBusRef = useRef(null);
  const mapRef = useRef(null);

  const fetchName = async () => {
    try {
      const storedUserJson = await AsyncStorage.getItem("user");
      if (storedUserJson) {
        try {
          const parsed = JSON.parse(storedUserJson);
          if (parsed?.name) setName(parsed.name);
          if (parsed?.userType) setUserType(String(parsed.userType));
        } catch (_e) { }
      }

      const token = await AsyncStorage.getItem("accessToken");
      let userId = await AsyncStorage.getItem("userId");
      if (!userId && storedUserJson) {
        try {
          const parsed = JSON.parse(storedUserJson);
          userId = parsed?._id || parsed?.id;
        } catch (_e) { }
      }
      if (!userId || !token) return;

      const res = await fetch(`${BASE_URL}/${userId}`, { headers: { Authorization: `Bearer ${token}` } });
      const data = await res.json();
      if (!res.ok) return;
      const user = (data.result && data.result.user) || data.user;
      if (user?.name) setName(user.name);
      if (user?.userType) setUserType(String(user.userType));
    } catch (err) {
      console.error("Home fetch user error:", err);
    }
  };

  const primeLocation = useCallback(async () => {
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      setLocPermissionChecked(true);
      if (status !== "granted") return;
    } catch (_e) {
      setLocPermissionChecked(true);
    }
  }, []);

  const fetchFromLocations = async () => {
    setLoadingFromOptions(true);
    setFromOptionsError(null);
    try {
      const token = await AsyncStorage.getItem("accessToken");
      if (!token) {
        setFromOptionsError("Not logged in");
        setFromOptions([]);
        return;
      }
      const res = await fetch(`${LOCATION_BASE_URL}/from`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.status === 401) {
        setFromOptionsError("Authentication required");
        setFromOptions([]);
        return;
      }
      const data = await res.json();
      const arr = Array.isArray(data) ? data : data.data ?? data.locations ?? data.result ?? [];
      const normalized = (Array.isArray(arr) ? arr : []).map((item, idx) => ({
        id: item.id ?? item._id ?? String(idx + 1),
        name: item.name ?? item.location ?? item.title ?? `Location ${idx + 1}`,
        lat: item.lat ?? item.latitude ?? null,
        lng: item.lng ?? item.longitude ?? null,
      }));
      setFromOptions(normalized);
    } catch (err) {
      setFromOptionsError(err.message || "Failed to load locations");
      setFromOptions([]);
    } finally {
      setLoadingFromOptions(false);
    }
  };

  const fetchToLocations = async () => {
    setLoadingToOptions(true);
    setToOptionsError(null);
    try {
      const token = await AsyncStorage.getItem("accessToken");
      if (!token) {
        setToOptionsError("Not logged in");
        setToOptions([]);
        return;
      }
      const res = await fetch(`${LOCATION_BASE_URL}/to`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.status === 401) {
        setToOptionsError("Authentication required");
        setToOptions([]);
        return;
      }
      const data = await res.json();
      const arr = Array.isArray(data) ? data : data.data ?? data.locations ?? data.result ?? [];
      const normalized = (Array.isArray(arr) ? arr : []).map((item, idx) => ({
        id: item.id ?? item._id ?? String(idx + 1),
        name: item.name ?? item.location ?? item.title ?? `Destination ${idx + 1}`,
        lat: item.lat ?? item.latitude ?? null,
        lng: item.lng ?? item.longitude ?? null,
      }));
      setToOptions(normalized);
    } catch (err) {
      setToOptionsError(err.message || "Failed to load destinations");
      setToOptions([]);
    } finally {
      setLoadingToOptions(false);
    }
  };

  const fetchAvailableBuses = async () => {
    setLoadingAvailable(true);
    setAvailableError(null);
    try {
      const token = await AsyncStorage.getItem("accessToken");
      if (!token) {
        setAvailableError("Not logged in");
        setAvailableBuses([]);
        return;
      }
      const res = await fetch(`${DRIVER_URL}?includeOffline=false&includeFull=false`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      if (!res.ok) {
        setAvailableError(data.message || "Failed to fetch buses");
        setAvailableBuses([]);
        return;
      }
      const list = Array.isArray(data.data) ? data.data : [];
      setAvailableBuses(list.map(normalizeDriver));
    } catch (err) {
      setAvailableError(err.message || "Failed to load available buses");
      setAvailableBuses([]);
    } finally {
      setLoadingAvailable(false);
    }
  };

  const geocodeAddress = async (text) => {
    try {
      const token = await AsyncStorage.getItem("accessToken");
      if (!token) throw new Error("Not authenticated");

      const res = await fetch(`${LOCATION_BASE_URL}/geocode`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ address: text }),
      });

      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.message || "Location not found");

      return {
        latitude: data.data.latitude,
        longitude: data.data.longitude,
      };
    } catch (error) {
      console.error("Geocode error:", error);
      throw error;
    }
  };

  const fetchRoutePolyline = async (origin, dest) => {
    try {
      const token = await AsyncStorage.getItem("accessToken");
      if (!token) {
        console.error("Not authenticated for directions");
        return [];
      }

      const res = await fetch(`${LOCATION_BASE_URL}/directions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          originLat: origin.latitude,
          originLng: origin.longitude,
          destinationLat: dest.latitude,
          destinationLng: dest.longitude,
          mode: "driving",
        }),
      });

      if (!res.ok) {
        console.error("Directions API error:", res.status);
        return [];
      }

      const data = await res.json();
      if (!data.success || !data.data?.polylinePoints) return [];

      const PolylineDecoder = require("@mapbox/polyline");
      const decoded = PolylineDecoder.decode(data.data.polylinePoints);
      return decoded.map(([lat, lng]) => ({ latitude: lat, longitude: lng }));
    } catch (error) {
      console.error("Route fetch error:", error);
      return [];
    }
  };

  const assignRouteCoordsFromSelections = async () => {
    const selectedFromObj = selectedFromId ? fromOptions.find((o) => String(o.id) === String(selectedFromId)) : null;
    const selectedToObj = selectedToId ? toOptions.find((o) => String(o.id) === String(selectedToId)) : null;
    let origin = null;
    let dest = null;

    if (selectedFromObj?.lat != null && selectedFromObj?.lng != null) {
      origin = { latitude: selectedFromObj.lat, longitude: selectedFromObj.lng };
    }
    if (selectedToObj?.lat != null && selectedToObj?.lng != null) {
      dest = { latitude: selectedToObj.lat, longitude: selectedToObj.lng };
    }

    if (!origin || !dest) {
      const fromText = selectedFromObj?.name || fromLocation;
      const toText = selectedToObj?.name || toLocation;
      if (fromText && toText) {
        try {
          if (!origin) origin = await geocodeAddress(fromText);
          if (!dest) dest = await geocodeAddress(toText);
        } catch (_e) { }
      }
    }

    if (origin && dest) {
      setFromCoord(origin);
      setToCoord(dest);
      const poly = await fetchRoutePolyline(origin, dest);
      setRouteCoords(poly || []);
    }
  };

  const searchRoutes = async () => {
    if ((!selectedFromId && !fromLocation) || (!selectedToId && !toLocation)) {
      setSearchError("Please select both start and destination");
      setSearchPerformed(false);
      Alert.alert("Validation", "Please select both start and destination");
      return;
    }

    setLoadingSearch(true);
    setSearchError(null);
    setSearchPerformed(true);
    setTrackedBusId(null);
    setTrackedBus(null);

    try {
      const token = await AsyncStorage.getItem("accessToken");
      if (!token) {
        setSearchError("Not logged in");
        setSearchResults([]);
        return;
      }

      const hasIds = selectedFromId && selectedToId;
      const url = hasIds
        ? `${DRIVER_URL}/route/live?fromId=${encodeURIComponent(
          selectedFromId
        )}&toId=${encodeURIComponent(selectedToId)}&includeOffline=true&includeFull=false`
        : `${DRIVER_URL}?includeFull=false`;

      const res = await fetch(url, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      if (!res.ok) {
        setSearchError(data.message || "Failed to search routes");
        setSearchResults([]);
        return;
      }

      const list = Array.isArray(data.data) ? data.data : [];
      setSearchResults(list.map(normalizeDriver));
      await assignRouteCoordsFromSelections();
    } catch (err) {
      setSearchError(err.message || "Search failed");
      setSearchResults([]);
      setRouteCoords([]);
    } finally {
      setLoadingSearch(false);
    }
  };

  // Calculate ETA from bus's current location to passenger's live location
  const calculateEtaToPassenger = useCallback(
    async (busCurrentLocation, passengerLiveLocation) => {
      if (!busCurrentLocation?.latitude || !busCurrentLocation?.longitude ||
          !passengerLiveLocation?.latitude || !passengerLiveLocation?.longitude) {
        console.log("[ETA] Missing location data", { busLoc: busCurrentLocation, passengerLoc: passengerLiveLocation });
        return;
      }

      try {
        const token = await AsyncStorage.getItem("accessToken");
        if (!token) {
          console.error("[ETA] No auth token");
          return;
        }

        const body = {
          originLat: busCurrentLocation.latitude,
          originLng: busCurrentLocation.longitude,
          destinationLat: passengerLiveLocation.latitude,
          destinationLng: passengerLiveLocation.longitude,
          mode: "driving",
        };

        console.log("[ETA] Calculating ETA", body);

        const res = await fetch(`${LOCATION_BASE_URL}/directions`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify(body),
        });

        if (!res.ok) {
          console.error("[ETA] API error:", res.status, res.statusText);
          const errorData = await res.json().catch(() => ({}));
          console.error("[ETA] Error details:", errorData);
          return;
        }

        const data = await res.json();
        console.log("[ETA] API response:", data);

        if (!data.success || !data.data) {
          console.error("[ETA] Invalid response structure");
          return;
        }

        const durationSeconds = data.data.duration || 0;
        const distanceMeters = data.data.distance || 0;
        const etaMinutes = Math.ceil(durationSeconds / 60);
        const distanceKm = (distanceMeters / 1000).toFixed(2);

        console.log(`[ETA] CALCULATED: Distance=${distanceKm}km, Duration=${durationSeconds}s (${etaMinutes}min)`);
        setEtaToPassengerMinutes(etaMinutes);
        setDistanceToPassengerKm(Number(distanceKm));
      } catch (error) {
        console.error("[ETA] Error:", error.message || error);
      }
    },
    []
  );

  // Get passenger's live location
  const getPassengerLiveLocation = useCallback(async () => {
    try {
      const current = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
      });
      return {
        latitude: current.coords.latitude,
        longitude: current.coords.longitude,
      };
    } catch (error) {
      console.error("Get passenger location error:", error);
      return null;
    }
  }, []);

  // Stop passenger live tracking
  const stopPassengerLiveTracking = useCallback(() => {
    if (liveLocationIntervalRef.current) {
      clearInterval(liveLocationIntervalRef.current);
      liveLocationIntervalRef.current = null;
    }
    setLivePassengerLocation(null);
    setEtaToPassengerMinutes(null);
    setDistanceToPassengerKm(null);
    console.log("[TRACKING] Passenger tracking stopped");
  }, []);

  const refreshTrackedBus = useCallback(
    async (driverId) => {
      if (!driverId) return;
      try {
        const token = await AsyncStorage.getItem("accessToken");
        if (!token) return;

        const res = await fetch(`${DRIVER_URL}/${driverId}/live`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        const data = await res.json();
        if (!res.ok) {
          setTrackingError(data.message || "Failed to fetch live bus");
          return;
        }

        const normalized = normalizeDriver(data.driver || data);
        setTrackedBus(normalized);
        trackedBusRef.current = normalized;   // update ref immediately after normalize
        setTrackingError(null);

        // ── PATCH 3a ── Push new bus position to map via ref update
        if (normalized.currentLocation && mapRef.current) {
          mapRef.current.updateBus(normalized.currentLocation);
        }

        setSearchResults((prev) =>
          prev.map((b) => (b.driverId === normalized.driverId ? { ...b, ...normalized } : b))
        );
        setAvailableBuses((prev) =>
          prev.map((b) => (b.driverId === normalized.driverId ? { ...b, ...normalized } : b))
        );

        if (normalized.routeFromCoord && normalized.routeToCoord) {
          setFromCoord(normalized.routeFromCoord);
          setToCoord(normalized.routeToCoord);
          if (!routeCoords.length) {
            const poly = await fetchRoutePolyline(normalized.routeFromCoord, normalized.routeToCoord);
            setRouteCoords(poly || []);
          }
        }
      } catch (e) {
        setTrackingError(e.message || "Unable to refresh live tracking");
      } finally {
        setLoadingTracking(false);
      }
    },
    [routeCoords.length]
  );

  const startTrackingBus = async (bus) => {
    if (!bus?.driverId) return;
    setTrackedBusId(bus.driverId);
    setTrackedBus(bus);
    trackedBusRef.current = bus;
    setLoadingTracking(true);
    setTrackingError(null);
    await refreshTrackedBus(bus.driverId);
  };

  const stopTrackingBus = () => {
    setTrackedBusId(null);
    setTrackedBus(null);
    trackedBusRef.current = null;
    setTrackingError(null);
    stopPassengerLiveTracking();
    if (mapRef.current) {
      mapRef.current.updateBus(null);
    }
  };

  const capturePickupLocation = async () => {
    try {
      setPickupLoadingLocation(true);
      const permission = await Location.requestForegroundPermissionsAsync();
      if (permission.status !== "granted") {
        Alert.alert("Permission Required", "Location permission is required to set pickup stop.");
        return;
      }

      const current = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
      });
      const nextLocation = {
        latitude: current.coords.latitude,
        longitude: current.coords.longitude,
      };
      setPickupLocation(nextLocation);
      if (!pickupStopLabel.trim()) {
        setPickupStopLabel("My Live Stop");
      }
    } catch (error) {
      Alert.alert("Location Error", error.message || "Failed to capture current location");
    } finally {
      setPickupLoadingLocation(false);
    }
  };

  const openPickupModal = async (bus) => {
    // ── Offline bus guard ────────────────────────────────────────────────────
    if (!bus?.isOnline) {
      Alert.alert(
        "🚌 Bus Currently Offline",
        `Bus ${bus?.id || ""} is currently offline on the route:\n${bus?.route || "this route"}\n\nYou cannot book or pay for an offline bus. Please wait until the bus comes online or choose a different bus.`,
        [{ text: "OK", style: "default" }]
      );
      return;
    }
    // ────────────────────────────────────────────────────────────────────────

    setSelectedBusForPickup(bus);
    setPickupPassengerName(name || "");
    setPickupStopLabel("");
    setPickupSeats("1");
    setPickupLocation(null);
    setFarePreview(null);
    setFarePreviewError("");
    setPassengerOfferAmount(0);
    setActiveRequest(null);
    fareLockedAlertShownRef.current = false;

    // Check if passenger already has an active request for this bus
    try {
      const token = await AsyncStorage.getItem("accessToken");
      if (token) {
        const res = await fetch(`${PICKUP_URL}/passenger/alerts`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (res.ok) {
          const data = await res.json();
          const activeList = Array.isArray(data.active) ? data.active : [];
          const existing = activeList.find(
            (r) => bus?.driverId && String(r.driverId) === String(bus.driverId)
          );
          if (existing) {
            setActiveRequest(existing);
            if (isFareLocked(existing) && String(existing?.payment?.status || "") !== "paid") {
              fareLockedAlertShownRef.current = false; // Let the banner handle Pay Now
            }
          }
        }
      }
    } catch (_e) {
      // Silent fail
    }

    setPickupModalVisible(true);
    await capturePickupLocation();
  };

  // ── Helper: stop polling active request ─────────────────────────────────────
  const stopActiveRequestPolling = useCallback(() => {
    if (activeRequestPollRef.current) {
      clearInterval(activeRequestPollRef.current);
      activeRequestPollRef.current = null;
    }
    setPollingRequest(false);
  }, []);

  // ── Helper: run the full Stripe/mock checkout flow for a given requestId ──────
  const resetPickupModalState = useCallback(() => {
    setPickupModalVisible(false);
    setPickupPassengerName("");
    setPickupStopLabel("");
    setPickupSeats("1");
    setPickupLocation(null);
    setSelectedBusForPickup(null);
    setFarePreview(null);
    setFarePreviewError("");
    setPassengerOfferAmount(0);
    setActiveRequest(null);
    fareLockedAlertShownRef.current = false;
    stopActiveRequestPolling();
  }, [stopActiveRequestPolling]);

  const getSelectedDestinationForPickup = useCallback(() => {
    const selectedToObj = selectedToId ? toOptions.find((item) => String(item.id) === String(selectedToId)) : null;
    if (selectedToObj?.lat != null && selectedToObj?.lng != null) {
      return {
        label: selectedToObj.name || "Destination",
        latitude: Number(selectedToObj.lat),
        longitude: Number(selectedToObj.lng),
      };
    }

    if (selectedBusForPickup?.routeToCoord) {
      return {
        label: toLocation || "Route Destination",
        latitude: Number(selectedBusForPickup.routeToCoord.latitude),
        longitude: Number(selectedBusForPickup.routeToCoord.longitude),
      };
    }
    return null;
  }, [selectedBusForPickup, selectedToId, toLocation, toOptions]);

  const clampOfferToFareRange = useCallback((value, fare) => {
    const numeric = Number(value);
    const min = Number(fare?.minPassengerOffer);
    const max = Number(fare?.maxPassengerOffer);
    if (!Number.isFinite(numeric) || !Number.isFinite(min) || !Number.isFinite(max)) return 0;
    if (numeric < min) return min;
    if (numeric > max) return max;
    return Math.round(numeric);
  }, []);

  const fetchFareEstimate = useCallback(
    async ({ preserveOffer = true } = {}) => {
      const normalizedRole = String(userType || "").trim().toLowerCase();
      if (!normalizedRole) return;
      if (normalizedRole !== "passenger") {
        setFarePreview(null);
        setFarePreviewError("Fare estimate is available for Passenger accounts only.");
        return;
      }

      if (!pickupModalVisible || !selectedBusForPickup?.driverId || !pickupLocation?.latitude || !pickupLocation?.longitude) {
        return;
      }

      const destination = getSelectedDestinationForPickup();
      if (!destination?.latitude || !destination?.longitude) {
        setFarePreviewError("Destination coordinates are not available for fare estimate.");
        setFarePreview(null);
        return;
      }

      const seats = Number(popupSeatsSanitized(pickupSeats));
      if (!Number.isFinite(seats) || seats < 1 || seats > 20) return;

      try {
        setFarePreviewLoading(true);
        setFarePreviewError("");
        const token = await AsyncStorage.getItem("accessToken");
        if (!token) {
          setFarePreview(null);
          setFarePreviewError("Please login again.");
          return;
        }

        const res = await fetch(`${PICKUP_URL}/fare/estimate`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify({
            driverId: selectedBusForPickup.driverId,
            pickupLat: pickupLocation.latitude,
            pickupLng: pickupLocation.longitude,
            destinationLat: destination.latitude,
            destinationLng: destination.longitude,
            destinationLabel: destination.label,
            seatsRequested: seats,
            passengerOfferAmount:
              preserveOffer && passengerOfferRef.current > 0 ? passengerOfferRef.current : undefined,
          }),
        });

        const data = await res.json();
        if (!res.ok) {
          setFarePreview(null);
          setFarePreviewError(data.message || "Failed to calculate fare");
          return;
        }

        const fare = data?.fare || null;
        setFarePreview(fare);
        if (!fare) {
          setPassengerOfferAmount(0);
          return;
        }

        if (preserveOffer && passengerOfferRef.current > 0) {
          setPassengerOfferAmount(clampOfferToFareRange(passengerOfferRef.current, fare));
        } else {
          setPassengerOfferAmount(Number(fare.passengerOffer) || Number(fare.estimatedAmount) || 0);
        }
      } catch (error) {
        setFarePreview(null);
        setFarePreviewError(error.message || "Failed to calculate fare");
      } finally {
        setFarePreviewLoading(false);
      }
    },
    [
      clampOfferToFareRange,
      getSelectedDestinationForPickup,
      pickupLocation,
      pickupModalVisible,
      pickupSeats,
      selectedBusForPickup,
      userType,
    ]
  );

  const adjustPassengerOffer = (direction) => {
    if (!farePreview) return;
    const step = Number(farePreview.stepAmount) || 0;
    if (!step) return;
    const current = Number(passengerOfferAmount) || Number(farePreview.passengerOffer) || 0;
    const next = direction === "inc" ? current + step : current - step;
    setPassengerOfferAmount(clampOfferToFareRange(next, farePreview));
  };

  const startTicketPayment = async ({ token, requestId }) => {
    try {
      const checkoutRes = await fetch(`${PICKUP_URL}/${requestId}/payment/checkout-session`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      });
      const checkoutData = await checkoutRes.json();
      if (!checkoutRes.ok) {
        if (checkoutRes.status === 503) {
          throw new Error("Payment service is unavailable. Please try again later or contact support.");
        }
        throw new Error(checkoutData.message || `Payment service error (${checkoutRes.status})`);
      }

      const checkoutUrl = checkoutData?.checkout?.url;
      const sessionId = checkoutData?.checkout?.sessionId;
      if (!checkoutUrl || !sessionId) {
        throw new Error("Invalid payment session created. Please try again.");
      }

      const isMockPayment = !!checkoutData?.checkout?.isMock;

      if (isMockPayment) {
        // Mock mode: simulate payment approval without opening a browser
        await new Promise((resolve) => setTimeout(resolve, 800));
      } else {
        const browserResult = await WebBrowser.openBrowserAsync(checkoutUrl);
        // Only throw if the user explicitly cancelled; some platforms return 'opened'
        if (browserResult?.type === "cancel") {
          throw new Error("Payment was cancelled. Please try again.");
        }
      }

      // Poll until backend confirms payment. Real checkout can take longer on some devices.
      const maxAttempts = isMockPayment ? 8 : 90;
      const pollDelayMs = isMockPayment ? 800 : 2000;
      for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        const confirmRes = await fetch(`${PICKUP_URL}/payment/confirm`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify({ sessionId }),
        });
        const confirmData = await confirmRes.json();

        if (confirmRes.ok) {
          return confirmData?.request || null;
        }

        if (confirmRes.status === 503) {
          throw new Error("Payment confirmation service is unavailable. Your payment may still be processing.");
        }

        const pending =
          confirmRes.status === 409 &&
          typeof confirmData?.message === "string" &&
          (confirmData.message.toLowerCase().includes("not completed") || confirmData.message.toLowerCase().includes("processing"));
        if (pending && attempt < maxAttempts) {
          await new Promise((resolve) => setTimeout(resolve, pollDelayMs));
          continue;
        }

        throw new Error(confirmData.message || `Payment confirmation failed (${confirmRes.status})`);
      }

      throw new Error("Payment confirmation timed out. Open the Tickets screen and refresh in a few seconds.");
    } catch (error) {
      if (error.message && error.message.includes("Network request failed")) {
        throw new Error("Network error. Please check your connection and try again.");
      }
      throw error;
    }
  };

  const isFareLocked = (request) =>
    String(request?.fare?.status || "") === "locked" && Number(request?.fare?.finalAmount) > 0;

  const resumeExistingPayment = useCallback(async (existingRequest, token) => {
    const requestId = existingRequest?.id || existingRequest?._id;
    if (!requestId) {
      Alert.alert("Error", "Could not find the existing request ID.");
      return;
    }
    try {
      setProcessingPayment(true);
      stopActiveRequestPolling();
      const tokenToUse = token || (await AsyncStorage.getItem("accessToken"));
      const paymentResult = await startTicketPayment({ token: tokenToUse, requestId });
      if (paymentResult) {
        Alert.alert("Success", "Payment confirmed! Your ticket has been issued.");
        resetPickupModalState();
      }
    } catch (paymentError) {
      Alert.alert("Payment Failed", paymentError.message || "Failed to process payment.");
    } finally {
      setProcessingPayment(false);
    }
  }, [stopActiveRequestPolling, resetPickupModalState]);

  const cancelAndRetryPickup = async (existingRequest, token) => {
    const requestId = existingRequest?.id || existingRequest?._id;
    if (!requestId) {
      Alert.alert("Error", "Could not find the existing request ID.");
      return;
    }
    try {
      setSubmittingPickup(true);
      const cancelRes = await fetch(`${PICKUP_URL}/${requestId}/cancel`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!cancelRes.ok) {
        const cancelData = await cancelRes.json();
        Alert.alert("Cancel Failed", cancelData.message || "Could not cancel the existing request.");
        return;
      }
      await submitPickupRequest();
    } catch (err) {
      Alert.alert("Error", err.message || "An unexpected error occurred.");
    } finally {
      setSubmittingPickup(false);
    }
  };

  const updatePassengerOfferOnExistingRequest = async (existingRequest, token) => {
    const requestId = existingRequest?.id || existingRequest?._id;
    if (!requestId) {
      Alert.alert("Error", "Could not find request ID.");
      return;
    }

    const offer = Number(passengerOfferAmount || farePreview?.passengerOffer);
    if (!Number.isFinite(offer) || offer <= 0) {
      Alert.alert("Validation", "Please set a valid fare offer first.");
      return;
    }

    try {
      setSubmittingPickup(true);
      const res = await fetch(`${PICKUP_URL}/${requestId}/fare/passenger-offer`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ offerAmountTotal: Math.round(offer) }),
      });
      const data = await res.json();
      if (!res.ok) {
        Alert.alert("Offer Failed", data.message || "Could not update your offer.");
        return;
      }

      const updatedRequest = data?.request;
      if (isFareLocked(updatedRequest)) {
        Alert.alert(
          "Fare Locked",
          "Driver and passenger rates are matched. You can pay now to generate your ticket.",
          [
            { text: "Pay Now", onPress: () => resumeExistingPayment(updatedRequest, token) },
            { text: "Later", style: "cancel" },
          ]
        );
        return;
      }

      Alert.alert("Offer Sent", "Your updated fare offer has been sent to driver.");
    } catch (error) {
      Alert.alert("Error", error.message || "Failed to update offer.");
    } finally {
      setSubmittingPickup(false);
    }
  };

  const acceptDriverOffer = useCallback(async (existingRequest, token) => {
    const requestId = existingRequest?.id || existingRequest?._id;
    if (!requestId) {
      Alert.alert("Error", "Could not find request ID.");
      return;
    }

    try {
      setSubmittingPickup(true);
      const tokenToUse = token || (await AsyncStorage.getItem("accessToken"));
      const res = await fetch(`${PICKUP_URL}/${requestId}/fare/accept`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${tokenToUse}` },
        body: JSON.stringify({ actor: "passenger" }),
      });
      const data = await res.json();
      if (!res.ok) {
        Alert.alert("Accept Failed", data.message || "Could not accept driver fare.");
        return;
      }

      const updatedRequest = data?.request;
      setActiveRequest(updatedRequest);
      fareLockedAlertShownRef.current = true;
      Alert.alert("Fare Locked ✅", "Fare is fixed now. Complete payment to generate e-ticket.", [
        { text: "Pay Now", onPress: () => resumeExistingPayment(updatedRequest, tokenToUse) },
        { text: "Later", style: "cancel" },
      ]);
    } catch (error) {
      Alert.alert("Error", error.message || "Failed to accept driver offer.");
    } finally {
      setSubmittingPickup(false);
    }
  }, [resumeExistingPayment]);

  const submitPickupRequest = async () => {
    if (String(userType || "").trim().toLowerCase() !== "passenger") {
      Alert.alert("Access Denied", "Pickup request and fare negotiation are available for Passenger accounts only.");
      return;
    }
    if (!selectedBusForPickup?.driverId) {
      Alert.alert("Validation", "Selected bus is invalid");
      return;
    }
    if (!pickupPassengerName.trim()) {
      Alert.alert("Validation", "Passenger name is required");
      return;
    }
    if (!pickupLocation?.latitude || !pickupLocation?.longitude) {
      Alert.alert("Validation", "Please capture live location for pickup stop");
      return;
    }
    const seats = Number(popupSeatsSanitized(pickupSeats));
    if (!Number.isFinite(seats) || seats < 1 || seats > 20) {
      Alert.alert("Validation", "Seats must be between 1 and 20");
      return;
    }

    const destination = getSelectedDestinationForPickup();
    if (!destination?.latitude || !destination?.longitude) {
      Alert.alert("Validation", "Destination is required for fare calculation");
      return;
    }
    if (!farePreview) {
      Alert.alert("Fare Estimate Required", "Please wait for fare estimate, then try again.");
      return;
    }

    const offer = clampOfferToFareRange(
      passengerOfferAmount || farePreview?.passengerOffer || farePreview?.estimatedAmount,
      farePreview
    );
    if (!offer) {
      Alert.alert("Validation", "Please choose a valid offer amount.");
      return;
    }

    try {
      setSubmittingPickup(true);

      const token = await AsyncStorage.getItem("accessToken");
      if (!token) {
        Alert.alert("Not Logged In", "Please login again");
        return;
      }
      const cleanToken = typeof token === "string" ? token.trim() : token;

      const res = await fetch(`${PICKUP_URL}/request`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${cleanToken}`,
        },
        body: JSON.stringify({
          driverId: selectedBusForPickup.driverId,
          busId: selectedBusForPickup.id,
          passengerName: pickupPassengerName.trim(),
          pickupLabel: pickupStopLabel.trim(),
          pickupLat: pickupLocation.latitude,
          pickupLng: pickupLocation.longitude,
          destinationLabel: destination.label,
          destinationLat: destination.latitude,
          destinationLng: destination.longitude,
          seatsRequested: seats,
          passengerOfferAmount: offer,
        }),
      });

      const data = await res.json();
      if (res.status === 409 && data?.request) {
        const existingRequest = data.request;
        setSubmittingPickup(false);

        if (isFareLocked(existingRequest) && String(existingRequest?.payment?.status || "") !== "paid") {
          Alert.alert(
            "Fare Already Locked",
            "You already have a fixed fare on this bus. Complete payment or cancel and retry.",
            [
              { text: "Pay Now", onPress: () => resumeExistingPayment(existingRequest, cleanToken) },
              { text: "Cancel & Retry", style: "destructive", onPress: () => cancelAndRetryPickup(existingRequest, cleanToken) },
              { text: "Dismiss", style: "cancel" },
            ]
          );
          return;
        }

        const hasDriverCounter = Number(existingRequest?.fare?.driverOffer) > 0;
        const buttons = [
          {
            text: "Update My Offer",
            onPress: () => updatePassengerOfferOnExistingRequest(existingRequest, cleanToken),
          },
        ];
        if (hasDriverCounter) {
          buttons.unshift({
            text: "Accept Driver Fare",
            onPress: () => acceptDriverOffer(existingRequest, cleanToken),
          });
        }
        buttons.push({ text: "Cancel & Retry", style: "destructive", onPress: () => cancelAndRetryPickup(existingRequest, cleanToken) });
        buttons.push({ text: "Dismiss", style: "cancel" });

        Alert.alert("Active Request Found", "You already have a request for this bus. Choose next action.", buttons);
        return;
      }

      if (!res.ok) {
        Alert.alert("Request Failed", data.message || "Failed to create pickup request.");
        return;
      }

      const createdRequest = data?.request || null;
      if (!createdRequest) {
        Alert.alert("Error", "Failed to create pickup request.");
        return;
      }

      if (isFareLocked(createdRequest) && String(createdRequest?.payment?.status || "") !== "paid") {
        setActiveRequest(createdRequest);
        fareLockedAlertShownRef.current = true;
        Alert.alert("Fare Locked ✅", "Fare fixed successfully. Continue payment to generate ticket.", [
          { text: "Pay Now", onPress: () => resumeExistingPayment(createdRequest, cleanToken) },
          { text: "Later", style: "cancel" },
        ]);
      } else {
        // Set the created request so polling begins to detect driver's counter-offer
        setActiveRequest(createdRequest);
        fareLockedAlertShownRef.current = false;
        Alert.alert(
          "Request Sent ✅",
          "Your fare offer has been sent to the driver. We'll notify you when the driver responds with a rate."
        );
      }
    } catch (error) {
      Alert.alert("Error", error.message || "An unexpected error occurred.");
    } finally {
      setSubmittingPickup(false);
    }
  };

  useEffect(() => {
    passengerOfferRef.current = Number(passengerOfferAmount) || 0;
  }, [passengerOfferAmount]);

  // ── Poll passenger's active request to get real-time driver offer / locked fare ──
  const fetchActiveRequestStatus = useCallback(async () => {
    try {
      const token = await AsyncStorage.getItem("accessToken");
      if (!token) return;
      const res = await fetch(`${PICKUP_URL}/passenger/alerts`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) return;
      const data = await res.json();
      const activeList = Array.isArray(data.active) ? data.active : [];
      if (activeList.length === 0) {
        setActiveRequest(null);
        return;
      }
      // Pick the most-recently updated active request for the current bus
      const currentBusDriverId = selectedBusForPickup?.driverId;
      const matched = currentBusDriverId
        ? activeList.find((r) => String(r.driverId) === String(currentBusDriverId))
        : activeList[0];
      const req = matched || activeList[0];
      setActiveRequest(req);

      // If fare just got locked and we haven't shown the alert yet, prompt payment
      if (
        isFareLocked(req) &&
        String(req?.payment?.status || "") !== "paid" &&
        !fareLockedAlertShownRef.current
      ) {
        fareLockedAlertShownRef.current = true;
        stopActiveRequestPolling();
        Alert.alert(
          "🎉 Fare Agreed!",
          `Driver accepted your rate. Fare locked at ${formatMinorAmount(
            req?.fare?.finalAmount,
            req?.fare?.currency
          )}. Pay now to get your e-ticket.`,
          [
            { text: "Pay Now", onPress: () => resumeExistingPayment(req, token) },
            { text: "Later", style: "cancel" },
          ]
        );
      }
    } catch (_e) {
      // Silent fail — don't interrupt user experience
    }
  }, [selectedBusForPickup?.driverId, stopActiveRequestPolling, resumeExistingPayment]);

  // Start polling when a request is active and modal is visible
  useEffect(() => {
    if (!pickupModalVisible || !activeRequest) {
      stopActiveRequestPolling();
      return;
    }
    if (isFareLocked(activeRequest) && String(activeRequest?.payment?.status || "") === "paid") {
      stopActiveRequestPolling();
      return;
    }
    if (activeRequestPollRef.current) return; // already polling
    activeRequestPollRef.current = setInterval(fetchActiveRequestStatus, 6000);
    setPollingRequest(true);
    return () => stopActiveRequestPolling();
  }, [pickupModalVisible, activeRequest, fetchActiveRequestStatus, stopActiveRequestPolling]);

  // Cleanup on unmount
  useEffect(() => {
    return () => stopActiveRequestPolling();
  }, [stopActiveRequestPolling]);

  useEffect(() => {
    const init = async () => {
      fetchName();
      fetchFromLocations();
      fetchToLocations();
      fetchAvailableBuses();
      await primeLocation();
    };
    init();
  }, [primeLocation]);

  useEffect(() => {
    if (!pickupModalVisible) return undefined;
    const seats = Number(popupSeatsSanitized(pickupSeats));
    if (!pickupLocation?.latitude || !pickupLocation?.longitude || !selectedBusForPickup?.driverId) return undefined;
    if (!Number.isFinite(seats) || seats < 1 || seats > 20) return undefined;

    const timer = setTimeout(() => {
      fetchFareEstimate({ preserveOffer: true });
    }, 250);
    return () => clearTimeout(timer);
  }, [
    fetchFareEstimate,
    pickupModalVisible,
    pickupLocation?.latitude,
    pickupLocation?.longitude,
    pickupSeats,
    selectedBusForPickup?.driverId,
    selectedToId,
    toLocation,
    toOptions.length,
  ]);

  // Bus tracking interval - refresh every 12 seconds
  useEffect(() => {
    if (!trackedBusId) return;
    const t = setInterval(() => {
      refreshTrackedBus(trackedBusId);
    }, LIVE_REFRESH_MS);
    return () => clearInterval(t);
  }, [trackedBusId, refreshTrackedBus]);

  // Passenger live location tracking - update every 5 seconds and calculate ETA
  useEffect(() => {
    // Stop everything when not tracking
    if (!trackedBusId) {
      stopPassengerLiveTracking();
      return;
    }

    let active = true; // guard: prevent updates after unmount / busId change

    const startTracking = async () => {
      try {
        const permission = await Location.requestForegroundPermissionsAsync();
        if (permission.status !== "granted") {
          console.warn("[TRACKING] Location permission not granted");
          return;
        }

        const tick = async () => {
          if (!active) return;
          try {
            const current = await Location.getCurrentPositionAsync({
              accuracy: Location.Accuracy.Balanced,
            });
            if (!active) return;

            const passengerLoc = {
              latitude: current.coords.latitude,
              longitude: current.coords.longitude,
            };
            setLivePassengerLocation(passengerLoc);

            const busLoc = trackedBusRef.current?.currentLocation;
            if (
              busLoc?.latitude != null &&
              busLoc?.longitude != null &&
              Number.isFinite(busLoc.latitude) &&
              Number.isFinite(busLoc.longitude)
            ) {
              await calculateEtaToPassenger(busLoc, passengerLoc);
            }
          } catch (err) {
            console.warn("[TRACKING] Tick error:", err.message);
          }
        };

        await tick();
        if (!active) return;
        liveLocationIntervalRef.current = setInterval(tick, 5000);
      } catch (err) {
        console.warn("[TRACKING] startTracking error:", err.message);
      }
    };

    startTracking();

    return () => {
      active = false;
      if (liveLocationIntervalRef.current) {
        clearInterval(liveLocationIntervalRef.current);
        liveLocationIntervalRef.current = null;
      }
      setEtaToPassengerMinutes(null);
      setDistanceToPassengerKm(null);
      setLivePassengerLocation(null);
    };
  }, [trackedBusId, calculateEtaToPassenger, stopPassengerLiveTracking]);

  // Cleanup on component unmount
  useEffect(() => {
    return () => {
      stopPassengerLiveTracking();
    };
  }, [stopPassengerLiveTracking]);

  const BusCard = ({ bus }) => (
    <TouchableOpacity style={styles.busCard} activeOpacity={0.9} onPress={() => openPickupModal(bus)}>
      <View style={styles.busCardLeft}>
        <View style={styles.busIconContainer}>
          <Ionicons name="bus" size={28} color="#3B82F6" />
        </View>
        <View style={styles.busInfo}>
          <Text style={styles.busId}>{bus.id}</Text>
          <Text style={styles.busRoute}>{bus.route}</Text>
          <View style={styles.metaRow}>
            <View style={styles.etaChip}>
              <Ionicons name="time-outline" size={12} color="#1E3A8A" />
              <Text style={styles.etaChipText}>{formatEta(bus.etaMinutes)}</Text>
            </View>
            <Text style={styles.metaText}>To pickup: {formatDistance(bus.pickupDistanceKm)}</Text>
          </View>
        </View>
      </View>

      <View style={styles.busCardRight}>
        <View style={[styles.statusBadge, { backgroundColor: bus.statusColor }]}>
          <Text style={[styles.statusText, { color: bus.statusTextColor }]}>{bus.status}</Text>
        </View>
        <View style={styles.requestHintChip}>
          <Text style={styles.requestHintText}>Request & Negotiate</Text>
        </View>
        <TouchableOpacity
          style={[
            styles.trackButton,
            trackedBusId === bus.driverId && styles.trackButtonActive,
            !bus.isOnline && styles.trackButtonDisabled,
          ]}
          onPress={() => startTrackingBus(bus)}
          disabled={!bus.isOnline && !bus.currentLocation}
        >
          <Text
            style={[
              styles.trackButtonText,
              trackedBusId === bus.driverId && styles.trackButtonTextActive,
              !bus.isOnline && styles.trackButtonTextDisabled,
            ]}
          >
            {trackedBusId === bus.driverId ? "Tracking" : bus.isOnline ? "Track" : "Offline"}
          </Text>
        </TouchableOpacity>
      </View>
    </TouchableOpacity>
  );

  const MapPane = () => (
    <View style={styles.mapContainer}>
      <MapComponent
        ref={mapRef}
        fromCoord={fromCoord}
        toCoord={toCoord}
        route={routeCoords}
        busCoord={trackedBus?.currentLocation || null}
        style={{ flex: 1 }}
      />
      {!locPermissionChecked && (
        <View style={styles.mapOverlay}>
          <ActivityIndicator color="#2563EB" />
          <Text style={{ marginTop: 8, color: "#374151" }}>Requesting location permission...</Text>
        </View>
      )}
    </View>
  );

  return (
    <ScrollView style={styles.scrollView} showsVerticalScrollIndicator={false}>
      <LinearGradient colors={["#0072ff", "#00c6a2"]} style={styles.header}>
        <Text style={styles.headerTitle}>Smart Bus</Text>
        <Text style={styles.headerSubtitle}>Welcome {name || "User"}</Text>
      </LinearGradient>

      <View style={styles.searchCard}>
        <View style={styles.inputContainer}>
          <View style={styles.locationDot} />
          <TextInput
            style={styles.input}
            placeholder="Your location"
            placeholderTextColor="#9CA3AF"
            value={fromLocation}
            onChangeText={(text) => {
              setFromLocation(text);
              setSelectedFromId(null);
            }}
            onFocus={() => {
              setShowFromDropdown(true);
              if (fromOptions.length === 0) fetchFromLocations();
            }}
          />
          <TouchableOpacity
            onPress={() => {
              setShowFromDropdown((s) => !s);
              if (fromOptions.length === 0) fetchFromLocations();
            }}
          >
            <Ionicons name="locate" size={20} color="#3B82F6" />
          </TouchableOpacity>
        </View>

        {showFromDropdown && (
          <View style={styles.dropdown}>
            {loadingFromOptions ? (
              <View style={{ alignItems: "center", padding: 12 }}>
                <ActivityIndicator size="small" color="#3B82F6" />
                <Text style={{ marginTop: 8, color: "#6B7280" }}>Loading locations...</Text>
              </View>
            ) : fromOptionsError ? (
              <View style={{ padding: 12 }}>
                <Text style={styles.errorText}>{fromOptionsError}</Text>
                <TouchableOpacity onPress={fetchFromLocations} style={styles.retryBtn}>
                  <Text style={styles.retryText}>Retry</Text>
                </TouchableOpacity>
              </View>
            ) : fromOptions.length === 0 ? (
              <View style={{ padding: 12 }}>
                <Text style={{ color: "#6B7280" }}>No locations available.</Text>
              </View>
            ) : (
              fromOptions.map((loc) => (
                <TouchableOpacity
                  key={loc.id}
                  style={styles.dropdownItem}
                  onPress={() => {
                    setFromLocation(loc.name);
                    setSelectedFromId(loc.id);
                    setShowFromDropdown(false);
                  }}
                >
                  <Text style={styles.dropdownItemText}>{loc.name}</Text>
                </TouchableOpacity>
              ))
            )}
          </View>
        )}

        <View style={[styles.inputContainer, { marginTop: 12 }]}>
          <View style={[styles.locationDot, { backgroundColor: "#10B981" }]} />
          <TextInput
            style={styles.input}
            placeholder="Where to?"
            placeholderTextColor="#9CA3AF"
            value={toLocation}
            onChangeText={(text) => {
              setToLocation(text);
              setSelectedToId(null);
            }}
            onFocus={() => {
              setShowToDropdown(true);
              if (toOptions.length === 0) fetchToLocations();
            }}
          />
          <TouchableOpacity
            onPress={() => {
              setShowToDropdown((s) => !s);
              if (toOptions.length === 0) fetchToLocations();
            }}
          >
            <Ionicons name="search" size={20} color="#10B981" />
          </TouchableOpacity>
        </View>

        {showToDropdown && (
          <View style={styles.dropdown}>
            {loadingToOptions ? (
              <View style={{ alignItems: "center", padding: 12 }}>
                <ActivityIndicator size="small" color="#10B981" />
                <Text style={{ marginTop: 8, color: "#6B7280" }}>Loading destinations...</Text>
              </View>
            ) : toOptionsError ? (
              <View style={{ padding: 12 }}>
                <Text style={styles.errorText}>{toOptionsError}</Text>
                <TouchableOpacity onPress={fetchToLocations} style={styles.retryBtn}>
                  <Text style={styles.retryText}>Retry</Text>
                </TouchableOpacity>
              </View>
            ) : toOptions.length === 0 ? (
              <View style={{ padding: 12 }}>
                <Text style={{ color: "#6B7280" }}>No destinations available.</Text>
              </View>
            ) : (
              toOptions.map((loc) => (
                <TouchableOpacity
                  key={loc.id}
                  style={styles.dropdownItem}
                  onPress={() => {
                    setToLocation(loc.name);
                    setSelectedToId(loc.id);
                    setShowToDropdown(false);
                  }}
                >
                  <Text style={styles.dropdownItemText}>{loc.name}</Text>
                </TouchableOpacity>
              ))
            )}
          </View>
        )}

        <TouchableOpacity
          style={[styles.searchButton, loadingSearch && { opacity: 0.7 }]}
          onPress={searchRoutes}
          disabled={loadingSearch}
        >
          {loadingSearch ? (
            <ActivityIndicator size="small" color="#FFF" />
          ) : (
            <Text style={styles.searchButtonText}>Search Routes</Text>
          )}
        </TouchableOpacity>
      </View>

      <MapPane />

      {trackedBus && (
        <View style={styles.trackingPanel}>
          <View style={styles.trackingHeader}>
            <View>
              <Text style={styles.trackingTitle}>Live Tracking</Text>
              <Text style={styles.trackingSubtitle}>{trackedBus.route}</Text>
            </View>
            <TouchableOpacity onPress={stopTrackingBus}>
              <Text style={styles.stopTrackingText}>Stop</Text>
            </TouchableOpacity>
          </View>

          {loadingTracking ? (
            <ActivityIndicator size="small" color="#2563EB" />
          ) : (
            <View style={styles.trackingGrid}>
              <View style={styles.trackingMetric}>
                <Text style={styles.trackingMetricLabel}>ETA</Text>
                <Text style={styles.trackingMetricValue}>{formatEta(trackedBus.etaMinutes)}</Text>
              </View>
              <View style={styles.trackingMetric}>
                <Text style={styles.trackingMetricLabel}>To Destination</Text>
                <Text style={styles.trackingMetricValue}>{formatDistance(trackedBus.destinationDistanceKm)}</Text>
              </View>
              {etaToPassengerMinutes !== null && (
                <View style={styles.trackingMetric}>
                  <Text style={styles.trackingMetricLabel}>🚗 ETA to Pickup</Text>
                  <Text style={[styles.trackingMetricValue, { color: "#DC2626" }]}>
                    {formatEta(etaToPassengerMinutes)}
                  </Text>
                </View>
              )}
              {distanceToPassengerKm !== null && (
                <View style={styles.trackingMetric}>
                  <Text style={styles.trackingMetricLabel}>🚗 Distance to Pickup</Text>
                  <Text style={[styles.trackingMetricValue, { color: "#DC2626" }]}>
                    {formatDistance(distanceToPassengerKm)}
                  </Text>
                </View>
              )}
              <View style={styles.trackingMetric}>
                <Text style={styles.trackingMetricLabel}>Speed</Text>
                <Text style={styles.trackingMetricValue}>
                  {Number.isFinite(trackedBus.speedKmh) ? `${trackedBus.speedKmh.toFixed(0)} km/h` : "--"}
                </Text>
              </View>
              <View style={styles.trackingMetric}>
                <Text style={styles.trackingMetricLabel}>Progress</Text>
                <Text style={styles.trackingMetricValue}>
                  {Number.isFinite(trackedBus.progressPercent) ? `${trackedBus.progressPercent}%` : "--"}
                </Text>
              </View>
            </View>
          )}

          {trackingError ? <Text style={styles.errorText}>{trackingError}</Text> : null}
        </View>
      )}

      <Modal
        visible={pickupModalVisible}
        transparent
        animationType="slide"
        onRequestClose={resetPickupModalState}
      >
        <View style={styles.modalOverlay}>
          <ScrollView
            style={{ width: "100%" }}
            contentContainerStyle={{ flexGrow: 1, justifyContent: "center", alignItems: "center", padding: 20 }}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Pickup Request</Text>
            <Text style={styles.modalSubtitle}>
              {selectedBusForPickup ? `Bus ${selectedBusForPickup.id}` : "Select bus"}
            </Text>

            {/* ── Active Request Status Banner ─────────────────────────────── */}
            {activeRequest && (
              <View style={[
                styles.activeRequestBanner,
                isFareLocked(activeRequest) ? styles.activeRequestBannerLocked : styles.activeRequestBannerPending,
              ]}>
                {pollingRequest && !isFareLocked(activeRequest) && (
                  <ActivityIndicator size="small" color="#1D4ED8" style={{ marginRight: 8 }} />
                )}
                <View style={{ flex: 1 }}>
                  {isFareLocked(activeRequest) ? (
                    <>
                      <Text style={styles.activeRequestBannerTitle}>✅ Fare Locked!</Text>
                      <Text style={styles.activeRequestBannerText}>
                        Agreed fare: {formatMinorAmount(activeRequest?.fare?.finalAmount, activeRequest?.fare?.currency)}
                      </Text>
                      {String(activeRequest?.payment?.status || "") !== "paid" && (
                        <TouchableOpacity
                          style={styles.payNowInlineBtn}
                          onPress={() => resumeExistingPayment(activeRequest)}
                          disabled={processingPayment}
                        >
                          {processingPayment ? (
                            <ActivityIndicator size="small" color="#FFF" />
                          ) : (
                            <Text style={styles.payNowInlineBtnText}>💳 Pay Now & Get Ticket</Text>
                          )}
                        </TouchableOpacity>
                      )}
                    </>
                  ) : (
                    <>
                      <Text style={styles.activeRequestBannerTitle}>🕐 Waiting for Driver Response</Text>
                      <Text style={styles.activeRequestBannerText}>
                        Your offer: {formatMinorAmount(activeRequest?.fare?.passengerOffer, activeRequest?.fare?.currency)}
                      </Text>
                      {Number(activeRequest?.fare?.driverOffer) > 0 && (
                        <View style={styles.driverOfferBannerBox}>
                          <Text style={styles.driverOfferBannerLabel}>Driver's Rate Offer:</Text>
                          <Text style={styles.driverOfferBannerValue}>
                            {formatMinorAmount(activeRequest?.fare?.driverOffer, activeRequest?.fare?.currency)}
                          </Text>
                          <Text style={styles.driverOfferBannerRange}>
                            Range: {formatMinorAmount(activeRequest?.fare?.minDriverOffer, activeRequest?.fare?.currency)} – {formatMinorAmount(activeRequest?.fare?.maxDriverOffer, activeRequest?.fare?.currency)}
                          </Text>
                          <TouchableOpacity
                            style={[styles.acceptDriverRateBtn, submittingPickup && { opacity: 0.7 }]}
                            onPress={() => acceptDriverOffer(activeRequest)}
                            disabled={submittingPickup}
                          >
                            {submittingPickup ? (
                              <ActivityIndicator size="small" color="#FFF" />
                            ) : (
                              <Text style={styles.acceptDriverRateBtnText}>✅ Accept Driver Rate</Text>
                            )}
                          </TouchableOpacity>
                        </View>
                      )}
                    </>
                  )}
                </View>
              </View>
            )}

            {/* ── Request Form (only shown when no active request yet) ──────── */}
            {!activeRequest && (
              <>
                <Text style={styles.modalLabel}>Passenger Name</Text>
                <TextInput
                  style={styles.modalInput}
                  value={pickupPassengerName}
                  onChangeText={setPickupPassengerName}
                  placeholder="Enter name"
                  placeholderTextColor="#9CA3AF"
                />

                <Text style={styles.modalLabel}>Pickup Stop Label</Text>
                <TextInput
                  style={styles.modalInput}
                  value={pickupStopLabel}
                  onChangeText={setPickupStopLabel}
                  placeholder="e.g. Main Chowk"
                  placeholderTextColor="#9CA3AF"
                />

                <Text style={styles.modalLabel}>Seats Required</Text>
                <TextInput
                  style={styles.modalInput}
                  value={pickupSeats}
                  onChangeText={(text) => setPickupSeats(popupSeatsSanitized(text))}
                  keyboardType="number-pad"
                  placeholder="1"
                  placeholderTextColor="#9CA3AF"
                />

                <TouchableOpacity style={styles.locationCaptureBtn} onPress={capturePickupLocation} disabled={pickupLoadingLocation}>
                  {pickupLoadingLocation ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <Text style={styles.locationCaptureBtnText}>📍 Use Live Location</Text>
                  )}
                </TouchableOpacity>

                <Text style={styles.locationPreviewText}>
                  {pickupLocation
                    ? `📌 ${pickupLocation.latitude.toFixed(5)}, ${pickupLocation.longitude.toFixed(5)}`
                    : "Live location not captured yet"}
                </Text>

                {farePreviewLoading ? (
                  <View style={styles.farePreviewCard}>
                    <ActivityIndicator size="small" color="#2563EB" />
                    <Text style={styles.farePreviewHint}>Calculating distance-based fare...</Text>
                  </View>
                ) : farePreview ? (
                  <View style={styles.farePreviewCard}>
                    <Text style={styles.farePreviewTitle}>📊 Fare Estimation</Text>
                    <Text style={styles.farePreviewHint}>
                      Distance: {Number(farePreview?.distanceKm || 0).toFixed(2)} km
                    </Text>
                    <Text style={styles.farePreviewHint}>
                      Estimated: {formatMinorAmount(farePreview?.estimatedAmount, farePreview?.currency)}
                    </Text>
                    <Text style={styles.farePreviewHint}>
                      Your offer range: {formatMinorAmount(farePreview?.minPassengerOffer, farePreview?.currency)} – {formatMinorAmount(farePreview?.maxPassengerOffer, farePreview?.currency)}
                    </Text>

                    <View style={styles.offerAdjustRow}>
                      <TouchableOpacity style={styles.offerAdjustBtn} onPress={() => adjustPassengerOffer("dec")}>
                        <Text style={styles.offerAdjustBtnText}>-</Text>
                      </TouchableOpacity>
                      <View style={styles.offerValueWrap}>
                        <Text style={styles.offerValueLabel}>Your Offer</Text>
                        <Text style={styles.offerValueText}>
                          {formatMinorAmount(passengerOfferAmount || farePreview?.passengerOffer, farePreview?.currency)}
                        </Text>
                      </View>
                      <TouchableOpacity style={styles.offerAdjustBtn} onPress={() => adjustPassengerOffer("inc")}>
                        <Text style={styles.offerAdjustBtnText}>+</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                ) : farePreviewError ? (
                  <View style={styles.farePreviewCard}>
                    <Text style={styles.errorText}>{farePreviewError}</Text>
                  </View>
                ) : null}

                <Text style={styles.locationPreviewText}>
                  After driver agrees on your rate, payment will unlock and your e-ticket will be issued.
                </Text>

                <View style={styles.modalActions}>
                  <TouchableOpacity style={styles.modalCancelBtn} onPress={resetPickupModalState}>
                    <Text style={styles.modalCancelText}>Cancel</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.modalSubmitBtn, (submittingPickup || processingPayment || farePreviewLoading) && { opacity: 0.7 }]}
                    onPress={submitPickupRequest}
                    disabled={submittingPickup || processingPayment || farePreviewLoading}
                  >
                    {submittingPickup || processingPayment || farePreviewLoading ? (
                      <ActivityIndicator size="small" color="#FFFFFF" />
                    ) : (
                      <Text style={styles.modalSubmitText}>Send Offer</Text>
                    )}
                  </TouchableOpacity>
                </View>
              </>
            )}

            {/* ── Close button when in negotiation state ───────────────────── */}
            {activeRequest && (
              <TouchableOpacity style={[styles.modalCancelBtn, { marginTop: 12 }]} onPress={resetPickupModalState}>
                <Text style={styles.modalCancelText}>Close</Text>
              </TouchableOpacity>
            )}
          </View>
          </ScrollView>
        </View>
      </Modal>

      <View style={styles.nearbySection}>
        <View style={styles.nearbySectionHeader}>
          <MaterialIcons name="near-me" size={20} color="#3B82F6" />
          <Text style={styles.nearbySectionTitle}>
            {searchPerformed ? `Search Results (${searchResults.length})` : "Available Buses"}
          </Text>
          {searchPerformed && (
            <TouchableOpacity
              onPress={() => {
                setSearchResults([]);
                setSearchPerformed(false);
                setSearchError(null);
                setRouteCoords([]);
                stopTrackingBus();
              }}
              style={{ marginLeft: 12 }}
            >
              <Text style={{ color: "#2563EB", fontWeight: "600" }}>Clear</Text>
            </TouchableOpacity>
          )}
        </View>

        {searchPerformed ? (
          loadingSearch ? (
            <View style={{ padding: 12 }}>
              <ActivityIndicator size="small" color="#3B82F6" />
            </View>
          ) : searchError ? (
            <View style={{ padding: 12 }}>
              <Text style={styles.errorText}>{searchError}</Text>
            </View>
          ) : searchResults.length === 0 ? (
            <View style={{ padding: 12 }}>
              <Text style={{ color: "#6B7280" }}>No buses found for this route.</Text>
            </View>
          ) : (
            searchResults.map((bus) => <BusCard key={bus.id} bus={bus} />)
          )
        ) : loadingAvailable ? (
          <View style={{ padding: 12 }}>
            <ActivityIndicator size="small" color="#3B82F6" />
          </View>
        ) : availableError ? (
          <View style={{ padding: 12 }}>
            <Text style={styles.errorText}>{availableError}</Text>
          </View>
        ) : availableBuses.length === 0 ? (
          <View style={{ padding: 12 }}>
            <Text style={{ color: "#6B7280" }}>No available buses at the moment.</Text>
          </View>
        ) : (
          availableBuses.map((bus) => <BusCard key={bus.id} bus={bus} />)
        )}
      </View>
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  scrollView: { flex: 1 },
  header: { padding: 24, paddingTop: 50, borderBottomLeftRadius: 20, borderBottomRightRadius: 20 },
  headerTitle: { fontSize: 50, fontWeight: "bold", color: "#FFFFFF" },
  headerSubtitle: { fontSize: 30, fontWeight: "600", color: "#eae8f0ff", marginTop: 4 },
  searchCard: {
    backgroundColor: "#FFFFFF",
    marginHorizontal: 20,
    marginTop: -15,
    borderRadius: 16,
    padding: 20,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 8,
    elevation: 4,
  },
  inputContainer: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#F9FAFB",
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  locationDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: "#3B82F6", marginRight: 12 },
  input: { flex: 1, fontSize: 15, color: "#1F2937" },
  searchButton: {
    backgroundColor: "#3B82F6",
    borderRadius: 12,
    paddingVertical: 16,
    alignItems: "center",
    marginTop: 16,
  },
  searchButtonText: { color: "#FFFFFF", fontSize: 16, fontWeight: "600" },
  mapContainer: {
    height: 260,
    backgroundColor: "#E0F2F1",
    marginHorizontal: 20,
    marginTop: 20,
    borderRadius: 16,
    overflow: "hidden",
    position: "relative",
  },
  mapOverlay: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: "rgba(255,255,255,0.7)",
    justifyContent: "center",
    alignItems: "center",
  },
  trackingPanel: {
    backgroundColor: "#FFFFFF",
    borderRadius: 14,
    marginHorizontal: 20,
    marginTop: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: "#E5E7EB",
  },
  trackingHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 10 },
  trackingTitle: { fontSize: 16, fontWeight: "700", color: "#1F2937" },
  trackingSubtitle: { fontSize: 12, color: "#6B7280", marginTop: 3 },
  stopTrackingText: { color: "#DC2626", fontWeight: "700" },
  trackingGrid: { flexDirection: "row", flexWrap: "wrap", marginTop: 6 },
  trackingMetric: { width: "50%", marginBottom: 12 },
  trackingMetricLabel: { fontSize: 12, color: "#6B7280" },
  trackingMetricValue: { fontSize: 15, fontWeight: "700", color: "#111827", marginTop: 2 },
  nearbySection: { marginTop: 24, paddingHorizontal: 20, paddingBottom: 100 },
  nearbySectionHeader: { flexDirection: "row", alignItems: "center", marginBottom: 16 },
  nearbySectionTitle: { fontSize: 18, fontWeight: "700", color: "#1F2937", marginLeft: 8 },
  busCard: {
    backgroundColor: "#FFFFFF",
    borderRadius: 16,
    padding: 16,
    marginBottom: 12,
    flexDirection: "row",
    justifyContent: "space-between",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 4,
    elevation: 2,
  },
  busCardLeft: { flexDirection: "row", flex: 1 },
  busIconContainer: {
    width: 56,
    height: 56,
    borderRadius: 12,
    backgroundColor: "#EFF6FF",
    justifyContent: "center",
    alignItems: "center",
    marginRight: 12,
  },
  busInfo: { justifyContent: "center", flex: 1 },
  busId: { fontSize: 16, fontWeight: "700", color: "#1F2937" },
  busRoute: { fontSize: 14, color: "#6B7280", marginTop: 2 },
  metaRow: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 8, flexWrap: "wrap" },
  etaChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: "#DBEAFE",
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  etaChipText: { color: "#1E3A8A", fontWeight: "700", fontSize: 11 },
  metaText: { color: "#6B7280", fontSize: 12, fontWeight: "500" },
  dropdown: {
    backgroundColor: "#FFFFFF",
    marginHorizontal: 20,
    marginTop: 8,
    borderRadius: 12,
    paddingVertical: 8,
    paddingHorizontal: 8,
    borderWidth: 1,
    borderColor: "#E5E7EB",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 4,
    elevation: 2,
    maxHeight: 220,
  },
  dropdownItem: { paddingVertical: 12, paddingHorizontal: 8, borderBottomWidth: 1, borderBottomColor: "#F3F4F6" },
  dropdownItemText: { fontSize: 14, color: "#111827" },
  errorText: { color: "#EF4444", fontWeight: "600" },
  retryBtn: {
    backgroundColor: "#3B82F6",
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 8,
    marginTop: 8,
    alignSelf: "flex-start",
  },
  retryText: { color: "#FFFFFF", fontWeight: "600" },
  busCardRight: { alignItems: "flex-end", justifyContent: "space-between" },
  statusBadge: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8 },
  statusText: { fontSize: 12, fontWeight: "600" },
  requestHintChip: {
    marginTop: 8,
    backgroundColor: "#E0F2FE",
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  requestHintText: { color: "#075985", fontSize: 11, fontWeight: "700" },
  trackButton: {
    marginTop: 12,
    borderWidth: 1,
    borderColor: "#2563EB",
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  trackButtonActive: { backgroundColor: "#2563EB" },
  trackButtonDisabled: { borderColor: "#D1D5DB", backgroundColor: "#F3F4F6" },
  trackButtonText: { fontSize: 12, fontWeight: "700", color: "#2563EB" },
  trackButtonTextActive: { color: "#FFFFFF" },
  trackButtonTextDisabled: { color: "#6B7280" },
  modalOverlay: {
    flex: 1,
    backgroundColor: "rgba(17,24,39,0.45)",
    justifyContent: "center",
    alignItems: "center",
    padding: 20,
  },
  modalCard: {
    width: "100%",
    backgroundColor: "#FFFFFF",
    borderRadius: 16,
    padding: 16,
  },
  modalTitle: { fontSize: 20, fontWeight: "700", color: "#111827" },
  modalSubtitle: { color: "#6B7280", marginTop: 4, marginBottom: 14 },
  modalLabel: { color: "#374151", fontSize: 13, fontWeight: "600", marginBottom: 6, marginTop: 8 },
  modalInput: {
    borderWidth: 1,
    borderColor: "#D1D5DB",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: "#111827",
  },
  locationCaptureBtn: {
    marginTop: 14,
    backgroundColor: "#2563EB",
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 10,
  },
  locationCaptureBtnText: { color: "#FFFFFF", fontWeight: "700" },
  locationPreviewText: { color: "#6B7280", fontSize: 12, marginTop: 8 },
  farePreviewCard: {
    marginTop: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#DBEAFE",
    backgroundColor: "#F8FAFC",
    padding: 10,
  },
  farePreviewTitle: { color: "#1E3A8A", fontSize: 13, fontWeight: "700" },
  farePreviewHint: { color: "#475569", fontSize: 12, marginTop: 4 },
  offerAdjustRow: {
    marginTop: 10,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  offerAdjustBtn: {
    width: 36,
    height: 36,
    borderRadius: 9,
    backgroundColor: "#2563EB",
    justifyContent: "center",
    alignItems: "center",
  },
  offerAdjustBtnText: { color: "#FFFFFF", fontSize: 20, fontWeight: "700", marginTop: -1 },
  offerValueWrap: { flex: 1, alignItems: "center" },
  offerValueLabel: { color: "#64748B", fontSize: 11, fontWeight: "600" },
  offerValueText: { color: "#0F172A", fontSize: 16, fontWeight: "800", marginTop: 2 },
  modalActions: { flexDirection: "row", gap: 10, marginTop: 16 },
  modalCancelBtn: {
    flex: 1,
    borderWidth: 1,
    borderColor: "#D1D5DB",
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 11,
  },
  modalCancelText: { color: "#374151", fontWeight: "600" },
  modalSubmitBtn: {
    flex: 1,
    backgroundColor: "#10B981",
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 11,
  },
  modalSubmitText: { color: "#FFFFFF", fontWeight: "700" },

  // Active request banner styles
  activeRequestBanner: {
    marginBottom: 12,
    borderRadius: 12,
    padding: 14,
    borderWidth: 1.5,
    flexDirection: "row",
    alignItems: "flex-start",
  },
  activeRequestBannerPending: {
    backgroundColor: "#EFF6FF",
    borderColor: "#93C5FD",
  },
  activeRequestBannerLocked: {
    backgroundColor: "#ECFDF5",
    borderColor: "#34D399",
  },
  activeRequestBannerTitle: {
    fontSize: 14,
    fontWeight: "700",
    color: "#111827",
    marginBottom: 4,
  },
  activeRequestBannerText: {
    fontSize: 13,
    color: "#374151",
    marginBottom: 4,
  },
  driverOfferBannerBox: {
    marginTop: 8,
    backgroundColor: "#FEF3C7",
    borderRadius: 10,
    padding: 10,
    borderWidth: 1,
    borderColor: "#FCD34D",
  },
  driverOfferBannerLabel: {
    fontSize: 12,
    color: "#92400E",
    fontWeight: "700",
  },
  driverOfferBannerValue: {
    fontSize: 18,
    fontWeight: "800",
    color: "#78350F",
    marginTop: 2,
  },
  driverOfferBannerRange: {
    fontSize: 11,
    color: "#92400E",
    marginTop: 2,
    marginBottom: 8,
  },
  acceptDriverRateBtn: {
    backgroundColor: "#10B981",
    borderRadius: 9,
    paddingVertical: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  acceptDriverRateBtnText: {
    color: "#FFFFFF",
    fontWeight: "700",
    fontSize: 14,
  },
  payNowInlineBtn: {
    marginTop: 10,
    backgroundColor: "#2563EB",
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  payNowInlineBtnText: {
    color: "#FFFFFF",
    fontWeight: "700",
    fontSize: 15,
  },
});

export default HomeScreen;


