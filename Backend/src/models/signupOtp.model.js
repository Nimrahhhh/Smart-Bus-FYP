const mongoose = require("mongoose");

const SignupOtpSchema = new mongoose.Schema(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    name: { type: String, required: true, trim: true },
    phone: { type: String, required: true, trim: true },
    userType: {
      type: String,
      enum: ["Driver", "Passenger", "Admin"],
      required: true,
    },
    passwordHash: { type: String, required: true },
    otpHash: { type: String, required: true },
    expiresAt: { type: Date, required: true, index: true },
    lastSentAt: { type: Date, required: true },
    failedAttempts: { type: Number, default: 0 },
  },
  { timestamps: true }
);

module.exports = mongoose.model("SignupOtp", SignupOtpSchema);
