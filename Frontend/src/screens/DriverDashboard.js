import React, { useState, useMemo, useEffect, useRef, useCallback } from "react";
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  Switch,
  ActivityIndicator,
  Alert,
  Linking,
  Modal,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { useNavigation } from "@react-navigation/native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Location from "expo-location";
import { CameraView, useCameraPermissions } from "expo-camera";
import { AUTH_BASE_URL, DRIVER_BASE_URL, PICKUP_BASE_URL, NOTIFICATION_BASE } from "../config/api";

const BASE_URL = AUTH_BASE_URL;
const LOCATION_PUSH_INTERVAL_MS = 15000;
const REQUEST_REFRESH_MS = 8000;

// ─── Pure helpers ────────────────────────────────────────────────────────────

const formatAge = (timestamp) => {
  if (!timestamp) return "Not synced yet";
  const diffMs = Date.now() - new Date(timestamp).getTime();
  if (!Number.isFinite(diffMs) || diffMs < 0) return "Just now";
  const sec = Math.round(diffMs / 1000);
  if (sec < 60) return `${sec}s ago`;
  const min = Math.round(sec / 60);
  return `${min}m ago`;
};

const formatCoord = (value) =>
  Number.isFinite(value) ? value.toFixed(5) : "--";

const formatMinorAmount = (amount, currency = "pkr") => {
  const minor = Number(amount);
  if (!Number.isFinite(minor) || minor <= 0) return "--";
  try {
    return new Intl.NumberFormat("en-PK", {
      style: "currency",
      currency: String(currency || "pkr").toUpperCase(),
      maximumFractionDigits: 0,
    }).format(minor / 100);
  } catch (_e) {
    return `PKR ${(minor / 100).toFixed(0)}`;
  }
};

const getRequestId = (item) => item?.id || item?._id || "";

const isFareLocked = (request) =>
  String(request?.fare?.status || "") === "locked" &&
  Number(request?.fare?.finalAmount) > 0;

const normalizeStoredId = (value) => {
  const raw = String(value || "").trim();
  if (!raw) return "";
  if (
    (raw.startsWith('"') && raw.endsWith('"')) ||
    (raw.startsWith("'") && raw.endsWith("'"))
  ) {
    return raw.slice(1, -1).trim();
  }
  return raw;
};

const formatRequestAge = (value) => {
  if (!value) return "Just now";
  const diff = Date.now() - new Date(value).getTime();
  if (!Number.isFinite(diff) || diff < 0) return "Just now";
  const sec = Math.round(diff / 1000);
  if (sec < 60) return `${sec}s ago`;
  const min = Math.round(sec / 60);
  if (min < 60) return `${min}m ago`;
  const h = Math.round(min / 60);
  return `${h}h ago`;
};

const deriveLoadStatus = (passCount, cap) => {
  const pct = cap > 0 ? Math.round((passCount / cap) * 100) : 0;
  if (pct <= 30) return "Empty";
  if (pct <= 70) return "Half";
  return "Full";
};

// ─── Component ───────────────────────────────────────────────────────────────

export default function DriverDashboard() {
  const [onDuty, setOnDuty] = useState(false);
  const [passengers, setPassengers] = useState(0);
  const [tripsToday, setTripsToday] = useState(0);

  const [capacity, setCapacity] = useState(0);
  const [driverId, setDriverId] = useState(null);
  const [busId, setBusId] = useState("");
  const [loadingDriver, setLoadingDriver] = useState(false);
  const [driverStatus, setDriverStatus] = useState(null);

  const [locationState, setLocationState] = useState("idle");
  const [liveLocation, setLiveLocation] = useState(null);
  const [locationError, setLocationError] = useState("");
  const [pickupRequests, setPickupRequests] = useState([]);
  const [driverOfferDrafts, setDriverOfferDrafts] = useState({});
  const [loadingRequests, setLoadingRequests] = useState(false);
  const [requestActionLoading, setRequestActionLoading] = useState({});
  const [scannerVisible, setScannerVisible] = useState(false);
  const [scannerLoading, setScannerLoading] = useState(false);
  const [scannerMessage, setScannerMessage] = useState("");
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
  const scannerLockRef = useRef(false);

  const locationIntervalRef = useRef(null);
  const navigation = useNavigation();

  const capacityRef = useRef(capacity);
  useEffect(() => {
    capacityRef.current = capacity;
  }, [capacity]);

  const loadPercent = useMemo(
    () => (capacity > 0 ? Math.round((passengers / capacity) * 100) : 0),
    [passengers, capacity]
  );

  const loadStatus = useMemo(
    () => deriveLoadStatus(passengers, capacity),
    [passengers, capacity]
  );

  const [name, setName] = useState("");
  const [userType, setUserType] = useState("");
  const [busStart, setBusStart] = useState("Not set");
  const [busDestination, setBusDestination] = useState("Not set");
  const [loggingOut, setLoggingOut] = useState(false);

  const updateStatusFromPassengers = useCallback(
    async (passCount) => {
      const cap = capacityRef.current;
      const newStatus = deriveLoadStatus(passCount, cap);
      setDriverStatus(newStatus);

      if (!driverId) return;
      try {
        const token = await AsyncStorage.getItem("accessToken");
        if (!token) return;
        const res = await fetch(`${DRIVER_BASE_URL}/${driverId}`, {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ status: newStatus, passengerCount: passCount }),
        });
        if (!res.ok) {
          let body = {};
          try {
            body = await res.json();
          } catch (_e) {}
          console.warn("Failed to update driver status:", body);
        }
      } catch (e) {
        console.error("Error updating driver status:", e);
      }
    },
    [driverId]
  );

  const setPresence = useCallback(
    async (isOnline) => {
      if (!driverId) return;
      const token = await AsyncStorage.getItem("accessToken");
      if (!token) return;
      await fetch(`${DRIVER_BASE_URL}/${driverId}/presence`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ isOnline }),
      });
    },
    [driverId]
  );

  const pushLiveLocation = useCallback(async () => {
    if (!driverId) return;
    try {
      const token = await AsyncStorage.getItem("accessToken");
      if (!token) return;

      const position = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
      });

      const speedKmh =
        typeof position.coords.speed === "number" && position.coords.speed >= 0
          ? position.coords.speed * 3.6
          : null;

      const payload = {
        lat: position.coords.latitude,
        lng: position.coords.longitude,
        accuracy: position.coords.accuracy,
        speedKmh,
        heading:
          typeof position.coords.heading === "number" &&
          position.coords.heading >= 0
            ? position.coords.heading
            : null,
        isOnline: true,
      };

      const res = await fetch(`${DRIVER_BASE_URL}/${driverId}/location`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      });

      let data = {};
      try {
        data = await res.json();
      } catch (_e) {}

      if (!res.ok) {
        throw new Error(data.message || "Failed to sync live location");
      }

      const locationFromServer = data?.driver?.liveLocation || null;
      if (locationFromServer) {
        setLiveLocation(locationFromServer);
      }
      setLocationState("live");
      setLocationError("");
    } catch (error) {
      console.warn("pushLiveLocation error:", error);
      setLocationState("error");
      setLocationError(error.message || "Failed to sync location");
    }
  }, [driverId]);

  const stopLocationTracking = useCallback(async () => {
    if (locationIntervalRef.current) {
      clearInterval(locationIntervalRef.current);
      locationIntervalRef.current = null;
    }
    try {
      await setPresence(false);
    } catch (e) {
      console.warn("Failed to mark driver offline:", e);
    }
    setLocationState("idle");
  }, [setPresence]);

  const startLocationTracking = useCallback(async () => {
    if (!driverId) {
      setLocationState("error");
      setLocationError("Please setup your bus first");
      return;
    }

    setLocationState("starting");
    setLocationError("");

    const permission = await Location.requestForegroundPermissionsAsync();
    if (permission.status !== "granted") {
      setOnDuty(false);
      setLocationState("error");
      setLocationError("Location permission is required for live tracking");
      Alert.alert(
        "Permission Required",
        "Enable location permission to go on duty."
      );
      return;
    }

    try {
      await setPresence(true);
      await pushLiveLocation();
      if (locationIntervalRef.current) clearInterval(locationIntervalRef.current);
      locationIntervalRef.current = setInterval(
        pushLiveLocation,
        LOCATION_PUSH_INTERVAL_MS
      );
    } catch (error) {
      setLocationState("error");
      setLocationError(error.message || "Failed to start tracking");
    }
  }, [driverId, setPresence, pushLiveLocation]);

  const setRequestLoading = (requestId, value) => {
    setRequestActionLoading((prev) => ({ ...prev, [requestId]: value }));
  };

  const fetchPickupRequests = useCallback(async () => {
    if (!driverId) return;
    try {
      setLoadingRequests(true);
      const token = await AsyncStorage.getItem("accessToken");
      if (!token) return;

      const res = await fetch(`${PICKUP_BASE_URL}/driver/${driverId}/active`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      if (!res.ok) {
        console.warn("Failed to fetch pickup requests:", data);
        return;
      }
      const list = Array.isArray(data.data) ? data.data : [];
      setPickupRequests(list);
      setDriverOfferDrafts((prev) => {
        const next = { ...prev };
        list.forEach((item) => {
          const id = getRequestId(item);
          if (!id) return;
          if (!Number.isFinite(next[id])) {
            next[id] =
              Number(item?.fare?.driverOffer) ||
              Number(item?.fare?.estimatedAmount) ||
              0;
          }
        });
        return next;
      });
    } catch (error) {
      console.warn("fetchPickupRequests error:", error);
    } finally {
      setLoadingRequests(false);
    }
  }, [driverId]);

  const handleSeatsAdded = async (request) => {
    const requestId = getRequestId(request);
    if (!requestId) return;

    const seatsToAdd = request.seatsRequested || 0;
    if (!request.seatsAddedByDriver) {
      adjustPassengers(seatsToAdd);
    }

    try {
      setRequestLoading(requestId, true);
      const token = await AsyncStorage.getItem("accessToken");
      if (!token) return;

      const res = await fetch(`${PICKUP_BASE_URL}/${requestId}/seats-added`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
      });
      const data = await res.json();
      if (!res.ok) {
        if (!request.seatsAddedByDriver) {
          adjustPassengers(-seatsToAdd);
        }
        Alert.alert("Update Failed", data.message || "Could not update seats");
        return;
      }
      setPickupRequests((prev) =>
        prev.map((item) =>
          getRequestId(item) === requestId
            ? { ...item, seatsAddedByDriver: true, status: "accepted" }
            : item
        )
      );
    } catch (error) {
      if (!request.seatsAddedByDriver) {
        adjustPassengers(-seatsToAdd);
      }
      Alert.alert("Error", error.message || "Could not update seats");
    } finally {
      setRequestLoading(requestId, false);
    }
  };

  const handlePicked = async (request) => {
    const requestId = getRequestId(request);
    if (!requestId) return;
    try {
      setRequestLoading(requestId, true);
      const token = await AsyncStorage.getItem("accessToken");
      if (!token) return;

      const res = await fetch(`${PICKUP_BASE_URL}/${requestId}/picked`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
      });
      const data = await res.json();
      if (!res.ok) {
        Alert.alert(
          "Update Failed",
          data.message || "Could not complete request"
        );
        return;
      }

      setPickupRequests((prev) =>
        prev.filter((item) => getRequestId(item) !== requestId)
      );
      fetchPickupRequests();
    } catch (error) {
      Alert.alert("Error", error.message || "Could not complete request");
    } finally {
      setRequestLoading(requestId, false);
    }
  };

  const notifyPassengerArrival = async (request) => {
    const requestId = getRequestId(request);
    if (!requestId) return;
    try {
      setRequestLoading(requestId, true);
      const token = await AsyncStorage.getItem("accessToken");
      if (!token) return;

      const res = await fetch(`${NOTIFICATION_BASE}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          pickupRequestId: requestId,
          type: "arrival",
          title: "Bus Arrived",
          message: `Bus ${busId || ""} has arrived at your stop.`,
          metadata: { pickupLocation: request.pickupLocation || null },
        }),
      });

      const payload = await res.json();
      if (!res.ok) {
        Alert.alert(
          "Notify Failed",
          payload.message || "Could not send notification"
        );
        return;
      }
      Alert.alert("Passenger Notified", "Arrival notification sent to passenger.");
    } catch (error) {
      Alert.alert("Error", error.message || "Failed to notify passenger");
    } finally {
      setRequestLoading(requestId, false);
    }
  };

  const notifyPassengerDelay = async (request, minutes = 5) => {
    const requestId = getRequestId(request);
    if (!requestId) return;
    try {
      setRequestLoading(requestId, true);
      const token = await AsyncStorage.getItem("accessToken");
      if (!token) return;

      const res = await fetch(`${NOTIFICATION_BASE}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          pickupRequestId: requestId,
          type: "delay",
          title: "Bus Delayed",
          message: `Bus ${busId || ""} is delayed by ${minutes} minute(s). Sorry for the inconvenience.`,
          metadata: { delayMinutes: Number(minutes) },
        }),
      });

      const payload = await res.json();
      if (!res.ok) {
        Alert.alert(
          "Notify Failed",
          payload.message || "Could not send notification"
        );
        return;
      }
      Alert.alert("Passenger Notified", "Delay notification sent to passenger.");
    } catch (error) {
      Alert.alert("Error", error.message || "Failed to notify passenger");
    } finally {
      setRequestLoading(requestId, false);
    }
  };

  const updateDriverDraftOffer = (request, nextValue) => {
    const requestId = getRequestId(request);
    if (!requestId) return;
    const min = Number(request?.fare?.minDriverOffer) || 0;
    const max = Number(request?.fare?.maxDriverOffer) || 0;
    const parsed = Number(nextValue);
    if (!Number.isFinite(parsed)) return;
    const clamped = Math.min(
      max || parsed,
      Math.max(min || parsed, Math.round(parsed))
    );
    setDriverOfferDrafts((prev) => ({ ...prev, [requestId]: clamped }));
  };

  const nudgeDriverDraftOffer = (request, direction) => {
    const requestId = getRequestId(request);
    if (!requestId) return;
    const step = Number(request?.fare?.stepAmount) || 0;
    if (!step) return;
    const base =
      Number(driverOfferDrafts[requestId]) ||
      Number(request?.fare?.driverOffer) ||
      Number(request?.fare?.estimatedAmount) ||
      0;
    const next = direction === "inc" ? base + step : base - step;
    updateDriverDraftOffer(request, next);
  };

  const sendDriverOffer = async (request) => {
    const requestId = getRequestId(request);
    if (!requestId || !driverId) return;
    if (String(userType || "").trim().toLowerCase() !== "driver") {
      Alert.alert(
        "Access Denied",
        "Current account is not a Driver account. Please login with Driver account."
      );
      return;
    }
    const requestDriverId = String(request?.driverId || "");
    const offer = Number(driverOfferDrafts[requestId]);
    if (!Number.isFinite(offer) || offer <= 0) {
      Alert.alert("Validation", "Please set a valid driver fare.");
      return;
    }

    try {
      setRequestLoading(requestId, true);
      const token = await AsyncStorage.getItem("accessToken");
      if (!token) return;

      const res = await fetch(
        `${PICKUP_BASE_URL}/${requestId}/fare/driver-offer`,
        {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            driverId: requestDriverId || driverId,
            offerAmountTotal: Math.round(offer),
          }),
        }
      );
      const data = await res.json();
      if (!res.ok) {
        Alert.alert("Offer Failed", data.message || "Could not send driver offer");
        return;
      }

      const updated = data?.request;
      setPickupRequests((prev) =>
        prev.map((item) =>
          getRequestId(item) === requestId ? updated : item
        )
      );
      setDriverOfferDrafts((prev) => ({
        ...prev,
        [requestId]: Number(updated?.fare?.driverOffer) || offer,
      }));
      if (isFareLocked(updated)) {
        Alert.alert(
          "Fare Locked",
          "Passenger and driver fare matched. Waiting for passenger payment."
        );
      }
    } catch (error) {
      Alert.alert("Error", error.message || "Could not send driver offer");
    } finally {
      setRequestLoading(requestId, false);
    }
  };

  const acceptPassengerOffer = async (request) => {
    const requestId = getRequestId(request);
    if (!requestId || !driverId) return;
    if (String(userType || "").trim().toLowerCase() !== "driver") {
      Alert.alert(
        "Access Denied",
        "Current account is not a Driver account. Please login with Driver account."
      );
      return;
    }
    const requestDriverId = String(request?.driverId || "");
    try {
      setRequestLoading(requestId, true);
      const token = await AsyncStorage.getItem("accessToken");
      if (!token) return;

      const res = await fetch(`${PICKUP_BASE_URL}/${requestId}/fare/accept`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          actor: "driver",
          driverId: requestDriverId || driverId,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        Alert.alert(
          "Accept Failed",
          data.message || "Could not accept passenger offer"
        );
        return;
      }
      const updated = data?.request;
      setPickupRequests((prev) =>
        prev.map((item) =>
          getRequestId(item) === requestId ? updated : item
        )
      );
      Alert.alert("Fare Locked", "Passenger offer accepted. Waiting for payment.");
    } catch (error) {
      Alert.alert("Error", error.message || "Could not accept passenger offer");
    } finally {
      setRequestLoading(requestId, false);
    }
  };

  const openTicketScanner = async () => {
    try {
      if (!driverId || !busId) {
        Alert.alert(
          "Setup Required",
          "Please complete bus setup before scanning tickets."
        );
        return;
      }
      if (!cameraPermission?.granted) {
        const nextPermission = await requestCameraPermission();
        if (!nextPermission?.granted) {
          Alert.alert(
            "Permission Required",
            "Camera permission is required to scan ticket QR codes."
          );
          return;
        }
      }
      setScannerMessage("");
      scannerLockRef.current = false;
      setScannerVisible(true);
    } catch (error) {
      Alert.alert("Scanner Error", error.message || "Unable to open scanner");
    }
  };

  const closeTicketScanner = () => {
    setScannerVisible(false);
    setScannerLoading(false);
    setScannerMessage("");
    scannerLockRef.current = false;
  };

  const handleTicketScanned = async ({ data }) => {
    if (scannerLockRef.current || scannerLoading) return;
    scannerLockRef.current = true;
    setScannerLoading(true);
    setScannerMessage("Validating ticket...");

    try {
      const token = await AsyncStorage.getItem("accessToken");
      if (!token) {
        throw new Error("Login required");
      }

      const res = await fetch(`${PICKUP_BASE_URL}/ticket/validate`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ scannedData: data, driverId, busId }),
      });

      const payload = await res.json();
      if (!res.ok) {
        setScannerMessage(payload.message || "Ticket is invalid");
        return;
      }

      const validatedRequest = payload?.request || null;
      if (validatedRequest?.seatsRequested) {
        adjustPassengers(Number(validatedRequest.seatsRequested));
      }
      setPickupRequests((prev) =>
        prev.filter(
          (item) => getRequestId(item) !== getRequestId(validatedRequest)
        )
      );
      setScannerMessage("Ticket validated.");
      Alert.alert(
        "Boarding Confirmed",
        `${validatedRequest?.passengerName || "Passenger"} ticket validated successfully.`
      );
      closeTicketScanner();
      fetchPickupRequests();
    } catch (error) {
      setScannerMessage(error.message || "Could not validate ticket");
    } finally {
      setScannerLoading(false);
      setTimeout(() => {
        scannerLockRef.current = false;
      }, 1200);
    }
  };

  const openPickupMapPreview = async (request) => {
    const lat = Number(request?.pickupLocation?.lat);
    const lng = Number(request?.pickupLocation?.lng);

    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      Alert.alert(
        "Invalid Location",
        "Pickup coordinates are not available for this request."
      );
      return;
    }

    try {
      const hasDriverOrigin =
        Number.isFinite(Number(liveLocation?.lat)) &&
        Number.isFinite(Number(liveLocation?.lng));
      const originParam = hasDriverOrigin
        ? `&origin=${encodeURIComponent(
            `${liveLocation.lat},${liveLocation.lng}`
          )}`
        : "";
      const url = `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(
        `${lat},${lng}`
      )}${originParam}&travelmode=driving`;

      const canOpen = await Linking.canOpenURL(url);
      if (!canOpen) {
        Alert.alert("Map Error", "Unable to open maps on this device.");
        return;
      }
      await Linking.openURL(url);
    } catch (error) {
      Alert.alert("Map Error", error.message || "Could not open map preview");
    }
  };

  const adjustPassengers = useCallback(
    (delta) => {
      setPassengers((prev) => {
        const next = Math.min(
          capacityRef.current || 0,
          Math.max(0, prev + delta)
        );
        setTimeout(() => updateStatusFromPassengers(next), 0);
        return next;
      });
    },
    [updateStatusFromPassengers]
  );

  const completeTrip = () => {
    setTripsToday((t) => t + 1);
    setPassengers(0);
    updateStatusFromPassengers(0);
  };

  const resetDay = () => {
    setTripsToday(0);
    setPassengers(0);
    updateStatusFromPassengers(0);
  };

  useEffect(() => {
    const fetchUserName = async () => {
      try {
        const storedUserJson = await AsyncStorage.getItem("user");
        if (storedUserJson) {
          try {
            const parsed = JSON.parse(storedUserJson);
            if (parsed?.name) setName(parsed.name);
            if (parsed?.userType) setUserType(String(parsed.userType));
          } catch (_e) {}
        }

        const token = await AsyncStorage.getItem("accessToken");
        let userId = await AsyncStorage.getItem("userId");

        if (!userId && storedUserJson) {
          try {
            const parsed = JSON.parse(storedUserJson);
            userId = parsed?._id || parsed?.id;
          } catch (_e) {}
        }

        if (!userId || !token) return;

        const res = await fetch(`${BASE_URL}/${userId}`, {
          headers: { Authorization: `Bearer ${token}` },
        });

        const data = await res.json();
        const user = (data.result && data.result.user) || data.user;
        if (res.ok && user?.name) setName(user.name);
        if (res.ok && user?.userType) setUserType(String(user.userType));
      } catch (error) {
        console.error("Error fetching user:", error);
      }
    };

    fetchUserName();
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const token = await AsyncStorage.getItem("accessToken");
        const storedDriverId = normalizeStoredId(
          await AsyncStorage.getItem("driverId")
        );
        if (!token || !storedDriverId) return;

        setLoadingDriver(true);

        const res = await fetch(`${DRIVER_BASE_URL}/${storedDriverId}`, {
          headers: { Authorization: `Bearer ${token}` },
        });

        let data = {};
        try {
          data = await res.json();
        } catch (_e) {}

        if (!res.ok) {
          console.warn("Failed to fetch driver:", data);
          if (res.status === 404) {
            await AsyncStorage.removeItem("driverId");
            setDriverId(null);
          }
          return;
        }

        const driver = data.driver || data;
        if (driver) {
          setDriverId(driver._id || storedDriverId);
          setBusId(driver.busId || "");
          setCapacity(driver.busCapacity || 0);
          capacityRef.current = driver.busCapacity || 0;
          setPassengers(driver.passengerCount || 0);
          setDriverStatus(driver.status || null);
          setOnDuty(Boolean(driver.isOnline));

          if (driver.liveLocation) {
            setLiveLocation(driver.liveLocation);
            setLocationState(driver.isOnline ? "live" : "idle");
          }

          const fromName =
            driver.route?.from?.name ??
            (typeof driver.route?.from === "string"
              ? driver.route?.from
              : null);
          const toName =
            driver.route?.to?.name ??
            (typeof driver.route?.to === "string" ? driver.route?.to : null);
          setBusStart(fromName || "Not set");
          setBusDestination(toName || "Not set");
        }
      } catch (error) {
        console.error("Error fetching driver:", error);
      } finally {
        setLoadingDriver(false);
      }
    })();
  }, []);

  useEffect(() => {
    if (!driverId) return;
    if (onDuty) {
      startLocationTracking();
    } else {
      stopLocationTracking();
    }
    return () => {
      if (locationIntervalRef.current) {
        clearInterval(locationIntervalRef.current);
        locationIntervalRef.current = null;
      }
    };
  }, [onDuty, driverId, startLocationTracking, stopLocationTracking]);

  useEffect(() => {
    if (!driverId) return;
    fetchPickupRequests();
    const interval = setInterval(fetchPickupRequests, REQUEST_REFRESH_MS);
    return () => clearInterval(interval);
  }, [driverId, fetchPickupRequests]);

  const handleLogout = async () => {
    try {
      setLoggingOut(true);
      if (locationIntervalRef.current) {
        clearInterval(locationIntervalRef.current);
        locationIntervalRef.current = null;
      }
      if (driverId) {
        try {
          await setPresence(false);
        } catch (_e) {}
      }
      await AsyncStorage.removeItem("accessToken");
      await AsyncStorage.removeItem("refreshToken");
      await AsyncStorage.removeItem("user");
      await AsyncStorage.removeItem("userId");
    } catch (e) {
      console.warn("Failed to clear auth keys:", e);
    } finally {
      setLoggingOut(false);
      if (navigation?.replace) navigation.replace("Login");
      else if (navigation?.navigate) navigation.navigate("Login");
    }
  };

  const liveChipStyle =
    locationState === "live"
      ? styles.liveChipOnline
      : locationState === "starting"
      ? styles.liveChipStarting
      : styles.liveChipOffline;

  const liveChipTextStyle =
    locationState === "live"
      ? styles.liveChipTextOnline
      : locationState === "starting"
      ? styles.liveChipTextStarting
      : styles.liveChipTextOffline;

  return (
    <ScrollView style={styles.container} showsVerticalScrollIndicator={false}>
      <LinearGradient colors={["#0ea5a4", "#0891b2"]} style={styles.header}>
        <View>
          <Text style={styles.headerTitle}>Driver Dashboard</Text>
          <Text style={styles.headerSubtitle}>
            Welcome back, {name || "Driver"}
          </Text>
        </View>

        <TouchableOpacity style={styles.logoutButton} onPress={handleLogout}>
          {loggingOut ? (
            <ActivityIndicator size="small" color="#FFF" />
          ) : (
            <Ionicons name="log-out-outline" size={22} color="#FFF" />
          )}
        </TouchableOpacity>
      </LinearGradient>

      <View style={styles.dutyCard}>
        <View>
          <Text style={styles.dutyTitle}>On Duty</Text>
          <Text style={styles.dutySub}>
            Enable live bus location for passengers
          </Text>
        </View>
        <Switch
          value={onDuty}
          onValueChange={setOnDuty}
          trackColor={{ false: "#CBD5E1", true: "#22C55E" }}
          thumbColor="#FFF"
          disabled={!driverId}
        />
      </View>

      <View style={styles.card}>
        <View style={styles.busHeader}>
          <View style={styles.busLeft}>
            <View style={styles.busIcon}>
              <Ionicons name="bus" size={26} color="#2563EB" />
            </View>

            <View>
              <Text style={styles.busTitle}>Bus ID</Text>
              <Text style={{ color: "#6B7280", marginTop: 6 }}>
                {busId || "Not set"}
              </Text>

              <View style={{ marginTop: 6 }}>
                <View style={styles.locationRow}>
                  <Ionicons name="location-outline" size={14} color="#16A34A" />
                  <Text style={styles.busStart}>
                    Starting from: {busStart}
                  </Text>
                </View>

                <View style={[styles.locationRow, { marginTop: 6 }]}>
                  <Ionicons name="flag-outline" size={14} color="#EF4444" />
                  <Text style={[styles.busStart, { color: "#EF4444" }]}>
                    Destination: {busDestination}
                  </Text>
                </View>
              </View>
            </View>
          </View>

          <TouchableOpacity
            onPress={() => navigation.navigate("UpdateBusSetup")}
            style={styles.settingsBtn}
          >
            <Ionicons name="settings-outline" size={20} color="#6B7280" />
          </TouchableOpacity>
        </View>

        <View style={styles.stats}>
          <Stat label="Trips Today" value={tripsToday} />
          <Stat label="Passengers" value={passengers} green />
          <Stat label="Capacity" value={capacity} orange />
        </View>
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Live Tracking Feed</Text>

        <View style={styles.liveCard}>
          <View style={styles.liveHeader}>
            <View style={[styles.liveChip, liveChipStyle]}>
              <Text style={[styles.liveChipText, liveChipTextStyle]}>
                {locationState === "live"
                  ? "Live"
                  : locationState === "starting"
                  ? "Starting"
                  : "Offline"}
              </Text>
            </View>
            <Text style={styles.liveUpdated}>
              Last Sync: {formatAge(liveLocation?.updatedAt)}
            </Text>
          </View>

          <View style={styles.liveCoordRow}>
            <Ionicons name="navigate-outline" size={15} color="#2563EB" />
            <Text style={styles.liveCoordText}>
              {formatCoord(liveLocation?.lat)}, {formatCoord(liveLocation?.lng)}
            </Text>
          </View>

          {!!locationError && (
            <Text style={styles.liveError}>{locationError}</Text>
          )}
          {loadingDriver && (
            <View style={{ marginTop: 8 }}>
              <ActivityIndicator size="small" color="#3B82F6" />
            </View>
          )}
        </View>
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Pickup Requests</Text>
        <View style={styles.requestsWrap}>
          {loadingRequests ? (
            <ActivityIndicator size="small" color="#3B82F6" />
          ) : pickupRequests.length === 0 ? (
            <Text style={styles.requestsEmptyText}>
              No pending pickup requests
            </Text>
          ) : (
            pickupRequests.map((request) => {
              const requestId = getRequestId(request);
              const actionLoading = !!requestActionLoading[requestId];
              const fareLocked = isFareLocked(request);
              const paymentStatus = String(
                request?.payment?.status || "unpaid"
              );
              const draftOffer =
                Number(driverOfferDrafts[requestId]) ||
                Number(request?.fare?.driverOffer) ||
                Number(request?.fare?.estimatedAmount) ||
                0;
              const showSeatActions =
                fareLocked && paymentStatus === "paid";

              return (
                <View key={requestId} style={styles.requestCard}>
                  <View style={styles.requestHeader}>
                    <Text style={styles.requestPassengerName}>
                      {request.passengerName}
                    </Text>
                    <Text style={styles.requestAge}>
                      {formatRequestAge(request.createdAt)}
                    </Text>
                  </View>
                  <Text style={styles.requestMeta}>Bus: {request.busId}</Text>
                  <Text style={styles.requestMeta}>
                    Seats: {request.seatsRequested}
                  </Text>
                  <Text style={styles.requestMeta}>
                    Stop: {request.pickupLocation?.label || "Live Stop"} (
                    {formatCoord(request.pickupLocation?.lat)},
                    {formatCoord(request.pickupLocation?.lng)})
                  </Text>
                  <Text style={styles.requestMeta}>
                    Est. Fare:{" "}
                    {formatMinorAmount(
                      request?.fare?.estimatedAmount,
                      request?.fare?.currency
                    )}
                  </Text>
                  <Text style={styles.requestMeta}>
                    Passenger Offer:{" "}
                    {formatMinorAmount(
                      request?.fare?.passengerOffer,
                      request?.fare?.currency
                    )}
                  </Text>
                  <Text style={styles.requestMeta}>
                    Driver Offer:{" "}
                    {formatMinorAmount(
                      request?.fare?.driverOffer,
                      request?.fare?.currency
                    )}
                  </Text>

                  <TouchableOpacity
                    style={styles.requestMapBtn}
                    onPress={() => openPickupMapPreview(request)}
                  >
                    <Ionicons name="map-outline" size={15} color="#1D4ED8" />
                    <Text style={styles.requestMapBtnText}>Map Preview</Text>
                  </TouchableOpacity>

                  {!fareLocked ? (
                    <View style={styles.negotiationBox}>
                      <Text style={styles.negotiationTitle}>
                        Fare Negotiation
                      </Text>
                      <Text style={styles.requestMeta}>
                        Driver Range:{" "}
                        {formatMinorAmount(
                          request?.fare?.minDriverOffer,
                          request?.fare?.currency
                        )}{" "}
                        -{" "}
                        {formatMinorAmount(
                          request?.fare?.maxDriverOffer,
                          request?.fare?.currency
                        )}
                      </Text>
                      <View style={styles.driverOfferAdjustRow}>
                        <TouchableOpacity
                          style={styles.driverOfferAdjustBtn}
                          onPress={() => nudgeDriverDraftOffer(request, "dec")}
                          disabled={actionLoading}
                        >
                          <Text style={styles.driverOfferAdjustBtnText}>-</Text>
                        </TouchableOpacity>
                        <View style={styles.driverOfferCenter}>
                          <Text style={styles.driverOfferLabel}>Your Rate</Text>
                          <Text style={styles.driverOfferValue}>
                            {formatMinorAmount(
                              draftOffer,
                              request?.fare?.currency
                            )}
                          </Text>
                        </View>
                        <TouchableOpacity
                          style={styles.driverOfferAdjustBtn}
                          onPress={() => nudgeDriverDraftOffer(request, "inc")}
                          disabled={actionLoading}
                        >
                          <Text style={styles.driverOfferAdjustBtnText}>+</Text>
                        </TouchableOpacity>
                      </View>

                      {/* ── FIX: 2×2 grid layout for action buttons ── */}
                      <View style={styles.requestActionsGrid}>
                        <View style={styles.requestActionsRow}>
                          <TouchableOpacity
                            style={[
                              styles.requestSeatBtn,
                              actionLoading && { opacity: 0.7 },
                            ]}
                            onPress={() => sendDriverOffer(request)}
                            disabled={actionLoading}
                          >
                            <Text style={styles.requestSeatBtnText}>
                              Send Driver Rate
                            </Text>
                          </TouchableOpacity>
                          <TouchableOpacity
                            style={[
                              styles.requestOkBtn,
                              actionLoading && { opacity: 0.7 },
                            ]}
                            onPress={() => acceptPassengerOffer(request)}
                            disabled={actionLoading}
                          >
                            <Text style={styles.requestOkBtnText}>
                              Accept Passenger
                            </Text>
                          </TouchableOpacity>
                        </View>
                        <View style={styles.requestActionsRow}>
                          <TouchableOpacity
                            style={[
                              styles.requestNotifyBtn,
                              actionLoading && { opacity: 0.7 },
                            ]}
                            onPress={() => notifyPassengerArrival(request)}
                            disabled={actionLoading}
                          >
                            <Text style={styles.requestNotifyBtnText}>
                              Notify Arrival
                            </Text>
                          </TouchableOpacity>
                          <TouchableOpacity
                            style={[
                              styles.requestNotifyBtn,
                              actionLoading && { opacity: 0.7 },
                            ]}
                            onPress={() => notifyPassengerDelay(request)}
                            disabled={actionLoading}
                          >
                            <Text style={styles.requestNotifyBtnText}>
                              Delay 5m
                            </Text>
                          </TouchableOpacity>
                        </View>
                      </View>
                    </View>
                  ) : showSeatActions ? (
                    <View style={styles.requestActionsGrid}>
                      <View style={styles.requestActionsRow}>
                        <TouchableOpacity
                          style={[
                            styles.requestSeatBtn,
                            request.seatsAddedByDriver &&
                              styles.requestSeatBtnDone,
                            actionLoading && { opacity: 0.7 },
                          ]}
                          onPress={() => handleSeatsAdded(request)}
                          disabled={request.seatsAddedByDriver || actionLoading}
                        >
                          <Text
                            style={[
                              styles.requestSeatBtnText,
                              request.seatsAddedByDriver &&
                                styles.requestSeatBtnTextDone,
                            ]}
                          >
                            {request.seatsAddedByDriver
                              ? "Seats Added"
                              : "+ Add Seats"}
                          </Text>
                        </TouchableOpacity>

                        <TouchableOpacity
                          style={[
                            styles.requestOkBtn,
                            actionLoading && { opacity: 0.7 },
                          ]}
                          onPress={() => handlePicked(request)}
                          disabled={actionLoading}
                        >
                          <Text style={styles.requestOkBtnText}>OK Picked</Text>
                        </TouchableOpacity>
                      </View>

                      <View style={styles.requestActionsRow}>
                        <TouchableOpacity
                          style={[
                            styles.requestNotifyBtn,
                            actionLoading && { opacity: 0.7 },
                          ]}
                          onPress={() => notifyPassengerArrival(request)}
                          disabled={actionLoading}
                        >
                          <Text style={styles.requestNotifyBtnText}>
                            Notify Arrival
                          </Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={[
                            styles.requestNotifyBtn,
                            actionLoading && { opacity: 0.7 },
                          ]}
                          onPress={() => notifyPassengerDelay(request)}
                          disabled={actionLoading}
                        >
                          <Text style={styles.requestNotifyBtnText}>
                            Delay 5m
                          </Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  ) : (
                    <View style={styles.waitingFareBox}>
                      <Text style={styles.waitingFareText}>
                        {paymentStatus === "paid"
                          ? "Payment confirmed. You can now add seats and pick passenger."
                          : "Fare is locked. Waiting for passenger payment."}
                      </Text>
                    </View>
                  )}
                </View>
              );
            })
          )}
        </View>
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Bus Load Status</Text>

        <View style={styles.loadRow}>
          {["Empty", "Half", "Full"].map((s) => (
            <View
              key={s}
              style={[styles.loadCard, loadStatus === s && styles.loadActive]}
            >
              <Text style={styles.loadLabel}>{s}</Text>
              <Text style={styles.loadRange}>
                {s === "Empty" ? "0-30%" : s === "Half" ? "31-70%" : "71-100%"}
              </Text>
            </View>
          ))}
        </View>

        <Text style={styles.loadCurrent}>Current Load: {loadPercent}%</Text>
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionTitle}>QR Ticket Validation</Text>
        <View style={styles.scannerCard}>
          <Text style={styles.scannerTitle}>Scan Passenger E-Ticket</Text>
          <Text style={styles.scannerSubTitle}>
            Validate paid QR tickets before passenger boarding.
          </Text>
          {!!scannerMessage && (
            <Text style={styles.scannerInlineMessage}>{scannerMessage}</Text>
          )}
          <TouchableOpacity
            style={styles.scannerButton}
            onPress={openTicketScanner}
          >
            <Ionicons name="qr-code-outline" size={18} color="#FFFFFF" />
            <Text style={styles.scannerButtonText}>Open QR Scanner</Text>
          </TouchableOpacity>
        </View>
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Manage Passengers</Text>

        <View style={styles.passengerRow}>
          <TouchableOpacity
            style={styles.circleBtn}
            onPress={() => adjustPassengers(-1)}
          >
            <Text style={styles.circleText}>-</Text>
          </TouchableOpacity>

          <Text style={styles.passengerCount}>{passengers}</Text>

          <TouchableOpacity
            style={[styles.circleBtn, styles.greenCircle]}
            onPress={() => adjustPassengers(1)}
          >
            <Text style={styles.circleText}>+</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.bulkRow}>
          <TouchableOpacity
            style={styles.bulkBtn}
            onPress={() => adjustPassengers(-5)}
          >
            <Text style={styles.bulkText}>-5</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.bulkBtn, styles.bulkGreen]}
            onPress={() => adjustPassengers(5)}
          >
            <Text style={[styles.bulkText, { color: "#FFF" }]}>+5</Text>
          </TouchableOpacity>
        </View>
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Trip Management</Text>

        <View style={styles.tripRow}>
          <TouchableOpacity style={styles.completeBtn} onPress={completeTrip}>
            <Ionicons name="checkmark-circle" size={20} color="#FFF" />
            <Text style={styles.btnText}>Complete Trip</Text>
          </TouchableOpacity>

          <TouchableOpacity style={styles.resetBtn} onPress={resetDay}>
            <Ionicons name="refresh" size={20} color="#374151" />
            <Text style={styles.resetText}>Reset Day</Text>
          </TouchableOpacity>
        </View>
      </View>

      <View style={styles.section}>
        <View style={styles.tripCard}>
          <View style={styles.tripHeader}>
            <Text style={styles.tripLabel}>Current Trip</Text>

            <View
              style={[
                styles.tripBadge,
                (driverStatus || loadStatus) === "Empty"
                  ? { backgroundColor: "#DCFCE7" }
                  : (driverStatus || loadStatus) === "Half"
                  ? { backgroundColor: "#FEF3C7" }
                  : { backgroundColor: "#FEE2E2" },
              ]}
            >
              <Text
                style={[
                  styles.tripBadgeText,
                  (driverStatus || loadStatus) === "Empty"
                    ? { color: "#166534" }
                    : (driverStatus || loadStatus) === "Half"
                    ? { color: "#92400E" }
                    : { color: "#991B1B" },
                ]}
              >
                {driverStatus || loadStatus}
              </Text>
            </View>
          </View>

          <Text style={styles.tripRoute}>
            {loadingDriver
              ? "Loading route..."
              : busStart === "Not set" && busDestination === "Not set"
              ? "No active route"
              : `${busStart} - ${busDestination}`}
          </Text>

          <View style={styles.tripFooter}>
            <Ionicons name="time-outline" size={14} color="#6B7280" />
            <Text style={styles.tripTime}>
              {onDuty
                ? "Passengers can track this bus in real-time"
                : "Turn on duty to enable tracking"}
            </Text>
          </View>
        </View>
      </View>

      <Modal
        visible={scannerVisible}
        transparent
        animationType="slide"
        onRequestClose={closeTicketScanner}
      >
        <View style={styles.scannerModalOverlay}>
          <View style={styles.scannerModalCard}>
            <View style={styles.scannerModalHeader}>
              <Text style={styles.scannerModalTitle}>Scan E-Ticket QR</Text>
              <TouchableOpacity onPress={closeTicketScanner}>
                <Ionicons name="close-outline" size={24} color="#374151" />
              </TouchableOpacity>
            </View>

            <View style={styles.cameraWrap}>
              <CameraView
                style={styles.cameraPreview}
                barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
                onBarcodeScanned={
                  scannerVisible ? handleTicketScanned : undefined
                }
              />
            </View>

            {scannerLoading ? (
              <View style={{ marginTop: 10 }}>
                <ActivityIndicator size="small" color="#2563EB" />
              </View>
            ) : null}

            {!!scannerMessage && (
              <Text style={styles.scannerStatusText}>{scannerMessage}</Text>
            )}
            <Text style={styles.scannerHintText}>
              Point camera at the passenger QR e-ticket.
            </Text>
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
}

// ─── Sub-components ───────────────────────────────────────────────────────────

const Stat = ({ label, value, green, orange }) => (
  <View style={styles.stat}>
    <Text
      style={[
        styles.statValue,
        green && { color: "#16A34A" },
        orange && { color: "#EA580C" },
      ]}
    >
      {value}
    </Text>
    <Text style={styles.statLabel}>{label}</Text>
  </View>
);

// ─── Styles ───────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#F3F4F6" },
  header: {
    paddingTop: 56,
    paddingBottom: 70,
    paddingHorizontal: 20,
    borderBottomLeftRadius: 24,
    borderBottomRightRadius: 24,
    flexDirection: "row",
    justifyContent: "space-between",
  },
  headerTitle: { fontSize: 24, fontWeight: "700", color: "#FFF" },
  headerSubtitle: { fontSize: 14, color: "#E0F2FE", marginTop: 4 },
  logoutButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: "rgba(255,255,255,0.25)",
    justifyContent: "center",
    alignItems: "center",
  },
  dutyCard: {
    backgroundColor: "#14B8A6",
    margin: 20,
    marginTop: -40,
    borderRadius: 16,
    padding: 20,
    flexDirection: "row",
    justifyContent: "space-between",
  },
  dutyTitle: { fontSize: 18, fontWeight: "700", color: "#064E3B" },
  dutySub: { color: "#065F46" },
  card: { backgroundColor: "#FFF", margin: 20, borderRadius: 16, padding: 20 },
  busHeader: { flexDirection: "row", justifyContent: "space-between" },
  busLeft: { flexDirection: "row", gap: 12 },
  busIcon: {
    width: 56,
    height: 56,
    borderRadius: 12,
    backgroundColor: "#EFF6FF",
    justifyContent: "center",
    alignItems: "center",
  },
  busTitle: { fontSize: 18, fontWeight: "700" },
  locationRow: { flexDirection: "row", alignItems: "center", gap: 4 },
  busStart: { color: "#16A34A", fontSize: 12 },
  settingsBtn: { padding: 6 },
  stats: { flexDirection: "row", marginTop: 16 },
  stat: { flex: 1, alignItems: "center" },
  statValue: { fontSize: 24, fontWeight: "700", color: "#2563EB" },
  statLabel: { color: "#6B7280", fontSize: 12 },
  section: { padding: 20 },
  sectionTitle: { fontWeight: "700", marginBottom: 12 },
  liveCard: {
    backgroundColor: "#FFFFFF",
    borderRadius: 12,
    padding: 14,
    borderWidth: 1,
    borderColor: "#E5E7EB",
  },
  liveHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 10,
  },
  liveChip: { borderRadius: 8, paddingVertical: 4, paddingHorizontal: 10 },
  liveChipOnline: { backgroundColor: "#DCFCE7" },
  liveChipStarting: { backgroundColor: "#FEF3C7" },
  liveChipOffline: { backgroundColor: "#F3F4F6" },
  liveChipText: { fontSize: 12, fontWeight: "700" },
  liveChipTextOnline: { color: "#166534" },
  liveChipTextStarting: { color: "#92400E" },
  liveChipTextOffline: { color: "#4B5563" },
  liveUpdated: { color: "#6B7280", fontSize: 12 },
  liveCoordRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  liveCoordText: { color: "#1F2937", fontWeight: "600" },
  liveError: { color: "#DC2626", marginTop: 8, fontSize: 12, fontWeight: "600" },
  requestsWrap: {
    backgroundColor: "#FFFFFF",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#E5E7EB",
    padding: 12,
  },
  requestsEmptyText: { color: "#6B7280", fontWeight: "600" },
  requestCard: {
    borderWidth: 1,
    borderColor: "#E5E7EB",
    borderRadius: 12,
    padding: 12,
    marginBottom: 10,
    backgroundColor: "#F9FAFB",
  },
  requestHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  requestPassengerName: { fontSize: 15, fontWeight: "700", color: "#111827" },
  requestAge: { fontSize: 12, color: "#6B7280" },
  requestMeta: { marginTop: 4, color: "#374151", fontSize: 12 },
  requestMapBtn: {
    marginTop: 10,
    borderWidth: 1,
    borderColor: "#BFDBFE",
    backgroundColor: "#EFF6FF",
    borderRadius: 8,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 9,
  },
  requestMapBtnText: { color: "#1D4ED8", fontWeight: "700", fontSize: 12 },
  negotiationBox: {
    marginTop: 10,
    backgroundColor: "#EFF6FF",
    borderWidth: 1,
    borderColor: "#BFDBFE",
    borderRadius: 10,
    padding: 10,
  },
  negotiationTitle: {
    color: "#1D4ED8",
    fontSize: 12,
    fontWeight: "800",
    marginBottom: 4,
  },
  driverOfferAdjustRow: {
    marginTop: 8,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  driverOfferAdjustBtn: {
    width: 34,
    height: 34,
    borderRadius: 8,
    backgroundColor: "#2563EB",
    justifyContent: "center",
    alignItems: "center",
  },
  driverOfferAdjustBtnText: {
    color: "#FFFFFF",
    fontSize: 20,
    fontWeight: "700",
    marginTop: -1,
  },
  driverOfferCenter: { flex: 1, alignItems: "center" },
  driverOfferLabel: { color: "#64748B", fontSize: 11, fontWeight: "600" },
  driverOfferValue: {
    color: "#0F172A",
    fontSize: 16,
    fontWeight: "800",
    marginTop: 1,
  },
  // ── FIXED: replaced single flexWrap row with explicit 2×2 grid ──
  requestActionsGrid: {
    marginTop: 12,
    gap: 8,
  },
  requestActionsRow: {
    flexDirection: "row",
    gap: 8,
  },
  requestSeatBtn: {
    flex: 1,
    backgroundColor: "#DBEAFE",
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 12,
    paddingHorizontal: 6,
  },
  requestSeatBtnDone: { backgroundColor: "#DCFCE7" },
  requestSeatBtnText: { color: "#1D4ED8", fontWeight: "700", fontSize: 13 },
  requestSeatBtnTextDone: { color: "#166534" },
  requestOkBtn: {
    flex: 1,
    backgroundColor: "#10B981",
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 12,
    paddingHorizontal: 6,
  },
  requestOkBtnText: { color: "#FFFFFF", fontWeight: "700", fontSize: 13 },
  requestNotifyBtn: {
    flex: 1,
    backgroundColor: "#F3F4F6",
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 12,
    paddingHorizontal: 6,
    borderWidth: 1,
    borderColor: "#E5E7EB",
  },
  requestNotifyBtnText: { color: "#374151", fontWeight: "700", fontSize: 13 },
  waitingFareBox: {
    marginTop: 10,
    paddingVertical: 9,
    paddingHorizontal: 10,
    borderRadius: 9,
    backgroundColor: "#F1F5F9",
    borderWidth: 1,
    borderColor: "#CBD5E1",
  },
  waitingFareText: { color: "#334155", fontWeight: "600", fontSize: 12 },
  scannerCard: {
    backgroundColor: "#FFFFFF",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#E5E7EB",
    padding: 14,
  },
  scannerTitle: { fontSize: 15, fontWeight: "700", color: "#111827" },
  scannerSubTitle: { marginTop: 4, color: "#6B7280", fontSize: 12 },
  scannerInlineMessage: {
    marginTop: 8,
    color: "#1D4ED8",
    fontWeight: "600",
    fontSize: 12,
  },
  scannerButton: {
    marginTop: 12,
    backgroundColor: "#2563EB",
    borderRadius: 9,
    paddingVertical: 10,
    alignItems: "center",
    justifyContent: "center",
    flexDirection: "row",
    gap: 6,
  },
  scannerButtonText: { color: "#FFFFFF", fontWeight: "700", fontSize: 13 },
  scannerModalOverlay: {
    flex: 1,
    backgroundColor: "rgba(17,24,39,0.6)",
    justifyContent: "center",
    alignItems: "center",
    padding: 16,
  },
  scannerModalCard: {
    width: "100%",
    backgroundColor: "#FFFFFF",
    borderRadius: 16,
    padding: 14,
  },
  scannerModalHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 10,
  },
  scannerModalTitle: { fontSize: 18, fontWeight: "700", color: "#111827" },
  cameraWrap: {
    width: "100%",
    aspectRatio: 1,
    overflow: "hidden",
    borderRadius: 12,
    backgroundColor: "#0F172A",
  },
  cameraPreview: { flex: 1 },
  scannerStatusText: {
    marginTop: 10,
    color: "#1D4ED8",
    fontWeight: "600",
    fontSize: 12,
  },
  scannerHintText: {
    marginTop: 8,
    color: "#6B7280",
    fontSize: 12,
    textAlign: "center",
  },
  loadRow: { flexDirection: "row", gap: 12 },
  loadCard: {
    flex: 1,
    borderRadius: 12,
    borderWidth: 2,
    borderColor: "#E5E7EB",
    padding: 16,
    alignItems: "center",
  },
  loadActive: { borderColor: "#22C55E", backgroundColor: "#ECFDF5" },
  loadLabel: { fontWeight: "600" },
  loadRange: { fontWeight: "700" },
  loadCurrent: { marginTop: 8, color: "#6B7280" },
  tripRow: { flexDirection: "row", gap: 12 },
  completeBtn: {
    flex: 1,
    backgroundColor: "#8B5CF6",
    borderRadius: 12,
    padding: 14,
    flexDirection: "row",
    justifyContent: "center",
    gap: 8,
  },
  btnText: { color: "#FFF", fontWeight: "600" },
  resetBtn: {
    flex: 1,
    borderRadius: 12,
    padding: 14,
    borderWidth: 1,
    borderColor: "#E5E7EB",
    flexDirection: "row",
    justifyContent: "center",
    gap: 8,
  },
  resetText: { fontWeight: "600" },
  passengerRow: {
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
    gap: 24,
  },
  circleBtn: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: "#E5E7EB",
    justifyContent: "center",
    alignItems: "center",
  },
  greenCircle: { backgroundColor: "#16A34A" },
  circleText: { fontSize: 24, fontWeight: "700", color: "#FFF" },
  passengerCount: { fontSize: 32, fontWeight: "700" },
  bulkRow: { flexDirection: "row", gap: 12, marginTop: 12 },
  bulkBtn: {
    flex: 1,
    padding: 14,
    borderRadius: 12,
    backgroundColor: "#E5E7EB",
    alignItems: "center",
  },
  bulkGreen: { backgroundColor: "#16A34A" },
  bulkText: { fontWeight: "700" },
  tripCard: {
    backgroundColor: "#FFF",
    borderRadius: 12,
    padding: 16,
    marginTop: 16,
  },
  tripHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  tripLabel: { color: "#6B7280", fontSize: 12 },
  tripBadge: {
    backgroundColor: "#DCFCE7",
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  tripBadgeText: { color: "#166534", fontWeight: "600", fontSize: 12 },
  tripRoute: { fontSize: 16, fontWeight: "700", marginVertical: 8 },
  tripFooter: { flexDirection: "row", alignItems: "center", gap: 6 },
  tripTime: { color: "#6B7280", fontSize: 12 },
});