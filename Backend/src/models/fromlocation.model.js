const mongoose = require("mongoose");
const { v4: uuidv4 } = require("uuid");

const FromLocationSchema = new mongoose.Schema({
  id: { type: String, unique: true, default: uuidv4 },
  name: { type: String, required: true },
  lat: { type: Number, required: true },
  lng: { type: Number, required: true },
  createdAt: { type: Date, default: Date.now }
});

module.exports = mongoose.model("FromLocation", FromLocationSchema);
