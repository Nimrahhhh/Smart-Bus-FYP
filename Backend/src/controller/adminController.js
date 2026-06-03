"use strict";
const express = require("express");
const mongoose = require("mongoose");
const router = express.Router();
const User = require("../models/user.model");
const Driver = require("../models/driver.model");
const FromLocation = require("../models/fromlocation.model");
const ToLocation = require("../models/tolocation.model");
const PickupRequest = require("../models/pickupRequest.model");

// ─── Admin Guard ───────────────────────────────────────────────────────────────
const requireAdmin = async (req, res, next) => {
  try {
    const userId = req?.user?.id;
    if (!userId || !mongoose.Types.ObjectId.isValid(userId)) {
      return res.status(401).json({ success: false, message: "Invalid user session" });
    }

    const user = await User.findById(userId).select("userType name email");
    if (!user) {
      return res.status(401).json({ success: false, message: "User not found" });
    }
    if (user.userType !== "Admin") {
      return res.status(403).json({ success: false, message: "Admin access required" });
    }

    req.adminUser = user;
    next();
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message || "Admin check failed" });
  }
};

// ─── Helpers ───────────────────────────────────────────────────────────────────
const parseLocationPayload = (body) => {
  const name = String(body?.name || "").trim();
  const lat = Number(body?.lat);
  const lng = Number(body?.lng);

  if (!name) return { error: "name is required" };
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) return { error: "lat must be between -90 and 90" };
  if (!Number.isFinite(lng) || lng < -180 || lng > 180) return { error: "lng must be between -180 and 180" };

  return { value: { name, lat, lng } };
};

const deleteLocationDocument = async (Model, identifier, routeFieldPath, locationTypeLabel) => {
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

const toBusRow = (driver) => ({
  id: driver._id,
  busId: driver.busId,
  busCapacity: driver.busCapacity,
  status: driver.status,
  isOnline: !!driver.isOnline,
  route: {
    from: driver?.route?.from?.name || "Unknown",
    fromLat: driver?.route?.from?.lat || null,
    fromLng: driver?.route?.from?.lng || null,
    to: driver?.route?.to?.name || "Unknown",
    toLat: driver?.route?.to?.lat || null,
    toLng: driver?.route?.to?.lng || null,
  },
  routeDistanceKm: driver?.routeDistanceKm || null,
  liveLocation: driver?.liveLocation || null,
  liveLocationUpdatedAt: driver?.liveLocation?.updatedAt || null,
  createdAt: driver.createdAt,
});

router.use(requireAdmin);

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/admin/analytics
// ─────────────────────────────────────────────────────────────────────────────
router.get("/analytics", async (req, res) => {
  try {
    const [drivers, totalPassengers, totalFromLocations, totalToLocations] = await Promise.all([
      Driver.find().sort({ createdAt: -1 }),
      User.countDocuments({ userType: "Passenger" }),
      FromLocation.countDocuments(),
      ToLocation.countDocuments(),
    ]);

    const totalDrivers = drivers.length;
    const onDutyDrivers = drivers.filter((item) => item.isOnline).length;
    const totalBuses = drivers.length;
    const fullBuses = drivers.filter((item) => item.status === "Full").length;
    const halfBuses = drivers.filter((item) => item.status === "Half").length;
    const emptyBuses = drivers.filter((item) => item.status === "Empty").length;

    res.json({
      success: true,
      analytics: {
        totalDrivers,
        onDutyDrivers,
        totalBuses,
        totalPassengers,
        totalFromLocations,
        totalToLocations,
        busesByLoad: {
          full: fullBuses,
          half: halfBuses,
          empty: emptyBuses,
        },
      },
      buses: drivers.map(toBusRow),
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message || "Failed to fetch analytics" });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/admin/drivers  — full driver details list
// ─────────────────────────────────────────────────────────────────────────────
router.get("/drivers", async (req, res) => {
  try {
    const drivers = await Driver.find().sort({ createdAt: -1 });
    res.json({
      success: true,
      count: drivers.length,
      data: drivers.map(toBusRow),
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message || "Failed to fetch drivers" });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// DELETE /api/admin/drivers/:id  — delete driver + cascade cleanup
// ─────────────────────────────────────────────────────────────────────────────
router.delete("/drivers/:id", async (req, res) => {
  try {
    const { id } = req.params;
    const cleaned = String(id || "").trim();

    if (!cleaned) {
      return res.status(400).json({ success: false, message: "Driver ID is required" });
    }

    // Find by Mongo _id or busId
    let driver = null;
    if (mongoose.Types.ObjectId.isValid(cleaned)) {
      driver = await Driver.findById(cleaned);
    }
    if (!driver) {
      driver = await Driver.findOne({ busId: cleaned });
    }

    if (!driver) {
      return res.status(404).json({ success: false, message: "Driver / Bus not found" });
    }

    // Cascade: cancel all active pickup requests for this driver
    const cancelResult = await PickupRequest.updateMany(
      {
        driverId: driver._id,
        status: { $in: ["pending", "accepted"] },
      },
      {
        $set: { status: "cancelled" },
      }
    );

    // Delete the driver document
    await driver.deleteOne();

    res.json({
      success: true,
      message: `Driver (Bus: ${driver.busId}) deleted successfully`,
      cancelledRequests: cancelResult?.modifiedCount || 0,
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message || "Failed to delete driver" });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/admin/passengers  — all passenger users
// ─────────────────────────────────────────────────────────────────────────────
router.get("/passengers", async (req, res) => {
  try {
    const passengers = await User.find({ userType: "Passenger" })
      .select("name email phone profilePicture")
      .sort({ name: 1 });

    res.json({
      success: true,
      count: passengers.length,
      data: passengers,
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message || "Failed to fetch passengers" });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/admin/transactions  — all passenger payment transactions
// Query params: ?status=all|paid|pending|failed&page=1&limit=50
// ─────────────────────────────────────────────────────────────────────────────
router.get("/transactions", async (req, res) => {
  try {
    const { status = "all", page = 1, limit = 100 } = req.query;
    const parsedPage = Math.max(1, parseInt(page, 10) || 1);
    const parsedLimit = Math.min(200, Math.max(1, parseInt(limit, 10) || 100));
    const skip = (parsedPage - 1) * parsedLimit;

    // Build filter
    const filter = {};
    if (status && status !== "all") {
      const validStatuses = ["unpaid", "pending", "paid", "failed"];
      if (validStatuses.includes(status)) {
        filter["payment.status"] = status;
      }
    }

    const [requests, total] = await Promise.all([
      PickupRequest.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(parsedLimit)
        .select(
          "passengerId passengerName busId seatsRequested status payment fare pickupLocation destinationLocation createdAt updatedAt pickedAt"
        ),
      PickupRequest.countDocuments(filter),
    ]);

    // Build transaction rows
    const transactions = requests.map((req) => ({
      id: req._id,
      passengerId: req.passengerId,
      passengerName: req.passengerName || "Unknown",
      busId: req.busId || "—",
      seatsRequested: req.seatsRequested || 1,
      requestStatus: req.status,
      paymentStatus: req?.payment?.status || "unpaid",
      currency: (req?.payment?.currency || "pkr").toUpperCase(),
      amountPerSeat: req?.payment?.amountPerSeat || 0,
      amountTotal: req?.payment?.amountTotal || 0,
      paidAt: req?.payment?.paidAt || null,
      distanceKm: req?.fare?.distanceKm || 0,
      finalAmount: req?.fare?.finalAmount || 0,
      pickupLabel: req?.pickupLocation?.label || "",
      destinationLabel: req?.destinationLocation?.label || "",
      stripeSessionId: req?.payment?.stripeCheckoutSessionId || null,
      createdAt: req.createdAt,
    }));

    // Summary stats
    const paidCount = transactions.filter((t) => t.paymentStatus === "paid").length;
    const paidTotal = transactions
      .filter((t) => t.paymentStatus === "paid")
      .reduce((sum, t) => sum + (t.amountTotal || 0), 0);

    res.json({
      success: true,
      total,
      page: parsedPage,
      limit: parsedLimit,
      summary: {
        paidCount,
        paidTotalMinor: paidTotal,
        paidTotalPKR: (paidTotal / 100).toFixed(2),
      },
      data: transactions,
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message || "Failed to fetch transactions" });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/admin/locations/from
// ─────────────────────────────────────────────────────────────────────────────
router.get("/locations/from", async (req, res) => {
  try {
    const items = await FromLocation.find().sort({ name: 1 });
    res.json({ success: true, count: items.length, data: items });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message || "Failed to fetch from locations" });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/admin/locations/to
// ─────────────────────────────────────────────────────────────────────────────
router.get("/locations/to", async (req, res) => {
  try {
    const items = await ToLocation.find().sort({ name: 1 });
    res.json({ success: true, count: items.length, data: items });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message || "Failed to fetch to locations" });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/admin/locations/from
// ─────────────────────────────────────────────────────────────────────────────
router.post("/locations/from", async (req, res) => {
  try {
    const parsed = parseLocationPayload(req.body);
    if (parsed.error) return res.status(400).json({ success: false, message: parsed.error });

    const existing = await FromLocation.findOne({
      name: { $regex: `^${parsed.value.name}$`, $options: "i" },
    });
    if (existing) {
      return res.status(409).json({ success: false, message: "From location already exists" });
    }

    const doc = new FromLocation(parsed.value);
    await doc.save();

    res.json({ success: true, location: doc });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message || "Failed to create from location" });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/admin/locations/to
// ─────────────────────────────────────────────────────────────────────────────
router.post("/locations/to", async (req, res) => {
  try {
    const parsed = parseLocationPayload(req.body);
    if (parsed.error) return res.status(400).json({ success: false, message: parsed.error });

    const existing = await ToLocation.findOne({
      name: { $regex: `^${parsed.value.name}$`, $options: "i" },
    });
    if (existing) {
      return res.status(409).json({ success: false, message: "To location already exists" });
    }

    const doc = new ToLocation(parsed.value);
    await doc.save();

    res.json({ success: true, location: doc });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message || "Failed to create to location" });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// DELETE /api/admin/locations/from/:id
// ─────────────────────────────────────────────────────────────────────────────
router.delete("/locations/from/:id", async (req, res) => {
  try {
    const { id } = req.params;
    const result = await deleteLocationDocument(FromLocation, id, "route.from.id", "From");
    if (result.error) {
      return res.status(result.error.statusCode).json({ success: false, message: result.error.message });
    }
    const suffix = result.unlinkedRoutes
      ? ` and unlinked from ${result.unlinkedRoutes} driver route(s)`
      : "";
    res.json({ success: true, message: `From location deleted successfully${suffix}`, location: result.doc });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message || "Failed to delete from location" });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// DELETE /api/admin/locations/to/:id
// ─────────────────────────────────────────────────────────────────────────────
router.delete("/locations/to/:id", async (req, res) => {
  try {
    const { id } = req.params;
    const result = await deleteLocationDocument(ToLocation, id, "route.to.id", "To");
    if (result.error) {
      return res.status(result.error.statusCode).json({ success: false, message: result.error.message });
    }
    const suffix = result.unlinkedRoutes
      ? ` and unlinked from ${result.unlinkedRoutes} driver route(s)`
      : "";
    res.json({ success: true, message: `To location deleted successfully${suffix}`, location: result.doc });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message || "Failed to delete to location" });
  }
});

module.exports = router;
