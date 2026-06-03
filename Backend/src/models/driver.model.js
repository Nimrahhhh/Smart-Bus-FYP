const mongoose = require("mongoose");

const RouteEndpointSchema = new mongoose.Schema(
  {
    id: { type: String, default: null },
    name: { type: String, required: true },
    lat: { type: Number, required: true },
    lng: { type: Number, required: true },
  },
  { _id: false }
);

const LiveLocationSchema = new mongoose.Schema(
  {
    lat: { type: Number, default: null },
    lng: { type: Number, default: null },
    accuracy: { type: Number, default: null },
    speedKmh: { type: Number, default: null },
    heading: { type: Number, default: null },
    updatedAt: { type: Date, default: null },
  },
  { _id: false }
);

const DriverSchema = new mongoose.Schema({
  busId: { type: String, required: true, unique: true },
  busCapacity: { type: Number, required: true },
  passengerCount: { type: Number, default: 0, min: 0 },
  status: { type: String, enum: ['Empty','Half','Full'], default: 'Empty' },
  isOnline: { type: Boolean, default: false },
  route: {
    from: RouteEndpointSchema,
    to: RouteEndpointSchema,
  },
  liveLocation: LiveLocationSchema,
  routeDistanceKm: { type: Number, default: null },
  createdAt: {
    type: Date,
    default: Date.now
  }
});

module.exports = mongoose.model("Driver", DriverSchema);
