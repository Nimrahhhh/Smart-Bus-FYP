const mongoose = require("mongoose");

const PickupRequestSchema = new mongoose.Schema(
  {
    passengerId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    passengerName: { type: String, required: true, trim: true },
    driverId: { type: mongoose.Schema.Types.ObjectId, ref: "Driver", required: true },
    busId: { type: String, required: true, trim: true },
    pickupLocation: {
      label: { type: String, default: "" },
      lat: { type: Number, required: true },
      lng: { type: Number, required: true },
    },
    destinationLocation: {
      label: { type: String, default: "" },
      lat: { type: Number, default: null },
      lng: { type: Number, default: null },
    },
    seatsRequested: { type: Number, required: true, min: 1, max: 20 },
    seatsAddedByDriver: { type: Boolean, default: false },
    status: {
      type: String,
      enum: ["pending", "accepted", "picked", "cancelled"],
      default: "pending",
    },
    fare: {
      status: {
        type: String,
        enum: ["pending_driver", "pending_passenger", "locked"],
        default: "pending_driver",
      },
      currency: { type: String, default: "pkr" },
      distanceKm: { type: Number, default: 0 },
      estimatedAmount: { type: Number, default: 0 },
      stepAmount: { type: Number, default: 0 },
      minPassengerOffer: { type: Number, default: 0 },
      maxPassengerOffer: { type: Number, default: 0 },
      minDriverOffer: { type: Number, default: 0 },
      maxDriverOffer: { type: Number, default: 0 },
      passengerOffer: { type: Number, default: 0 },
      driverOffer: { type: Number, default: 0 },
      finalAmount: { type: Number, default: 0 },
      lockedBy: {
        type: String,
        enum: ["passenger", "driver", "system", null],
        default: null,
      },
      lockedAt: { type: Date, default: null },
      lastOfferedAt: { type: Date, default: null },
    },
    payment: {
      status: {
        type: String,
        enum: ["unpaid", "pending", "paid", "failed"],
        default: "unpaid",
      },
      currency: { type: String, default: "pkr" },
      amountPerSeat: { type: Number, default: 0 },
      amountTotal: { type: Number, default: 0 },
      stripeCheckoutSessionId: { type: String, default: null },
      stripePaymentIntentId: { type: String, default: null },
      paidAt: { type: Date, default: null },
    },
    ticket: {
      status: {
        type: String,
        enum: ["not_issued", "issued", "boarded"],
        default: "not_issued",
      },
      number: { type: String, default: null },
      qrToken: { type: String, default: null },
      qrCodeDataUrl: { type: String, default: null },
      issuedAt: { type: Date, default: null },
      validatedAt: { type: Date, default: null },
      validatedByDriverId: { type: mongoose.Schema.Types.ObjectId, ref: "Driver", default: null },
    },
    pickedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

module.exports = mongoose.model("PickupRequest", PickupRequestSchema);
