const mongoose = require('mongoose');
const bcrypt = require('bcrypt');
require('dotenv').config();

const saltRounds = parseInt(process.env.SALT, 10) || 10;
const BCRYPT_HASH_REGEX = /^\$2[aby]\$\d{2}\$/;

const userSchema = new mongoose.Schema({
  name: { type: String, required: true },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  phone: { type: String, required: true, trim: true }, 
  profilePicture: {type: String,  default: null},
  userType: { 
    type: String, 
    enum: ['Driver', 'Passenger', 'Admin'],
    required: true 
  },
  password: { type: String, required: true },
});

// Hash password before saving
userSchema.pre('save', async function () {
  if (this.isModified('email') && this.email) {
    this.email = String(this.email).trim().toLowerCase();
  }

  if (this.isModified('phone') && this.phone) {
    const raw = String(this.phone).trim();
    const hadPlus = raw.startsWith('+');
    const digits = raw.replace(/\D/g, '');
    this.phone = hadPlus ? `+${digits}` : digits;
  }

  if (this.isModified('password')) {
    const value = String(this.password || '');
    if (!BCRYPT_HASH_REGEX.test(value)) {
      this.password = await bcrypt.hash(value, saltRounds);
    }
  }
});

const User = mongoose.model("User", userSchema);

module.exports = User;
