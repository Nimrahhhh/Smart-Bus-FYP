"use strict";
const express = require("express");
const mongoose = require("mongoose");
const router = express.Router();
const Driver = require("../models/driver.model");
const FromLocation = require("../models/fromlocation.model");
const ToLocation = require("../models/tolocation.model");
const PickupRequest = require("../models/pickupRequest.model");
const Notification = require("../models/notification.model");
const { haversineDistanceKm, estimateEtaMinutes, toNumberOrNull } = require("../helper/geo");

const VALID_STATUSES = ["Empty", "Half", "Full"];
const LIVE_STALE_AFTER_MS = 3 * 60 * 1000;
const DEFAULT_SPEED_BY_STATUS = {
  Empty: 32,
  Half: 27,
  Full: 22,
};

const roundTo = (value, digits = 2) => {
  if (!Number.isFinite(value)) return null;
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};

const escapeRegex = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const normalizeIdentifier = (value) => {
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

const toRouteEndpoint = (locationDoc) => ({
  id: locationDoc.id,
  name: locationDoc.name,
  lat: locationDoc.lat,
  lng: locationDoc.lng,
});

const routePointMatchesLocation = (routePoint, locationDoc) => {
  if (!routePoint || !locationDoc) return false;
  if (routePoint.id && String(routePoint.id) === String(locationDoc.id)) return true;

  const routeName = (routePoint.name || "").trim().toLowerCase();
  const locationName = (locationDoc.name || "").trim().toLowerCase();
  const latDiff = Math.abs((routePoint.lat || 0) - (locationDoc.lat || 0));
  const lngDiff = Math.abs((routePoint.lng || 0) - (locationDoc.lng || 0));
  return routeName === locationName && latDiff < 0.0001 && lngDiff < 0.0001;
};

const resolveDriverSpeedKmh = (driver) => {
  const liveSpeed = toNumberOrNull(driver?.liveLocation?.speedKmh);
  if (liveSpeed !== null && liveSpeed >= 5 && liveSpeed <= 120) return liveSpeed;
  return DEFAULT_SPEED_BY_STATUS[driver?.status] || 25;
};

const buildDriverTrackingView = (driverDoc) => {
  const driver = driverDoc.toObject ? driverDoc.toObject() : driverDoc;
  const lat = toNumberOrNull(driver?.liveLocation?.lat);
  const lng = toNumberOrNull(driver?.liveLocation?.lng);
  const hasLiveLocation = lat !== null && lng !== null;

  const liveUpdatedAt = driver?.liveLocation?.updatedAt ? new Date(driver.liveLocation.updatedAt) : null;
  const locationAgeMs = liveUpdatedAt ? Date.now() - liveUpdatedAt.getTime() : null;
  const isLocationStale = !liveUpdatedAt || locationAgeMs > LIVE_STALE_AFTER_MS;

  const destinationDistanceKm = hasLiveLocation
    ? haversineDistanceKm({ lat, lng }, driver?.route?.to)
    : null;
  const pickupDistanceKm = hasLiveLocation
    ? haversineDistanceKm({ lat, lng }, driver?.route?.from)
    : null;
  const routeDistanceKm =
    toNumberOrNull(driver?.routeDistanceKm) ?? haversineDistanceKm(driver?.route?.from, driver?.route?.to);
  const speedKmh = resolveDriverSpeedKmh(driver);
  const etaToDestinationMinutes =
    destinationDistanceKm !== null ? estimateEtaMinutes(destinationDistanceKm, speedKmh) : null;

  let progressPercent = null;
  if (routeDistanceKm && destinationDistanceKm !== null) {
    progressPercent = Math.round(((routeDistanceKm - destinationDistanceKm) / routeDistanceKm) * 100);
    progressPercent = Math.min(100, Math.max(0, progressPercent));
  }

  return {
    _id: driver._id,
    busId: driver.busId,
    busCapacity: driver.busCapacity,
    status: driver.status,
    isOnline: !!driver.isOnline,
    route: driver.route,
    liveLocation: hasLiveLocation
      ? {
          lat,
          lng,
          accuracy: toNumberOrNull(driver?.liveLocation?.accuracy),
          speedKmh: roundTo(toNumberOrNull(driver?.liveLocation?.speedKmh)),
          heading: toNumberOrNull(driver?.liveLocation?.heading),
          updatedAt: liveUpdatedAt ? liveUpdatedAt.toISOString() : null,
        }
      : null,
    tracking: {
      isTrackable: !!driver.isOnline && hasLiveLocation && !isLocationStale,
      isLocationStale,
      locationAgeSeconds: locationAgeMs !== null ? Math.max(0, Math.round(locationAgeMs / 1000)) : null,
      destinationDistanceKm: roundTo(destinationDistanceKm),
      pickupDistanceKm: roundTo(pickupDistanceKm),
      routeDistanceKm: roundTo(routeDistanceKm),
      progressPercent,
      etaToDestinationMinutes,
      speedKmh: roundTo(speedKmh),
    },
    createdAt: driver.createdAt,
  };
};

const findDriverByIdentifier = async (identifier) => {
  const normalized = normalizeIdentifier(identifier);
  if (!normalized) return null;

  if (mongoose.Types.ObjectId.isValid(normalized)) {
    const byId = await Driver.findById(normalized);
    if (byId) return byId;
  }

  const byBusId = await Driver.findOne({ busId: normalized });
  if (byBusId) return byBusId;

  return Driver.findOne({
    busId: { $regex: `^${escapeRegex(normalized)}$`, $options: "i" },
  });
};

const parseLocationPayload = (payload) => {
  const lat = toNumberOrNull(payload?.lat);
  const lng = toNumberOrNull(payload?.lng);
  if (lat === null || lng === null) return { error: "lat and lng are required numbers" };
  if (lat < -90 || lat > 90) return { error: "lat must be between -90 and 90" };
  if (lng < -180 || lng > 180) return { error: "lng must be between -180 and 180" };

  const accuracy = toNumberOrNull(payload?.accuracy);
  const speedKmh = toNumberOrNull(payload?.speedKmh);
  const heading = toNumberOrNull(payload?.heading);

  return {
    value: {
      lat,
      lng,
      accuracy: accuracy !== null && accuracy >= 0 ? accuracy : null,
      speedKmh: speedKmh !== null && speedKmh >= 0 ? speedKmh : null,
      heading,
      updatedAt: new Date(),
    },
  };
};

// POST /api/driver/bus - create a new driver with route
router.post("/bus", async (req, res) => {
  try {
    const { busId, busCapacity, fromId, toId, status } = req.body;

    if (!busId || busCapacity === undefined || !fromId || !toId) {
      return res.status(400).json({ success: false, message: "All fields are required" });
    }

    const parsedCapacity = Number(busCapacity);
    if (!Number.isFinite(parsedCapacity) || parsedCapacity < 10 || parsedCapacity > 100) {
      return res
        .status(400)
        .json({ success: false, message: "busCapacity must be a number between 10 and 100" });
    }

    if (status !== undefined && !VALID_STATUSES.includes(status)) {
      return res.status(400).json({ success: false, message: "Invalid status" });
    }

    const [fromLocation, toLocation] = await Promise.all([
      FromLocation.findOne({ id: fromId }),
      ToLocation.findOne({ id: toId }),
    ]);

    if (!fromLocation || !toLocation) {
      return res.status(404).json({ success: false, message: "From or To location not found" });
    }

    const routeDistanceKm = haversineDistanceKm(fromLocation, toLocation);

    const driver = new Driver({
      busId: String(busId).trim(),
      busCapacity: parsedCapacity,
      status: status || "Empty",
      isOnline: false,
      route: {
        from: toRouteEndpoint(fromLocation),
        to: toRouteEndpoint(toLocation),
      },
      routeDistanceKm,
      liveLocation: {
        lat: null,
        lng: null,
        accuracy: null,
        speedKmh: null,
        heading: null,
        updatedAt: null,
      },
    });

    await driver.save();
    res.json({ success: true, driver: buildDriverTrackingView(driver) });
  } catch (error) {
    if (error?.code === 11000) {
      return res.status(409).json({ success: false, message: "busId already exists" });
    }
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/driver - get all drivers (supports route filters and online filter)
router.get("/", async (req, res) => {
  try {
    const { includeOffline = "true", fromId, toId, includeFull = "true" } = req.query;
    const showOffline = String(includeOffline).toLowerCase() === "true";
    const showFull = String(includeFull).toLowerCase() === "true";

    let fromLocation = null;
    let toLocation = null;
    if (fromId) fromLocation = await FromLocation.findOne({ id: fromId });
    if (toId) toLocation = await ToLocation.findOne({ id: toId });

    if (fromId && !fromLocation) {
      return res.status(404).json({ success: false, message: "From location not found" });
    }
    if (toId && !toLocation) {
      return res.status(404).json({ success: false, message: "To location not found" });
    }

    const drivers = await Driver.find().sort({ createdAt: -1 });
    const filtered = drivers.filter((driver) => {
      if (!showOffline && !driver.isOnline) return false;
      if (!showFull && driver.status === "Full") return false;
      if (fromLocation && !routePointMatchesLocation(driver.route?.from, fromLocation)) return false;
      if (toLocation && !routePointMatchesLocation(driver.route?.to, toLocation)) return false;
      return true;
    });

    const data = filtered.map(buildDriverTrackingView);
    res.json({ success: true, count: data.length, data });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/driver/route/live?fromId=..&toId=..
router.get("/route/live", async (req, res) => {
  try {
    const { fromId, toId, includeOffline = "false", includeFull = "false" } = req.query;
    if (!fromId || !toId) {
      return res.status(400).json({ success: false, message: "fromId and toId are required" });
    }

    const [fromLocation, toLocation] = await Promise.all([
      FromLocation.findOne({ id: fromId }),
      ToLocation.findOne({ id: toId }),
    ]);

    if (!fromLocation || !toLocation) {
      return res.status(404).json({ success: false, message: "From or To location not found" });
    }

    const showOffline = String(includeOffline).toLowerCase() === "true";
    const showFull = String(includeFull).toLowerCase() === "true";

    const drivers = await Driver.find().sort({ createdAt: -1 });
    const matched = drivers.filter((driver) => {
      if (!routePointMatchesLocation(driver.route?.from, fromLocation)) return false;
      if (!routePointMatchesLocation(driver.route?.to, toLocation)) return false;
      if (!showOffline && !driver.isOnline) return false;
      if (!showFull && driver.status === "Full") return false;
      return true;
    });

    const data = matched.map(buildDriverTrackingView);
    res.json({ success: true, count: data.length, data });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/driver/:id/live - get one driver with tracking metadata
router.get("/:id/live", async (req, res) => {
  try {
    const driver = await findDriverByIdentifier(req.params.id);
    if (!driver) {
      return res.status(404).json({ success: false, message: "Driver not found" });
    }
    res.json({ success: true, driver: buildDriverTrackingView(driver) });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/driver/:id - get driver by ID
router.get("/:id", async (req, res) => {
  try {
    const driver = await findDriverByIdentifier(req.params.id);
    if (!driver) {
      return res.status(404).json({ success: false, message: "Driver not found" });
    }
    res.json({ success: true, driver: buildDriverTrackingView(driver) });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// PATCH /api/driver/:id/location - update driver live coordinates
router.patch("/:id/location", async (req, res) => {
  try {
    const driver = await findDriverByIdentifier(req.params.id);
    if (!driver) {
      return res.status(404).json({ success: false, message: "Driver not found" });
    }

    const parsed = parseLocationPayload(req.body);
    if (parsed.error) {
      return res.status(400).json({ success: false, message: parsed.error });
    }

    driver.liveLocation = parsed.value;
    if (req.body.isOnline !== undefined) {
      driver.isOnline = Boolean(req.body.isOnline);
    } else {
      driver.isOnline = true;
    }

    await driver.save();
    res.json({ success: true, driver: buildDriverTrackingView(driver) });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// PATCH /api/driver/:id/presence - update online/offline presence
router.patch("/:id/presence", async (req, res) => {
  try {
    const driver = await findDriverByIdentifier(req.params.id);
    if (!driver) {
      return res.status(404).json({ success: false, message: "Driver not found" });
    }

    if (typeof req.body.isOnline !== "boolean") {
      return res.status(400).json({ success: false, message: "isOnline must be a boolean" });
    }

    driver.isOnline = req.body.isOnline;
    await driver.save();
    res.json({ success: true, driver: buildDriverTrackingView(driver) });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// PATCH /api/driver/:id - update driver details
router.patch("/:id", async (req, res) => {
  try {
    const { busId, busCapacity, fromId, toId, status, isOnline, passengerCount } = req.body;
    const driver = await findDriverByIdentifier(req.params.id);

    if (!driver) {
      return res.status(404).json({ success: false, message: "Driver not found" });
    }

    if (busId !== undefined) {
      if (typeof busId !== "string" || busId.trim() === "") {
        return res.status(400).json({ success: false, message: "busId must be a non-empty string" });
      }
      driver.busId = busId.trim();
    }

    if (busCapacity !== undefined) {
      const parsedCapacity = Number(busCapacity);
      if (!Number.isFinite(parsedCapacity) || parsedCapacity < 10 || parsedCapacity > 100) {
        return res
          .status(400)
          .json({ success: false, message: "busCapacity must be a number between 10 and 100" });
      }
      driver.busCapacity = parsedCapacity;
    }

    if (passengerCount !== undefined) {
      const parsedCount = Number(passengerCount);
      if (!Number.isFinite(parsedCount) || parsedCount < 0 || parsedCount > (driver.busCapacity || 100)) {
        return res
          .status(400)
          .json({ success: false, message: "passengerCount must be a non-negative number not exceeding bus capacity" });
      }
      driver.passengerCount = parsedCount;
    }

    if (status !== undefined) {
      if (!VALID_STATUSES.includes(status)) {
        return res.status(400).json({ success: false, message: "Invalid status" });
      }
      driver.status = status;
    }

    if (isOnline !== undefined) {
      if (typeof isOnline !== "boolean") {
        return res.status(400).json({ success: false, message: "isOnline must be a boolean" });
      }
      driver.isOnline = isOnline;
    }

    const routeChanged = Boolean(fromId || toId);
    if (fromId || toId) {
      let fromPoint = driver.route.from;
      let toPoint = driver.route.to;

      if (fromId) {
        const fromLocation = await FromLocation.findOne({ id: fromId });
        if (!fromLocation) {
          return res.status(404).json({ success: false, message: "From location not found" });
        }
        fromPoint = toRouteEndpoint(fromLocation);
      }

      if (toId) {
        const toLocation = await ToLocation.findOne({ id: toId });
        if (!toLocation) {
          return res.status(404).json({ success: false, message: "To location not found" });
        }
        toPoint = toRouteEndpoint(toLocation);
      }

      driver.route = { from: fromPoint, to: toPoint };
      driver.routeDistanceKm = haversineDistanceKm(fromPoint, toPoint);
    }

    await driver.save();

    // If route changed, send a route_change notification to active passengers for this driver
    if (routeChanged) {
      try {
        const activeRequests = await PickupRequest.find({
          driverId: driver._id,
          status: { $in: ["pending", "accepted"] },
        });
        if (activeRequests && activeRequests.length > 0) {
          const notifications = activeRequests.map((r) => ({
            recipientId: r.passengerId,
            driverId: driver._id,
            pickupRequestId: r._id,
            type: "route_change",
            title: "Route Changed",
            message: `Driver updated route: ${driver.route?.from?.name || ""} → ${driver.route?.to?.name || ""}`,
            metadata: { busId: driver.busId },
          }));
          await Notification.insertMany(notifications);
        }
      } catch (notifErr) {
        console.warn("Failed to create route change notifications:", notifErr);
      }
    }

    res.json({ success: true, driver: buildDriverTrackingView(driver) });
  } catch (error) {
    console.error("Driver PATCH error:", error);
    if (error?.code === 11000) {
      return res.status(409).json({ success: false, message: "busId already exists" });
    }
    res.status(500).json({ success: false, message: error.message || "Internal Server Error" });
  }
});

module.exports = router;