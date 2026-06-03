"use strict";
const express = require("express");
const router = express.Router();
const mongoose = require("mongoose");
const fetch = require("node-fetch");
const FromLocation = require("../models/fromlocation.model");
const ToLocation = require("../models/tolocation.model");
const Driver = require("../models/driver.model");
const User = require("../models/user.model");

const ensureAdmin = async (req, res, next) => {
  try {
    const userId = req?.user?.id;
    if (!userId || !mongoose.Types.ObjectId.isValid(userId)) {
      return res.status(401).json({ success: false, message: "Invalid user session" });
    }

    const user = await User.findById(userId).select("userType");
    if (!user || user.userType !== "Admin") {
      return res.status(403).json({ success: false, message: "Admin access required" });
    }

    return next();
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message || "Authorization failed" });
  }
};

const parseLocationPayload = (body) => {
  const name = String(body?.name || "").trim();
  const lat = Number(body?.lat);
  const lng = Number(body?.lng);

  if (!name) return { error: "name is required" };
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) return { error: "lat must be between -90 and 90" };
  if (!Number.isFinite(lng) || lng < -180 || lng > 180) return { error: "lng must be between -180 and 180" };

  return { value: { name, lat, lng } };
};

const createLocationDoc = async (Model, body, locationTypeLabel) => {
  const parsed = parseLocationPayload(body);
  if (parsed.error) return { error: { statusCode: 400, message: parsed.error } };

  const existing = await Model.findOne({
    name: { $regex: `^${parsed.value.name}$`, $options: "i" },
  });
  if (existing) {
    return { error: { statusCode: 409, message: `${locationTypeLabel} location already exists` } };
  }

  const doc = new Model(parsed.value);
  await doc.save();
  return { doc };
};

const deleteLocationDoc = async (Model, identifier, routeFieldPath, locationTypeLabel) => {
  const cleaned = String(identifier || "").trim();
  if (!cleaned) {
    return { error: { statusCode: 400, message: "Location identifier is required" } };
  }

  let doc =
    mongoose.Types.ObjectId.isValid(cleaned) ? await Model.findById(cleaned) : await Model.findOne({ id: cleaned });

  if (!doc && mongoose.Types.ObjectId.isValid(cleaned)) {
    doc = await Model.findOne({ id: cleaned });
  }

  if (!doc) {
    return { error: { statusCode: 404, message: `${locationTypeLabel} location not found` } };
  }

  let unlinkedRoutes = 0;
  if (doc.id) {
    const inUseCount = await Driver.countDocuments({ [routeFieldPath]: doc.id });
    if (inUseCount > 0) {
      const unlinkResult = await Driver.updateMany({ [routeFieldPath]: doc.id }, { $set: { [routeFieldPath]: null } });
      unlinkedRoutes = unlinkResult?.modifiedCount || 0;
    }
  }

  await doc.deleteOne();
  return { doc, unlinkedRoutes };
};

// Add From Location
router.post("/fromlocation", ensureAdmin, async (req, res) => {
  try {
    const result = await createLocationDoc(FromLocation, req.body, "From");
    if (result.error) {
      return res.status(result.error.statusCode).json({ success: false, message: result.error.message });
    }
    res.json({ success: true, location: result.doc });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// Add To Location
router.post("/tolocation", ensureAdmin, async (req, res) => {
  try {
    const result = await createLocationDoc(ToLocation, req.body, "To");
    if (result.error) {
      return res.status(result.error.statusCode).json({ success: false, message: result.error.message });
    }
    res.json({ success: true, location: result.doc });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// Add From Location (REST-style)
router.post("/from", ensureAdmin, async (req, res) => {
  try {
    const result = await createLocationDoc(FromLocation, req.body, "From");
    if (result.error) {
      return res.status(result.error.statusCode).json({ success: false, message: result.error.message });
    }
    res.json({ success: true, location: result.doc });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// Add To Location (REST-style)
router.post("/to", ensureAdmin, async (req, res) => {
  try {
    const result = await createLocationDoc(ToLocation, req.body, "To");
    if (result.error) {
      return res.status(result.error.statusCode).json({ success: false, message: result.error.message });
    }
    res.json({ success: true, location: result.doc });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// Get All From Locations
router.get("/from", async (req, res) => {
  try {
    const locations = await FromLocation.find().sort({ name: 1 });
    res.json({ success: true, data: locations });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// Get All To Locations
router.get("/to", async (req, res) => {
  try {
    const locations = await ToLocation.find().sort({ name: 1 });
    res.json({ success: true, data: locations });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// Delete From Location
router.delete("/from/:id", ensureAdmin, async (req, res) => {
  try {
    const result = await deleteLocationDoc(FromLocation, req.params.id, "route.from.id", "From");
    if (result.error) {
      return res.status(result.error.statusCode).json({ success: false, message: result.error.message });
    }
    const suffix = result.unlinkedRoutes
      ? ` and unlinked from ${result.unlinkedRoutes} driver route(s)`
      : "";
    res.json({ success: true, message: `From location deleted successfully${suffix}`, location: result.doc });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// Delete To Location
router.delete("/to/:id", ensureAdmin, async (req, res) => {
  try {
    const result = await deleteLocationDoc(ToLocation, req.params.id, "route.to.id", "To");
    if (result.error) {
      return res.status(result.error.statusCode).json({ success: false, message: result.error.message });
    }
    const suffix = result.unlinkedRoutes
      ? ` and unlinked from ${result.unlinkedRoutes} driver route(s)`
      : "";
    res.json({ success: true, message: `To location deleted successfully${suffix}`, location: result.doc });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// Delete From Location (legacy path compatibility)
router.delete("/fromlocation/:id", ensureAdmin, async (req, res) => {
  try {
    const result = await deleteLocationDoc(FromLocation, req.params.id, "route.from.id", "From");
    if (result.error) {
      return res.status(result.error.statusCode).json({ success: false, message: result.error.message });
    }
    const suffix = result.unlinkedRoutes
      ? ` and unlinked from ${result.unlinkedRoutes} driver route(s)`
      : "";
    res.json({ success: true, message: `From location deleted successfully${suffix}`, location: result.doc });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// Delete To Location (legacy path compatibility)
router.delete("/tolocation/:id", ensureAdmin, async (req, res) => {
  try {
    const result = await deleteLocationDoc(ToLocation, req.params.id, "route.to.id", "To");
    if (result.error) {
      return res.status(result.error.statusCode).json({ success: false, message: result.error.message });
    }
    const suffix = result.unlinkedRoutes
      ? ` and unlinked from ${result.unlinkedRoutes} driver route(s)`
      : "";
    res.json({ success: true, message: `To location deleted successfully${suffix}`, location: result.doc });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// ─── Google Maps Proxy Endpoints (to avoid CORS issues on frontend) ────────

// POST /api/location/geocode - Geocode address to lat/lng
router.post("/geocode", async (req, res) => {
  try {
    const { address } = req.body;
    if (!address || typeof address !== "string") {
      return res.status(400).json({ success: false, message: "Valid address string is required" });
    }

    const GOOGLE_MAPS_KEY = process.env.GOOGLE_MAPS_API_KEY;
    if (!GOOGLE_MAPS_KEY) {
      console.error("Google Maps API key not configured");
      return res.status(500).json({ success: false, message: "Google Maps API key not configured" });
    }

    const url = `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(address)}&key=${GOOGLE_MAPS_KEY}`;
    const response = await fetch(url);
    const data = await response.json();

    if (data.status !== "OK" || !data.results || data.results.length === 0) {
      return res.status(404).json({ success: false, message: "Location not found" });
    }

    const location = data.results[0].geometry.location;
    return res.json({
      success: true,
      data: {
        latitude: location.lat,
        longitude: location.lng,
        address: data.results[0].formatted_address,
      },
    });
  } catch (error) {
    console.error("Geocode endpoint error:", error);
    res.status(500).json({ success: false, message: error.message || "Failed to geocode address" });
  }
});

// POST /api/location/directions - Get directions between two points
router.post("/directions", async (req, res) => {
  try {
    const { originLat, originLng, destinationLat, destinationLng, mode = "driving" } = req.body;

    // Validate input coordinates
    const origin = { lat: Number(originLat), lng: Number(originLng) };
    const destination = { lat: Number(destinationLat), lng: Number(destinationLng) };

    if (
      !Number.isFinite(origin.lat) || !Number.isFinite(origin.lng) ||
      !Number.isFinite(destination.lat) || !Number.isFinite(destination.lng)
    ) {
      return res.status(400).json({ success: false, message: "Valid origin and destination coordinates are required" });
    }

    const GOOGLE_MAPS_KEY = process.env.GOOGLE_MAPS_API_KEY;
    if (!GOOGLE_MAPS_KEY) {
      console.error("Google Maps API key not configured");
      return res.status(500).json({ success: false, message: "Google Maps API key not configured" });
    }

    const url = `https://maps.googleapis.com/maps/api/directions/json?origin=${origin.lat},${origin.lng}&destination=${destination.lat},${destination.lng}&mode=${encodeURIComponent(mode)}&key=${GOOGLE_MAPS_KEY}`;
    
    console.log("Fetching directions from Google Maps API...", { origin, destination, mode });
    const response = await fetch(url);
    
    if (!response.ok) {
      console.error(`Google Maps API error: ${response.status} ${response.statusText}`);
      const responseText = await response.text();
      console.error("Response body:", responseText);
      return res.status(response.status).json({ 
        success: false, 
        message: `Google Maps API returned ${response.status}` 
      });
    }

    const data = await response.json();

    if (data.status !== "OK") {
      console.warn(`Google Maps API returned status: ${data.status}`, data.error_message);
      return res.status(400).json({ 
        success: false, 
        message: data.error_message || `No route found (${data.status})` 
      });
    }

    if (!data.routes || data.routes.length === 0) {
      return res.status(404).json({ success: false, message: "No route found" });
    }

    const route = data.routes[0];
    const polylinePoints = route.overview_polyline?.points || "";

    return res.json({
      success: true,
      data: {
        distance: route.legs?.[0]?.distance?.value || 0,
        distanceText: route.legs?.[0]?.distance?.text || "Unknown",
        duration: route.legs?.[0]?.duration?.value || 0,
        durationText: route.legs?.[0]?.duration?.text || "Unknown",
        polylinePoints,
        routes: data.routes.length,
      },
    });
  } catch (error) {
    console.error("Directions endpoint error:", error);
    res.status(500).json({ 
      success: false, 
      message: error.message || "Failed to fetch directions",
      error: process.env.NODE_ENV === "development" ? error.toString() : undefined
    });
  }
});

// GET /api/location/test-directions - Simple test endpoint
router.get("/test-directions", async (req, res) => {
  try {
    const GOOGLE_MAPS_KEY = process.env.GOOGLE_MAPS_API_KEY;
    
    return res.json({
      success: true,
      data: {
        googleMapsKeyConfigured: !!GOOGLE_MAPS_KEY,
        keyLength: GOOGLE_MAPS_KEY ? GOOGLE_MAPS_KEY.length : 0,
        nodeVersion: process.version,
        nodeFetchAvailable: typeof fetch !== "undefined",
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

module.exports = router;
