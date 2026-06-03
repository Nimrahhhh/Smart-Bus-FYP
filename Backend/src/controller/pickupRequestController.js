"use strict";
const express = require("express");
const mongoose = require("mongoose");
const Stripe = require("stripe");
const QRCode = require("qrcode");
const { randomUUID } = require("crypto");

const router = express.Router();
const Driver = require("../models/driver.model");
const PickupRequest = require("../models/pickupRequest.model");
const User = require("../models/user.model");
const Notification = require("../models/notification.model");
const { haversineDistanceKm } = require("../helper/geo");

const STRIPE_SECRET_KEY = process.env.STRIPE_SECRET_KEY || "";
const STRIPE_CURRENCY = String(process.env.STRIPE_CURRENCY || "pkr").toLowerCase();
const STRIPE_MODE = String(process.env.STRIPE_MODE || "").toLowerCase();
const STRIPE_SUCCESS_URL =
  process.env.STRIPE_CHECKOUT_SUCCESS_URL || "http://localhost:8000/api/pickup/payment-success";
const STRIPE_CANCEL_URL =
  process.env.STRIPE_CHECKOUT_CANCEL_URL || "http://localhost:8000/api/pickup/payment-cancelled";
const STRIPE_WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET || "";

// ─── Fare Calculation Configuration ───────────────────────────────────────
// Base formula: perSeatRupees = BASE + (distance * PER_KM)
// Example: 4 km trip = 10 + (4 * 10) = 50 PKR per seat
// For 3-5 km distance: approximately 40-60 PKR per seat
const FARE_BASE_RUPEES = Number(process.env.FARE_BASE_RUPEES || 10);
const FARE_PER_KM_RUPEES = Number(process.env.FARE_PER_KM_RUPEES || 10);
const FARE_MIN_RUPEES = Number(process.env.FARE_MIN_RUPEES || 30);
const FARE_ROUNDING_RUPEES = Number(process.env.FARE_ROUNDING_RUPEES || 5);
const FARE_STEP_RUPEES = Number(process.env.FARE_STEP_RUPEES || 5);
const PASSENGER_ADJUST_LIMIT_PERCENT = Number(process.env.FARE_PASSENGER_ADJUST_LIMIT_PERCENT || 0.25);
const DRIVER_MIN_MULTIPLIER = Number(process.env.FARE_DRIVER_MIN_MULTIPLIER || 0.75);
const DRIVER_MAX_MULTIPLIER = Number(process.env.FARE_DRIVER_MAX_MULTIPLIER || 1.5);
const MAX_CHECKOUT_EXP_MINUTES = 30;
const CURRENCY_MIN_AMOUNT = {
  usd: 50,
  pkr: 15000,
};

// Mock mode: only when STRIPE_MODE=mock or using the legacy mock key.
// STRIPE_MODE=test still uses real Stripe (test credentials).
const IS_MOCK_MODE = STRIPE_MODE === "mock" || STRIPE_SECRET_KEY === "sk_test_mock";
const stripe = STRIPE_SECRET_KEY && !IS_MOCK_MODE ? new Stripe(STRIPE_SECRET_KEY) : null;

const toNumber = (value) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

const isValidLatLng = (lat, lng) => {
  if (lat === null || lng === null) return false;
  if (lat < -90 || lat > 90) return false;
  if (lng < -180 || lng > 180) return false;
  return true;
};

const normalizePercent = (value, fallback) => {
  if (!Number.isFinite(value)) return fallback;
  if (value <= 0) return fallback;
  return value;
};

const roundTo = (value, digits = 2) => {
  if (!Number.isFinite(value)) return null;
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};

const rupeesToMinor = (value) => {
  if (!Number.isFinite(value) || value < 0) return 0;
  return Math.round(value * 100);
};

const roundRupeesToStep = (amountRupees, stepRupees) => {
  const safeAmount = Number.isFinite(amountRupees) ? amountRupees : 0;
  const safeStep = Number.isFinite(stepRupees) && stepRupees > 0 ? stepRupees : 10;
  return Math.max(safeStep, Math.round(safeAmount / safeStep) * safeStep);
};

const toMinorAmount = (value) => {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(n);
};

const clampAmount = (value, min, max) => {
  if (!Number.isFinite(value)) return min;
  if (value < min) return min;
  if (value > max) return max;
  return value;
};

const roundToStep = (value, step) => {
  const safeValue = Number.isFinite(value) ? value : 0;
  const safeStep = Number.isFinite(step) && step > 0 ? step : 1;
  return Math.round(safeValue / safeStep) * safeStep;
};

const sanitizeFareComputationInput = (distanceKm, seatsRequested) => {
  const safeDistanceKm = Number.isFinite(distanceKm) && distanceKm > 0 ? distanceKm : 0;
  const safeSeats = Number.isFinite(seatsRequested) && seatsRequested > 0 ? Math.round(seatsRequested) : 1;
  return { safeDistanceKm, safeSeats };
};

const buildFareQuote = ({ distanceKm, seatsRequested, passengerOfferAmount = null }) => {
  const { safeDistanceKm, safeSeats } = sanitizeFareComputationInput(distanceKm, seatsRequested);

  const baseRupees = Number.isFinite(FARE_BASE_RUPEES) ? FARE_BASE_RUPEES : 10;
  const perKmRupees = Number.isFinite(FARE_PER_KM_RUPEES) ? FARE_PER_KM_RUPEES : 10;
  const minRupees = Number.isFinite(FARE_MIN_RUPEES) ? FARE_MIN_RUPEES : 30;
  const roundingRupees = Number.isFinite(FARE_ROUNDING_RUPEES) && FARE_ROUNDING_RUPEES > 0 ? FARE_ROUNDING_RUPEES : 5;
  const stepRupees = Number.isFinite(FARE_STEP_RUPEES) && FARE_STEP_RUPEES > 0 ? FARE_STEP_RUPEES : 5;
  const passengerLimit = normalizePercent(PASSENGER_ADJUST_LIMIT_PERCENT, 0.25);
  const driverMinMultiplier = normalizePercent(DRIVER_MIN_MULTIPLIER, 0.75);
  const driverMaxMultiplier = normalizePercent(DRIVER_MAX_MULTIPLIER, 1.5);

  // Calculate per-seat fare: base + (km * per_km_rate)
  // Example: 4 km = 10 + (4 * 10) = 50 PKR per seat
  const perSeatRupeesRaw = baseRupees + safeDistanceKm * perKmRupees;
  const perSeatRupees = roundRupeesToStep(Math.max(minRupees, perSeatRupeesRaw), roundingRupees);
  const estimatedTotalMinor = rupeesToMinor(perSeatRupees * safeSeats);
  const stepMinor = rupeesToMinor(stepRupees);

  // Passenger offer range: can adjust ±25% from estimated
  const minPassengerOffer = Math.max(
    stepMinor,
    roundToStep(Math.round(estimatedTotalMinor * (1 - passengerLimit)), stepMinor)
  );
  const maxPassengerOffer = Math.max(
    minPassengerOffer + stepMinor,
    roundToStep(Math.round(estimatedTotalMinor * (1 + passengerLimit)), stepMinor)
  );

  // Driver offer range: from 75% to 150% of estimated
  const minDriverOffer = Math.max(
    stepMinor,
    roundToStep(Math.round(estimatedTotalMinor * driverMinMultiplier), stepMinor)
  );
  const maxDriverOffer = Math.max(
    minDriverOffer + stepMinor,
    roundToStep(Math.round(estimatedTotalMinor * driverMaxMultiplier), stepMinor)
  );

  const fallbackPassengerOffer = clampAmount(estimatedTotalMinor, minPassengerOffer, maxPassengerOffer);
  const passengerOffer = passengerOfferAmount === null
    ? fallbackPassengerOffer
    : clampAmount(passengerOfferAmount, minPassengerOffer, maxPassengerOffer);

  return {
    distanceKm: roundTo(safeDistanceKm, 2) || 0,
    estimatedAmount: estimatedTotalMinor,
    stepAmount: stepMinor,
    minPassengerOffer,
    maxPassengerOffer,
    minDriverOffer,
    maxDriverOffer,
    passengerOffer,
  };
};

const calculateDistanceKm = (start, end) => {
  const distance = haversineDistanceKm(start, end);
  return Number.isFinite(distance) ? distance : 0;
};

const isPassengerUser = async (userId) => {
  if (!userId || !mongoose.Types.ObjectId.isValid(userId)) return false;
  const user = await User.findById(userId).select("userType");
  const role = String(user?.userType || "").trim().toLowerCase();
  return role === "passenger";
};

const isDriverUser = async (userId) => {
  if (!userId || !mongoose.Types.ObjectId.isValid(userId)) return false;
  const user = await User.findById(userId).select("userType");
  const role = String(user?.userType || "").trim().toLowerCase();
  return role === "driver";
};

// Check role from JWT token (faster, no DB lookup needed)
const isRoleFromToken = (userObj, requiredRole) => {
  if (!userObj) return false;
  const role = String(userObj?.userType || "").trim().toLowerCase();
  return role === requiredRole.toLowerCase();
};

const normalizeObjectIdString = (value) => {
  if (value === null || value === undefined) return "";
  return String(value).trim().replace(/^['"]|['"]$/g, "");
};

const isFareLocked = (fare) => fare?.status === "locked" && Number(fare?.finalAmount) > 0;

const lockFareOnRequest = (request, amountMinor, lockedBy = "system") => {
  const amount = toMinorAmount(amountMinor);
  if (!amount) return false;
  request.fare = {
    ...request.fare,
    status: "locked",
    finalAmount: amount,
    lockedBy,
    lockedAt: new Date(),
    lastOfferedAt: new Date(),
  };
  request.payment = {
    ...request.payment,
    status: request.payment?.status === "paid" ? "paid" : "unpaid",
    currency: STRIPE_CURRENCY,
    amountPerSeat: Math.max(1, Math.round(amount / Math.max(1, Number(request.seatsRequested) || 1))),
    amountTotal: amount,
    stripeCheckoutSessionId: null,
    stripePaymentIntentId: null,
    paidAt: request.payment?.status === "paid" ? request.payment?.paidAt || new Date() : null,
  };
  return true;
};

const ensureNegotiationOpen = (request) => {
  if (!request) return { ok: false, statusCode: 404, message: "Request not found" };
  if (isTerminalStatus(request.status)) {
    return { ok: false, statusCode: 400, message: "This request is already closed" };
  }
  if (request.payment?.status === "paid") {
    return { ok: false, statusCode: 409, message: "Fare can no longer be changed after payment" };
  }
  return { ok: true };
};

const hydrateRequestFareBounds = (request) => {
  const currentFare = request?.fare || {};
  const hasBounds =
    Number(currentFare?.minPassengerOffer) > 0 &&
    Number(currentFare?.maxPassengerOffer) > 0 &&
    Number(currentFare?.minDriverOffer) > 0 &&
    Number(currentFare?.maxDriverOffer) > 0 &&
    Number(currentFare?.stepAmount) > 0 &&
    Number(currentFare?.estimatedAmount) > 0;
  if (hasBounds) return;

  const distanceKm =
    Number(currentFare?.distanceKm) > 0
      ? Number(currentFare.distanceKm)
      : calculateDistanceKm(request?.pickupLocation, request?.destinationLocation);

  const quote = buildFareQuote({
    distanceKm,
    seatsRequested: request?.seatsRequested || 1,
    passengerOfferAmount: toMinorAmount(currentFare?.passengerOffer),
  });

  request.fare = {
    ...currentFare,
    currency: currentFare?.currency || STRIPE_CURRENCY,
    distanceKm: quote.distanceKm,
    estimatedAmount: quote.estimatedAmount,
    stepAmount: quote.stepAmount,
    minPassengerOffer: quote.minPassengerOffer,
    maxPassengerOffer: quote.maxPassengerOffer,
    minDriverOffer: quote.minDriverOffer,
    maxDriverOffer: quote.maxDriverOffer,
    passengerOffer: Number(currentFare?.passengerOffer) > 0 ? Number(currentFare.passengerOffer) : quote.passengerOffer,
    driverOffer: Number(currentFare?.driverOffer) || 0,
    finalAmount: Number(currentFare?.finalAmount) || 0,
    status: currentFare?.status || "pending_driver",
  };
};

const resolveDestinationLocation = (payloadDestination, fallbackDriver) => {
  const lat = toNumber(payloadDestination?.lat);
  const lng = toNumber(payloadDestination?.lng);
  const label = payloadDestination?.label ? String(payloadDestination.label).trim() : "";
  if (isValidLatLng(lat, lng)) {
    return { label, lat, lng };
  }

  const fallbackLat = toNumber(fallbackDriver?.route?.to?.lat);
  const fallbackLng = toNumber(fallbackDriver?.route?.to?.lng);
  if (isValidLatLng(fallbackLat, fallbackLng)) {
    return {
      label: label || String(fallbackDriver?.route?.to?.name || "Destination"),
      lat: fallbackLat,
      lng: fallbackLng,
    };
  }
  return null;
};

const isActiveRequestStatus = (status) => status === "pending" || status === "accepted";
const isTerminalStatus = (status) => status === "picked" || status === "cancelled";

const toClientRequest = (doc) => {
  const item = doc.toObject ? doc.toObject() : doc;
  return {
    id: item._id,
    _id: item._id,
    passengerId: item.passengerId,
    passengerName: item.passengerName,
    driverId: item.driverId,
    busId: item.busId,
    pickupLocation: item.pickupLocation,
    destinationLocation: item.destinationLocation || null,
    seatsRequested: item.seatsRequested,
    seatsAddedByDriver: !!item.seatsAddedByDriver,
    status: item.status,
    fare: {
      status: item?.fare?.status || "pending_driver",
      currency: item?.fare?.currency || STRIPE_CURRENCY,
      distanceKm: item?.fare?.distanceKm || 0,
      estimatedAmount: item?.fare?.estimatedAmount || 0,
      stepAmount: item?.fare?.stepAmount || 0,
      minPassengerOffer: item?.fare?.minPassengerOffer || 0,
      maxPassengerOffer: item?.fare?.maxPassengerOffer || 0,
      minDriverOffer: item?.fare?.minDriverOffer || 0,
      maxDriverOffer: item?.fare?.maxDriverOffer || 0,
      passengerOffer: item?.fare?.passengerOffer || 0,
      driverOffer: item?.fare?.driverOffer || 0,
      finalAmount: item?.fare?.finalAmount || 0,
      lockedBy: item?.fare?.lockedBy || null,
      lockedAt: item?.fare?.lockedAt || null,
      lastOfferedAt: item?.fare?.lastOfferedAt || null,
    },
    payment: {
      status: item?.payment?.status || "unpaid",
      currency: item?.payment?.currency || STRIPE_CURRENCY,
      amountPerSeat: item?.payment?.amountPerSeat || 0,
      amountTotal: item?.payment?.amountTotal || 0,
      paidAt: item?.payment?.paidAt || null,
      stripeCheckoutSessionId: item?.payment?.stripeCheckoutSessionId || null,
    },
    ticket: {
      status: item?.ticket?.status || "not_issued",
      number: item?.ticket?.number || null,
      qrCodeDataUrl: item?.ticket?.qrCodeDataUrl || null,
      issuedAt: item?.ticket?.issuedAt || null,
      validatedAt: item?.ticket?.validatedAt || null,
      validatedByDriverId: item?.ticket?.validatedByDriverId || null,
    },
    pickedAt: item.pickedAt,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
  };
};

const ensureStripeReady = (res) => {
  if (!stripe && !IS_MOCK_MODE) {
    res.status(503).json({
      success: false,
      message: "Stripe is not configured. Set STRIPE_SECRET_KEY in backend .env",
    });
    return false;
  }
  if (IS_MOCK_MODE) {
    console.log("⚠️  Running in MOCK MODE - Payments are simulated and auto-confirmed");
  } else if (stripe) {
    console.log("✅ Running in REAL Stripe MODE (Test credentials) - Currency: " + STRIPE_CURRENCY.toUpperCase());
  }
  return true;
};

const createMockCheckoutSession = (request, quantity, unitAmount, expiresAt) => {
  const sessionId = `cs_test_${Math.random().toString(36).substring(2, 15)}${Math.random().toString(36).substring(2, 15)}`;
  return {
    id: sessionId,
    object: "checkout.session",
    url: `https://checkout.stripe.com/pay/${sessionId}?redirect_to=mock_payment`,
    expires_at: expiresAt,
    payment_status: "unpaid",
    status: "open",
    _isMock: true,
  };
};

const createTicketNumber = () => {
  const epoch = Date.now().toString().slice(-6);
  const nonce = Math.floor(1000 + Math.random() * 9000);
  return `TKT-${epoch}-${nonce}`;
};

const parseScannedQrToken = (scannedData) => {
  if (!scannedData || typeof scannedData !== "string") return null;
  const raw = scannedData.trim();
  if (!raw) return null;

  try {
    const parsed = JSON.parse(raw);
    if (parsed?.token && typeof parsed.token === "string") {
      return parsed.token.trim() || null;
    }
  } catch (_e) {
    // fall through for non-JSON payloads
  }

  return raw;
};

const issueTicketForRequest = async (request) => {
  if (request.ticket?.status === "issued" || request.ticket?.status === "boarded") {
    return request;
  }

  let ticketNumber = createTicketNumber();
  const duplicate = await PickupRequest.findOne({ "ticket.number": ticketNumber });
  if (duplicate) {
    ticketNumber = `${ticketNumber}-${Math.floor(10 + Math.random() * 90)}`;
  }

  const qrToken = randomUUID();
  const qrPayload = JSON.stringify({
    app: "SmartBus",
    type: "ticket",
    token: qrToken,
    requestId: String(request._id),
    ticketNumber,
    busId: request.busId,
  });

  const qrCodeDataUrl = await QRCode.toDataURL(qrPayload, {
    errorCorrectionLevel: "H",
    width: 320,
    margin: 2,
  });

  request.ticket = {
    ...request.ticket,
    status: "issued",
    number: ticketNumber,
    qrToken,
    qrCodeDataUrl,
    issuedAt: new Date(),
    validatedAt: null,
    validatedByDriverId: null,
  };

  return request;
};

const getPaymentIntentId = (session) =>
  typeof session?.payment_intent === "string" ? session.payment_intent : session?.payment_intent?.id || null;

const normalizeSessionId = (value) => {
  if (typeof value !== "string") return "";
  return value.trim();
};

const buildConfirmResponse = (result) => {
  if (result.ok) {
    return {
      statusCode: 200,
      body: {
        success: true,
        message: result.alreadyPaid
          ? "Payment already confirmed and e-ticket issued"
          : "Payment confirmed and e-ticket issued",
        request: toClientRequest(result.request),
      },
    };
  }

  return {
    statusCode: result.statusCode || 400,
    body: {
      success: false,
      message: result.message || "Payment could not be verified",
      ...(result.stripeStatus ? { stripeStatus: result.stripeStatus } : {}),
      ...(result.request ? { request: toClientRequest(result.request) } : {}),
    },
  };
};

const confirmPaymentBySessionId = async ({ sessionId, expectedPassengerId = null }) => {
  const normalizedSessionId = normalizeSessionId(sessionId);
  if (!normalizedSessionId) {
    return { ok: false, statusCode: 400, message: "sessionId is required" };
  }

  const request = await PickupRequest.findOne({ "payment.stripeCheckoutSessionId": normalizedSessionId });
  if (!request) {
    return { ok: false, statusCode: 404, message: "No request found for this checkout session" };
  }

  if (expectedPassengerId && String(request.passengerId) !== String(expectedPassengerId)) {
    return { ok: false, statusCode: 403, message: "You can only confirm your own payment" };
  }

  if (request.payment?.status === "paid") {
    await issueTicketForRequest(request);
    await request.save();
    return { ok: true, alreadyPaid: true, request };
  }

  let paymentDone = false;
  let session = null;

  if (IS_MOCK_MODE && normalizedSessionId.startsWith("cs_test_")) {
    paymentDone = true;
  } else if (!IS_MOCK_MODE && stripe) {
    session = await stripe.checkout.sessions.retrieve(normalizedSessionId);
    paymentDone = session?.payment_status === "paid";

    if (!paymentDone) {
      request.payment = {
        ...request.payment,
        status: session?.status === "expired" ? "failed" : "pending",
      };
      await request.save();
      return {
        ok: false,
        statusCode: 409,
        message: "Payment is not completed yet",
        stripeStatus: {
          status: session?.status || null,
          paymentStatus: session?.payment_status || null,
        },
        request,
      };
    }
  }

  if (!paymentDone) {
    return { ok: false, statusCode: 400, message: "Payment could not be verified" };
  }

  request.payment = {
    ...request.payment,
    status: "paid",
    stripePaymentIntentId: getPaymentIntentId(session),
    paidAt: new Date(),
  };

  await issueTicketForRequest(request);
  await request.save();

  return { ok: true, alreadyPaid: false, request };
};

// ──────────────────────────────────────────────────────────────────────────────
// PUBLIC ROUTES (no JWT auth required — Stripe browser redirects land here)
// ──────────────────────────────────────────────────────────────────────────────

// GET /api/pickup/payment-success?session_id=... - Stripe success redirect
router.get("/payment-success", (req, res) => {
  const sessionId = req.query.session_id || "";
  res.setHeader("Content-Type", "text/html");
  res.send(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8"/>
  <meta name="viewport" content="width=device-width,initial-scale=1"/>
  <title>Payment Successful – Smart Bus</title>
  <style>
    *{margin:0;padding:0;box-sizing:border-box}
    body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;
         background:linear-gradient(135deg,#0072ff,#00c6a2);
         min-height:100vh;display:flex;align-items:center;justify-content:center;padding:20px}
    .card{background:#fff;border-radius:20px;padding:40px 32px;max-width:420px;width:100%;
          text-align:center;box-shadow:0 20px 60px rgba(0,0,0,.15)}
    .icon{font-size:64px;margin-bottom:16px}
    h1{color:#065f46;font-size:24px;margin-bottom:8px}
    p{color:#6b7280;font-size:15px;line-height:1.6;margin-bottom:16px}
    .badge{background:#d1fae5;color:#065f46;border-radius:8px;padding:10px 16px;
           font-size:12px;word-break:break-all;margin-bottom:16px}
    .hint{color:#9ca3af;font-size:13px}
  </style>
</head>
<body>
  <div class="card">
    <div class="icon">✅</div>
    <h1>Payment Successful!</h1>
    <p id="statusText">Finalizing your ticket. This usually takes a few seconds.</p>
    ${sessionId ? `<div class="badge">Session: ${sessionId}</div>` : ""}
    <p class="hint" id="statusHint">Do not close this page yet. We are confirming payment with Smart Bus server.</p>
  </div>
  <script>
    (function () {
      var sessionId = ${JSON.stringify(String(sessionId || ""))};
      var statusText = document.getElementById("statusText");
      var statusHint = document.getElementById("statusHint");

      if (!sessionId) {
        statusText.textContent = "Payment completed, but session id is missing.";
        statusHint.textContent = "Open Smart Bus app Tickets screen and refresh.";
        return;
      }

      fetch("/api/pickup/payment/confirm-public", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId: sessionId }),
      })
        .then(function (response) { return response.json().catch(function () { return {}; }); })
        .then(function (data) {
          if (data && data.success) {
            statusText.textContent = "Payment confirmed and ticket issued.";
            statusHint.textContent = "You can close this page and return to Smart Bus app.";
            return;
          }
          statusText.textContent = "Payment received. Ticket confirmation is still processing.";
          statusHint.textContent = "Open Smart Bus app Tickets screen and refresh in a few seconds.";
        })
        .catch(function () {
          statusText.textContent = "Payment received. Could not reach confirmation service right now.";
          statusHint.textContent = "Open Smart Bus app Tickets screen and refresh in a few seconds.";
        });
    })();
  </script>
</body>
</html>`);
});

// GET /api/pickup/payment-cancelled - Stripe cancel redirect
router.get("/payment-cancelled", (req, res) => {
  res.setHeader("Content-Type", "text/html");
  res.send(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8"/>
  <meta name="viewport" content="width=device-width,initial-scale=1"/>
  <title>Payment Cancelled – Smart Bus</title>
  <style>
    *{margin:0;padding:0;box-sizing:border-box}
    body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;
         background:linear-gradient(135deg,#ef4444,#f97316);
         min-height:100vh;display:flex;align-items:center;justify-content:center;padding:20px}
    .card{background:#fff;border-radius:20px;padding:40px 32px;max-width:420px;width:100%;
          text-align:center;box-shadow:0 20px 60px rgba(0,0,0,.15)}
    .icon{font-size:64px;margin-bottom:16px}
    h1{color:#991b1b;font-size:24px;margin-bottom:8px}
    p{color:#6b7280;font-size:15px;line-height:1.6}
  </style>
</head>
<body>
  <div class="card">
    <div class="icon">❌</div>
    <h1>Payment Cancelled</h1>
    <p>Your payment was not completed. Close this window and try again from the Smart Bus app.</p>
  </div>
</body>
</html>`);
});

// ──────────────────────────────────────────────────────────────────────────────
// AUTHENTICATED ROUTES (JWT required)
// ──────────────────────────────────────────────────────────────────────────────

// POST /api/pickup/payment/confirm-public - confirm by session id without JWT (Stripe redirect fallback)
router.post("/payment/confirm-public", async (req, res) => {
  try {
    if (!ensureStripeReady(res)) return;
    const result = await confirmPaymentBySessionId({ sessionId: req?.body?.sessionId });
    const response = buildConfirmResponse(result);
    res.status(response.statusCode).json(response.body);
  } catch (error) {
    res.status(500).json({ success: false, message: error.message || "Failed to confirm payment" });
  }
});

// POST /api/pickup/payment/webhook - Stripe event endpoint for automatic ticket finalization
router.post("/payment/webhook", async (req, res) => {
  try {
    if (IS_MOCK_MODE || !stripe) {
      return res.status(200).json({ received: true, skipped: true });
    }

    const incoming = req.body && typeof req.body === "object" ? req.body : null;
    if (!incoming?.id || typeof incoming.id !== "string") {
      return res.status(400).json({ received: false, message: "Invalid Stripe event payload" });
    }

    const verifiedEvent = await stripe.events.retrieve(incoming.id);
    const eventType = verifiedEvent?.type || "";

    if (eventType === "checkout.session.completed" || eventType === "checkout.session.async_payment_succeeded") {
      const sessionId = normalizeSessionId(verifiedEvent?.data?.object?.id);
      if (sessionId) {
        await confirmPaymentBySessionId({ sessionId });
      }
    }

    if (eventType === "checkout.session.expired") {
      const sessionId = normalizeSessionId(verifiedEvent?.data?.object?.id);
      if (sessionId) {
        await PickupRequest.updateOne(
          { "payment.stripeCheckoutSessionId": sessionId, "payment.status": { $ne: "paid" } },
          { $set: { "payment.status": "failed" } }
        );
      }
    }

    return res.status(200).json({ received: true });
  } catch (error) {
    if (STRIPE_WEBHOOK_SECRET) {
      console.warn(
        "Stripe webhook secret is configured, but this endpoint verifies by event retrieval. Signature validation is not enabled in current middleware setup."
      );
    }
    console.error("Stripe webhook processing failed:", error.message);
    return res.status(500).json({ received: false, message: "Webhook processing failed" });
  }
});

// POST /api/pickup/fare/estimate - estimate distance based fare and allowed range
router.post("/fare/estimate", async (req, res) => {
  try {
    const passengerId = req?.user?.id;
    if (!passengerId || !mongoose.Types.ObjectId.isValid(passengerId)) {
      return res.status(401).json({ success: false, message: "Invalid passenger session" });
    }
    
    // Try token-based role check first (faster), then DB lookup if not available
    const isPassenger = isRoleFromToken(req.user, "passenger") || (await isPassengerUser(passengerId));
    if (!isPassenger) {
      const userRole = String(req?.user?.userType || "").trim();
      console.error(`Passenger role check failed for user ${passengerId}. Token role: ${userRole}`);
      return res.status(403).json({ success: false, message: "Only passengers can request fare estimate" });
    }

    const {
      driverId,
      pickupLat,
      pickupLng,
      destinationLat,
      destinationLng,
      destinationLabel,
      seatsRequested,
      passengerOfferAmount,
    } = req.body || {};

    if (!driverId || !mongoose.Types.ObjectId.isValid(driverId)) {
      return res.status(400).json({ success: false, message: "Valid driverId is required" });
    }

    const lat = toNumber(pickupLat);
    const lng = toNumber(pickupLng);
    if (!isValidLatLng(lat, lng)) {
      return res.status(400).json({ success: false, message: "Valid pickupLat and pickupLng are required" });
    }

    const seats = toNumber(seatsRequested);
    if (!seats || seats < 1 || seats > 20) {
      return res.status(400).json({ success: false, message: "seatsRequested must be between 1 and 20" });
    }

    const driver = await Driver.findById(driverId);
    if (!driver) {
      return res.status(404).json({ success: false, message: "Driver not found" });
    }

    const destination = resolveDestinationLocation(
      { lat: destinationLat, lng: destinationLng, label: destinationLabel },
      driver
    );
    if (!destination) {
      return res.status(400).json({ success: false, message: "Valid destination is required" });
    }

    const distanceKm = calculateDistanceKm({ lat, lng }, destination);
    const parsedPassengerOffer = toMinorAmount(passengerOfferAmount);
    const fareQuote = buildFareQuote({
      distanceKm,
      seatsRequested: seats,
      passengerOfferAmount: parsedPassengerOffer,
    });

    return res.json({
      success: true,
      fare: {
        currency: STRIPE_CURRENCY,
        ...fareQuote,
      },
      pickupLocation: { lat, lng },
      destinationLocation: destination,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message || "Failed to estimate fare" });
  }
});

// PATCH /api/pickup/:requestId/fare/passenger-offer - passenger updates their offer within limit
router.patch("/:requestId/fare/passenger-offer", async (req, res) => {
  try {
    const passengerId = req?.user?.id;
    const { requestId } = req.params;
    if (!passengerId || !mongoose.Types.ObjectId.isValid(passengerId)) {
      return res.status(401).json({ success: false, message: "Invalid passenger session" });
    }
    if (!requestId || !mongoose.Types.ObjectId.isValid(requestId)) {
      return res.status(400).json({ success: false, message: "Invalid requestId" });
    }

    // Try token-based role check first (faster), then DB lookup if not available
    const isPassenger = isRoleFromToken(req.user, "passenger") || (await isPassengerUser(passengerId));
    if (!isPassenger) {
      const userRole = String(req?.user?.userType || "").trim();
      console.error(`Passenger role check failed for user ${passengerId}. Token role: ${userRole}`);
      return res.status(403).json({ success: false, message: "Only passengers can update passenger offer" });
    }

    const request = await PickupRequest.findById(requestId);
    if (String(request?.passengerId) !== String(passengerId)) {
      return res.status(403).json({ success: false, message: "You can only update your own request" });
    }
    hydrateRequestFareBounds(request);

    const state = ensureNegotiationOpen(request);
    if (!state.ok) return res.status(state.statusCode).json({ success: false, message: state.message });
    if (isFareLocked(request.fare)) {
      return res.status(409).json({ success: false, message: "Fare is already locked" });
    }

    const offer = toMinorAmount(req?.body?.offerAmountTotal);
    if (!offer) {
      return res.status(400).json({ success: false, message: "Valid offerAmountTotal is required" });
    }

    const minOffer = Number(request?.fare?.minPassengerOffer) || 0;
    const maxOffer = Number(request?.fare?.maxPassengerOffer) || 0;
    if (offer < minOffer || offer > maxOffer) {
      return res.status(400).json({
        success: false,
        message: "Offer is outside passenger adjustment range",
        range: { minOffer, maxOffer },
      });
    }

    request.fare = {
      ...request.fare,
      passengerOffer: offer,
      status: "pending_driver",
      lastOfferedAt: new Date(),
    };

    if (Number(request?.fare?.driverOffer) > 0 && Number(request.fare.driverOffer) === offer) {
      lockFareOnRequest(request, offer, "passenger");
    }

    await request.save();
    return res.json({ success: true, request: toClientRequest(request) });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message || "Failed to update passenger offer" });
  }
});

// PATCH /api/pickup/:requestId/fare/driver-offer - driver sends counter offer within limit
router.patch("/:requestId/fare/driver-offer", async (req, res) => {
  try {
    const actorId = req?.user?.id;
    const { requestId } = req.params;
    const providedDriverIdRaw = normalizeObjectIdString(req?.body?.driverId);

    if (!actorId || !mongoose.Types.ObjectId.isValid(actorId)) {
      return res.status(401).json({ success: false, message: "Invalid user session" });
    }
    if (!requestId || !mongoose.Types.ObjectId.isValid(requestId)) {
      return res.status(400).json({ success: false, message: "Invalid requestId" });
    }

    // Try token-based role check first (faster), then DB lookup if not available
    const isDriver = isRoleFromToken(req.user, "driver") || (await isDriverUser(actorId));
    if (!isDriver) {
      const userRole = String(req?.user?.userType || "").trim();
      console.error(`Driver role check failed for user ${actorId}. Token role: ${userRole}`);
      return res.status(403).json({ success: false, message: "Only drivers can update driver offer" });
    }

    const request = await PickupRequest.findById(requestId);
    if (!request) {
      return res.status(404).json({ success: false, message: "Request not found" });
    }
    hydrateRequestFareBounds(request);

    const requestDriverId = String(request.driverId);
    const providedDriverId =
      providedDriverIdRaw && mongoose.Types.ObjectId.isValid(providedDriverIdRaw) ? providedDriverIdRaw : "";
    
    // If driver ID was provided, verify it matches the request's driver
    if (providedDriverId && requestDriverId !== String(providedDriverId)) {
      return res.status(403).json({ success: false, message: "This request belongs to another driver" });
    }

    const state = ensureNegotiationOpen(request);
    if (!state.ok) return res.status(state.statusCode).json({ success: false, message: state.message });
    if (isFareLocked(request.fare)) {
      return res.status(409).json({ success: false, message: "Fare is already locked" });
    }

    const offer = toMinorAmount(req?.body?.offerAmountTotal);
    if (!offer) {
      return res.status(400).json({ success: false, message: "Valid offerAmountTotal is required" });
    }

    const minOffer = Number(request?.fare?.minDriverOffer) || 0;
    const maxOffer = Number(request?.fare?.maxDriverOffer) || 0;
    if (offer < minOffer || offer > maxOffer) {
      return res.status(400).json({
        success: false,
        message: "Offer is outside driver adjustment range",
        range: { minOffer, maxOffer },
      });
    }

    request.fare = {
      ...request.fare,
      driverOffer: offer,
      status: "pending_passenger",
      lastOfferedAt: new Date(),
    };

    if (Number(request?.fare?.passengerOffer) > 0 && Number(request.fare.passengerOffer) === offer) {
      lockFareOnRequest(request, offer, "driver");
    }

    await request.save();
    return res.json({ success: true, request: toClientRequest(request) });
  } catch (error) {
    console.error("Driver offer update error:", error);
    return res.status(500).json({ success: false, message: error.message || "Failed to update driver offer" });
  }
});

// PATCH /api/pickup/:requestId/fare/accept - lock fare on other side's latest offer
router.patch("/:requestId/fare/accept", async (req, res) => {
  try {
    const actorId = req?.user?.id;
    const { requestId } = req.params;
    const actor = String(req?.body?.actor || "").toLowerCase();
    const providedDriverIdRaw = normalizeObjectIdString(req?.body?.driverId);

    if (!actorId || !mongoose.Types.ObjectId.isValid(actorId)) {
      return res.status(401).json({ success: false, message: "Invalid user session" });
    }
    if (!requestId || !mongoose.Types.ObjectId.isValid(requestId)) {
      return res.status(400).json({ success: false, message: "Invalid requestId" });
    }
    if (!["passenger", "driver"].includes(actor)) {
      return res.status(400).json({ success: false, message: "actor must be passenger or driver" });
    }

    const request = await PickupRequest.findById(requestId);
    if (!request) {
      return res.status(404).json({ success: false, message: "Request not found" });
    }
    hydrateRequestFareBounds(request);

    const state = ensureNegotiationOpen(request);
    if (!state.ok) return res.status(state.statusCode).json({ success: false, message: state.message });
    if (isFareLocked(request.fare)) {
      return res.status(409).json({ success: false, message: "Fare is already locked" });
    }

    if (actor === "passenger") {
      const isPassenger = await isPassengerUser(actorId);
      if (!isPassenger || String(request.passengerId) !== String(actorId)) {
        return res.status(403).json({ success: false, message: "Only request passenger can accept this offer" });
      }
      const driverOffer = toMinorAmount(request?.fare?.driverOffer);
      if (!driverOffer) {
        return res.status(409).json({ success: false, message: "Driver has not offered fare yet" });
      }
      lockFareOnRequest(request, driverOffer, "passenger");
    } else {
      const isDriver = await isDriverUser(actorId);
      const requestDriverId = String(request.driverId);
      const providedDriverId =
        providedDriverIdRaw && mongoose.Types.ObjectId.isValid(providedDriverIdRaw) ? providedDriverIdRaw : "";
      const driverMismatch = providedDriverId && requestDriverId !== String(providedDriverId);
      if (!isDriver || driverMismatch) {
        return res.status(403).json({ success: false, message: "Only assigned driver can accept this offer" });
      }
      const passengerOffer = toMinorAmount(request?.fare?.passengerOffer);
      if (!passengerOffer) {
        return res.status(409).json({ success: false, message: "Passenger has not offered fare yet" });
      }
      lockFareOnRequest(request, passengerOffer, "driver");
    }

    await request.save();
    return res.json({ success: true, request: toClientRequest(request) });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message || "Failed to accept fare" });
  }
});

// POST /api/pickup/request - passenger creates pickup request for a bus
router.post("/request", async (req, res) => {
  try {
    const passengerId = req?.user?.id;
    if (!passengerId || !mongoose.Types.ObjectId.isValid(passengerId)) {
      return res.status(401).json({ success: false, message: "Invalid passenger session" });
    }

    const isPassenger = await isPassengerUser(passengerId);
    if (!isPassenger) {
      return res.status(403).json({ success: false, message: "Only passengers can create pickup requests" });
    }

    const {
      driverId,
      busId,
      passengerName,
      pickupLabel,
      pickupLat,
      pickupLng,
      destinationLabel,
      destinationLat,
      destinationLng,
      seatsRequested,
      passengerOfferAmount,
    } = req.body || {};

    if (!driverId || !mongoose.Types.ObjectId.isValid(driverId)) {
      return res.status(400).json({ success: false, message: "Valid driverId is required" });
    }
    if (!busId || String(busId).trim() === "") {
      return res.status(400).json({ success: false, message: "busId is required" });
    }
    if (!passengerName || String(passengerName).trim() === "") {
      return res.status(400).json({ success: false, message: "passengerName is required" });
    }

    const lat = toNumber(pickupLat);
    const lng = toNumber(pickupLng);
    if (!isValidLatLng(lat, lng)) {
      return res.status(400).json({ success: false, message: "Valid pickupLat and pickupLng are required" });
    }

    const seats = toNumber(seatsRequested);
    if (!seats || seats < 1 || seats > 20) {
      return res.status(400).json({ success: false, message: "seatsRequested must be between 1 and 20" });
    }

    const driver = await Driver.findById(driverId);
    if (!driver) {
      return res.status(404).json({ success: false, message: "Driver not found" });
    }

    const destination = resolveDestinationLocation(
      { lat: destinationLat, lng: destinationLng, label: destinationLabel },
      driver
    );
    if (!destination) {
      return res.status(400).json({ success: false, message: "Valid destination is required" });
    }

    const activeRequest = await PickupRequest.findOne({
      passengerId,
      driverId,
      status: { $in: ["pending", "accepted"] },
      "payment.status": { $in: ["unpaid", "pending"] },
    });
    if (activeRequest) {
      return res.status(409).json({
        success: false,
        message: "You already have an active request for this bus. Complete or cancel it first.",
        request: toClientRequest(activeRequest),
      });
    }

    const distanceKm = calculateDistanceKm({ lat, lng }, destination);
    const fareQuote = buildFareQuote({
      distanceKm,
      seatsRequested: seats,
      passengerOfferAmount: toMinorAmount(passengerOfferAmount),
    });

    const request = new PickupRequest({
      passengerId,
      passengerName: String(passengerName).trim(),
      driverId,
      busId: String(busId).trim(),
      pickupLocation: {
        label: pickupLabel ? String(pickupLabel).trim() : "",
        lat,
        lng,
      },
      destinationLocation: {
        label: destination.label || "",
        lat: destination.lat,
        lng: destination.lng,
      },
      seatsRequested: seats,
      status: "pending",
      fare: {
        status: "pending_driver",
        currency: STRIPE_CURRENCY,
        distanceKm: fareQuote.distanceKm,
        estimatedAmount: fareQuote.estimatedAmount,
        stepAmount: fareQuote.stepAmount,
        minPassengerOffer: fareQuote.minPassengerOffer,
        maxPassengerOffer: fareQuote.maxPassengerOffer,
        minDriverOffer: fareQuote.minDriverOffer,
        maxDriverOffer: fareQuote.maxDriverOffer,
        passengerOffer: fareQuote.passengerOffer,
        driverOffer: 0,
        finalAmount: 0,
        lockedBy: null,
        lockedAt: null,
        lastOfferedAt: new Date(),
      },
      payment: {
        status: "unpaid",
        currency: STRIPE_CURRENCY,
        amountPerSeat: 0,
        amountTotal: 0,
      },
      ticket: {
        status: "not_issued",
      },
    });

    await request.save();
    return res.json({ success: true, request: toClientRequest(request) });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message || "Failed to create pickup request" });
  }
});

// POST /api/pickup/:requestId/payment/checkout-session - create Stripe hosted checkout
router.post("/:requestId/payment/checkout-session", async (req, res) => {
  try {
    if (!ensureStripeReady(res)) return;

    const passengerId = req?.user?.id;
    const { requestId } = req.params;
    if (!passengerId || !mongoose.Types.ObjectId.isValid(passengerId)) {
      return res.status(401).json({ success: false, message: "Invalid passenger session" });
    }
    if (!requestId || !mongoose.Types.ObjectId.isValid(requestId)) {
      return res.status(400).json({ success: false, message: "Invalid requestId" });
    }

    const request = await PickupRequest.findById(requestId);
    if (!request) {
      return res.status(404).json({ success: false, message: "Pickup request not found" });
    }
    hydrateRequestFareBounds(request);

    if (String(request.passengerId) !== String(passengerId)) {
      return res.status(403).json({ success: false, message: "You can only pay your own request" });
    }

    if (isTerminalStatus(request.status)) {
      return res.status(400).json({ success: false, message: "This request is already closed" });
    }

    if (request.payment?.status === "paid") {
      return res.status(409).json({
        success: false,
        message: "Payment already completed for this request",
        request: toClientRequest(request),
      });
    }

    if (!isFareLocked(request.fare)) {
      return res.status(409).json({
        success: false,
        message: "Fare is not locked yet. Complete passenger-driver fare agreement first.",
        request: toClientRequest(request),
      });
    }

    const quantity = Number(request.seatsRequested);
    const agreedTotal = toMinorAmount(request?.fare?.finalAmount);
    if (!agreedTotal) {
      return res.status(409).json({
        success: false,
        message: "Locked fare amount is invalid. Please re-negotiate.",
      });
    }

    let amountTotal = agreedTotal;
    let finalUnitAmount = Math.max(1, Math.round(amountTotal / Math.max(1, quantity)));
    amountTotal = finalUnitAmount * quantity;
    const minAmount = CURRENCY_MIN_AMOUNT[STRIPE_CURRENCY];
    if (!IS_MOCK_MODE && minAmount && amountTotal < minAmount) {
      finalUnitAmount = Math.ceil(minAmount / quantity);
      amountTotal = finalUnitAmount * quantity;
    }

    const expiresAt = Math.floor(Date.now() / 1000) + MAX_CHECKOUT_EXP_MINUTES * 60;

    try {
      let session;

      if (IS_MOCK_MODE) {
        console.log("📋 Creating MOCK Stripe checkout session (no real charge)");
        session = createMockCheckoutSession(request, quantity, finalUnitAmount, expiresAt);
      } else {
        session = await stripe.checkout.sessions.create({
          mode: "payment",
          success_url: `${STRIPE_SUCCESS_URL}?session_id={CHECKOUT_SESSION_ID}`,
          cancel_url: STRIPE_CANCEL_URL,
          line_items: [
            {
              quantity,
              price_data: {
                currency: STRIPE_CURRENCY,
                unit_amount: finalUnitAmount,
                product_data: {
                  name: `Smart Bus Ticket (${request.busId})`,
                  description: `${request.seatsRequested} seat(s) for ${request.passengerName}`,
                },
              },
            },
          ],
          client_reference_id: String(request._id),
          metadata: {
            pickupRequestId: String(request._id),
            passengerId: String(request.passengerId),
            driverId: String(request.driverId),
            busId: String(request.busId),
          },
          expires_at: expiresAt,
        });
      }

      request.payment = {
        ...request.payment,
        status: "pending",
        currency: STRIPE_CURRENCY,
        amountPerSeat: finalUnitAmount,
        amountTotal,
        stripeCheckoutSessionId: session.id,
      };
      await request.save();

      res.json({
        success: true,
        checkout: {
          sessionId: session.id,
          url: session.url,
          expiresAt: session.expires_at,
          isMock: !!session._isMock,
        },
        request: toClientRequest(request),
      });
    } catch (stripeError) {
      console.error("Stripe Checkout Session Error:", {
        message: stripeError.message,
        code: stripeError.code,
        type: stripeError.type,
        statusCode: stripeError.statusCode,
      });

      const errorMessage = stripeError.message || "Failed to create checkout session";
      const statusCode = stripeError.statusCode === 401 ? 401 : 500;

      res.status(statusCode).json({
        success: false,
        message: errorMessage,
        error: {
          code: stripeError.code,
          type: stripeError.type,
        },
      });
    }
  } catch (error) {
    console.error("Checkout Session Endpoint Error:", error.message);
    res.status(500).json({ success: false, message: error.message || "Failed to create checkout session" });
  }
});

// POST /api/pickup/payment/confirm - verify checkout session and issue ticket
router.post("/payment/confirm", async (req, res) => {
  try {
    if (!ensureStripeReady(res)) return;

    const passengerId = req?.user?.id;
    if (!passengerId || !mongoose.Types.ObjectId.isValid(passengerId)) {
      return res.status(401).json({ success: false, message: "Invalid passenger session" });
    }

    const result = await confirmPaymentBySessionId({
      sessionId: req?.body?.sessionId,
      expectedPassengerId: passengerId,
    });
    const response = buildConfirmResponse(result);
    res.status(response.statusCode).json(response.body);
  } catch (error) {
    res.status(500).json({ success: false, message: error.message || "Failed to confirm payment" });
  }
});

// GET /api/pickup/passenger/tickets - current passenger e-tickets
router.get("/passenger/tickets", async (req, res) => {
  try {
    const passengerId = req?.user?.id;
    const tab = String(req.query.tab || "all").toLowerCase();
    if (!passengerId || !mongoose.Types.ObjectId.isValid(passengerId)) {
      return res.status(401).json({ success: false, message: "Invalid passenger session" });
    }

    const requests = await PickupRequest.find({
      passengerId,
      "payment.status": "paid",
      "ticket.status": { $in: ["issued", "boarded"] },
    }).sort({ updatedAt: -1 });

    let filtered = requests;
    if (tab === "active") {
      filtered = requests.filter((item) => item.ticket?.status === "issued");
    } else if (tab === "past") {
      filtered = requests.filter((item) => item.ticket?.status === "boarded" || item.status === "picked");
    }

    res.json({
      success: true,
      count: filtered.length,
      data: filtered.map(toClientRequest),
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message || "Failed to fetch tickets" });
  }
});

// POST /api/pickup/ticket/validate - driver validates QR to confirm boarding
router.post("/ticket/validate", async (req, res) => {
  try {
    const { scannedData, driverId, busId } = req.body;
    const qrToken = parseScannedQrToken(scannedData);

    if (!qrToken) {
      return res.status(400).json({ success: false, message: "Valid scannedData is required" });
    }

    const request = await PickupRequest.findOne({ "ticket.qrToken": qrToken });
    if (!request) {
      return res.status(404).json({ success: false, message: "Ticket not found" });
    }

    if (request.payment?.status !== "paid") {
      return res.status(409).json({ success: false, message: "Ticket payment is not completed" });
    }

    if (request.ticket?.status === "boarded") {
      return res.status(409).json({
        success: false,
        message: "Ticket already used",
        request: toClientRequest(request),
      });
    }

    if (driverId && String(driverId) !== String(request.driverId)) {
      return res.status(403).json({ success: false, message: "This ticket belongs to another driver route" });
    }

    if (busId && String(busId).trim() !== String(request.busId)) {
      return res.status(403).json({ success: false, message: "This ticket is not valid for this bus" });
    }

    request.ticket = {
      ...request.ticket,
      status: "boarded",
      validatedAt: new Date(),
      validatedByDriverId:
        driverId && mongoose.Types.ObjectId.isValid(driverId) ? new mongoose.Types.ObjectId(driverId) : null,
    };
    request.status = "picked";
    request.pickedAt = new Date();

    await request.save();

    res.json({
      success: true,
      message: "Ticket validated. Passenger boarding confirmed.",
      request: toClientRequest(request),
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message || "Failed to validate ticket" });
  }
});

// GET /api/pickup/driver/:driverId/active - driver's active requests including fare negotiation
router.get("/driver/:driverId/active", async (req, res) => {
  try {
    const { driverId } = req.params;
    if (!driverId || !mongoose.Types.ObjectId.isValid(driverId)) {
      return res.status(400).json({ success: false, message: "Invalid driverId" });
    }

    const requests = await PickupRequest.find({
      driverId,
      status: { $in: ["pending", "accepted"] },
      "payment.status": { $in: ["unpaid", "pending", "paid"] },
    }).sort({ createdAt: -1 });

    res.json({
      success: true,
      count: requests.length,
      data: requests.map(toClientRequest),
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message || "Failed to fetch requests" });
  }
});

// PATCH /api/pickup/:requestId/seats-added - driver marks seats added
router.patch("/:requestId/seats-added", async (req, res) => {
  try {
    const { requestId } = req.params;
    if (!requestId || !mongoose.Types.ObjectId.isValid(requestId)) {
      return res.status(400).json({ success: false, message: "Invalid requestId" });
    }

    const request = await PickupRequest.findById(requestId);
    if (!request) {
      return res.status(404).json({ success: false, message: "Request not found" });
    }
    if (isTerminalStatus(request.status)) {
      return res.status(400).json({ success: false, message: "Request already completed" });
    }
    if (request.payment?.status !== "paid") {
      return res.status(409).json({ success: false, message: "Passenger payment is pending" });
    }

    request.seatsAddedByDriver = true;
    request.status = "accepted";
    await request.save();

    res.json({ success: true, request: toClientRequest(request) });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message || "Failed to update request" });
  }
});

// PATCH /api/pickup/:requestId/picked - driver confirms pickup done
router.patch("/:requestId/picked", async (req, res) => {
  try {
    const { requestId } = req.params;
    if (!requestId || !mongoose.Types.ObjectId.isValid(requestId)) {
      return res.status(400).json({ success: false, message: "Invalid requestId" });
    }

    const request = await PickupRequest.findById(requestId);
    if (!request) {
      return res.status(404).json({ success: false, message: "Request not found" });
    }

    request.status = "picked";
    request.pickedAt = new Date();
    if (request.ticket?.status === "issued") {
      request.ticket.status = "boarded";
      request.ticket.validatedAt = request.ticket.validatedAt || new Date();
    }
    await request.save();

    res.json({ success: true, request: toClientRequest(request) });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message || "Failed to complete request" });
  }
});

// GET /api/pickup/passenger/alerts - active alerts + history for current passenger
router.get("/passenger/alerts", async (req, res) => {
  try {
    const passengerId = req?.user?.id;
    if (!passengerId || !mongoose.Types.ObjectId.isValid(passengerId)) {
      return res.status(401).json({ success: false, message: "Invalid passenger session" });
    }

    const requests = await PickupRequest.find({ passengerId }).sort({ updatedAt: -1 });
    const active = requests.filter(
      (item) =>
        isActiveRequestStatus(item.status) &&
        ["unpaid", "pending", "paid"].includes(String(item?.payment?.status || ""))
    );
    const history = requests.filter((item) => item.status === "picked" || item.status === "cancelled");

    const notifications = await Notification.find({ recipientId: passengerId }).sort({ createdAt: -1 }).limit(200);

    res.json({
      success: true,
      activeCount: active.length,
      historyCount: history.length,
      active: active.map(toClientRequest),
      history: history.map(toClientRequest),
      notifications: notifications.map((n) => ({
        id: n._id,
        type: n.type,
        title: n.title,
        message: n.message,
        pickupRequestId: n.pickupRequestId,
        driverId: n.driverId,
        isRead: n.isRead,
        createdAt: n.createdAt,
      })),
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message || "Failed to fetch passenger alerts" });
  }
});

// DELETE /api/pickup/:requestId/cancel - passenger cancels a stuck/pending request
router.delete("/:requestId/cancel", async (req, res) => {
  try {
    const passengerId = req?.user?.id;
    const { requestId } = req.params;

    if (!passengerId || !mongoose.Types.ObjectId.isValid(passengerId)) {
      return res.status(401).json({ success: false, message: "Invalid passenger session" });
    }
    if (!requestId || !mongoose.Types.ObjectId.isValid(requestId)) {
      return res.status(400).json({ success: false, message: "Invalid requestId" });
    }

    const request = await PickupRequest.findById(requestId);
    if (!request) {
      return res.status(404).json({ success: false, message: "Request not found" });
    }

    if (String(request.passengerId) !== String(passengerId)) {
      return res.status(403).json({ success: false, message: "You can only cancel your own request" });
    }

    if (request.payment?.status === "paid") {
      return res.status(409).json({
        success: false,
        message: "Cannot cancel a request that has already been paid. Please contact support.",
      });
    }

    if (isTerminalStatus(request.status)) {
      return res.status(400).json({
        success: false,
        message: "This request is already closed and cannot be cancelled.",
      });
    }

    request.status = "cancelled";
    request.payment = {
      ...request.payment,
      status: "failed",
    };
    await request.save();

    res.json({ success: true, message: "Request cancelled successfully.", request: toClientRequest(request) });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message || "Failed to cancel request" });
  }
});

module.exports = router;
