"use strict";

const bcrypt = require("bcrypt");
const crypto = require("crypto");
const mongoose = require("mongoose");
const nodemailer = require("nodemailer");
const { httpsCodes } = require("../constants/httpsCodes");
const { language } = require("../constants/language");
const User = require("../models/user.model");
const SignupOtp = require("../models/signupOtp.model");
const { generateAccessToken, generateRefreshToken } = require("../helper/jwtToken");
const { uploadToCloudinary } = require("../helper/helper");

const OTP_EXPIRES_MINUTES = 10;
const OTP_RESEND_COOLDOWN_SECONDS = 45;
const OTP_MAX_FAILED_ATTEMPTS = 5;

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const normalizeEmail = (value) => String(value || "").trim().toLowerCase();

const normalizePhone = (value) => {
  const raw = String(value || "").trim();
  if (!raw) return "";

  const hadPlus = raw.startsWith("+");
  const digitsOnly = raw.replace(/\D/g, "");
  if (!digitsOnly) return "";

  if (hadPlus) {
    return `+${digitsOnly}`;
  }
  if (digitsOnly.startsWith("00")) {
    return `+${digitsOnly.slice(2)}`;
  }
  return digitsOnly;
};

const isValidEmail = (value) => EMAIL_REGEX.test(value);
const isValidPhone = (value) => {
  const digitsCount = value.replace(/\D/g, "").length;
  return digitsCount >= 10 && digitsCount <= 15;
};

const maskEmail = (email) => {
  const [local, domain] = String(email || "").split("@");
  if (!local || !domain) return email;
  if (local.length <= 2) return `${local[0] || "*"}*@${domain}`;
  return `${local.slice(0, 2)}${"*".repeat(Math.max(1, local.length - 2))}@${domain}`;
};

const hashOtp = (otp) => crypto.createHash("sha256").update(String(otp)).digest("hex");

const generateOtpCode = () => String(Math.floor(100000 + Math.random() * 900000));

const otpHtmlTemplate = ({ name, otp }) => `
  <div style="font-family:Arial,sans-serif;background:#f4f8ff;padding:20px;color:#0f172a;">
    <div style="max-width:520px;margin:0 auto;background:#ffffff;border:1px solid #dbeafe;border-radius:14px;padding:24px;">
      <h2 style="margin:0 0 12px;color:#1d4ed8;">Smart Bus Email Verification</h2>
      <p style="margin:0 0 10px;">Hi ${name || "there"},</p>
      <p style="margin:0 0 14px;">Use this OTP to complete your Smart Bus signup:</p>
      <div style="font-size:30px;font-weight:700;letter-spacing:5px;color:#0f172a;margin:8px 0 16px;">${otp}</div>
      <p style="margin:0 0 8px;">This code expires in ${OTP_EXPIRES_MINUTES} minutes.</p>
      <p style="margin:0;color:#64748b;font-size:12px;">If you did not request this, ignore this email.</p>
    </div>
  </div>
`;

class AuthManager {
  static async sendSignupOtpEmail({ email, name, otp }) {
    if (!process.env.EMAIL_USER || !process.env.EMAIL_PASS) {
      throw new Error("EMAIL_USER and EMAIL_PASS are required for OTP emails");
    }

    const transporter = nodemailer.createTransport({
      service: "gmail",
      auth: {
        user: process.env.EMAIL_USER,
        pass: process.env.EMAIL_PASS,
      },
    });

    await transporter.sendMail({
      from: `"Smart Bus" <${process.env.EMAIL_USER}>`,
      to: email,
      subject: "Smart Bus Signup OTP",
      text: `Your Smart Bus signup OTP is ${otp}. It expires in ${OTP_EXPIRES_MINUTES} minutes.`,
      html: otpHtmlTemplate({ name, otp }),
    });
  }

  static sanitizeSignupPayload(reqObj = {}) {
    return {
      name: String(reqObj.name || "").trim(),
      email: normalizeEmail(reqObj.email),
      phone: normalizePhone(reqObj.phone),
      userType: String(reqObj.userType || "").trim(),
      password: String(reqObj.password || ""),
    };
  }

  static validateSignupPayload(payload) {
    const { name, email, phone, userType, password } = payload;

    if (!name || !email || !phone || !userType || !password) {
      return "All fields are required.";
    }
    if (name.length < 2 || name.length > 60) {
      return "Name must be between 2 and 60 characters.";
    }
    if (!isValidEmail(email)) {
      return "Please enter a valid email address.";
    }
    if (!isValidPhone(phone)) {
      return "Please enter a valid phone number.";
    }
    if (!["Driver", "Passenger", "Admin"].includes(userType)) {
      return "Invalid user type.";
    }
    if (password.length < 6) {
      return "Password must be at least 6 characters.";
    }
    return null;
  }

  static async requestSignupOtp(reqObj) {
    try {
      const payload = AuthManager.sanitizeSignupPayload(reqObj);
      const validationError = AuthManager.validateSignupPayload(payload);
      if (validationError) {
        return { status: httpsCodes.BAD_REQUEST, message: validationError };
      }

      const existingUser = await User.findOne({
        $or: [{ email: payload.email }, { phone: payload.phone }],
      }).lean();
      if (existingUser) {
        return {
          status: httpsCodes.CONFLICT,
          message: "User already exists with this email or phone number.",
        };
      }

      const existingPending = await SignupOtp.findOne({ email: payload.email });
      if (existingPending?.lastSentAt) {
        const elapsedSeconds = Math.floor((Date.now() - new Date(existingPending.lastSentAt).getTime()) / 1000);
        const remaining = OTP_RESEND_COOLDOWN_SECONDS - elapsedSeconds;
        if (remaining > 0) {
          return {
            status: httpsCodes.BAD_REQUEST,
            message: `Please wait ${remaining}s before requesting a new OTP.`,
          };
        }
      }

      const otp = generateOtpCode();
      const otpHash = hashOtp(otp);
      const passwordHash = await bcrypt.hash(payload.password, 10);
      const expiresAt = new Date(Date.now() + OTP_EXPIRES_MINUTES * 60 * 1000);
      const now = new Date();

      await SignupOtp.findOneAndUpdate(
        { email: payload.email },
        {
          $set: {
            name: payload.name,
            phone: payload.phone,
            userType: payload.userType,
            passwordHash,
            otpHash,
            expiresAt,
            lastSentAt: now,
            failedAttempts: 0,
          },
        },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      );

      await AuthManager.sendSignupOtpEmail({ email: payload.email, name: payload.name, otp });

      return {
        status: httpsCodes.SUCCESS_CODE,
        message: `OTP sent to ${maskEmail(payload.email)}.`,
        result: {
          email: payload.email,
          expiresInSeconds: OTP_EXPIRES_MINUTES * 60,
          resendAfterSeconds: OTP_RESEND_COOLDOWN_SECONDS,
        },
      };
    } catch (error) {
      console.error("Error in AuthManager.requestSignupOtp:", error);
      return {
        status: httpsCodes.SERVER_ERROR_CODE,
        message: "Unable to send OTP right now. Please try again.",
        error: error.message || error,
      };
    }
  }

  static async verifySignupOtp(reqObj = {}) {
    try {
      const email = normalizeEmail(reqObj.email);
      const otp = String(reqObj.otp || "").trim();

      if (!email || !otp) {
        return {
          status: httpsCodes.BAD_REQUEST,
          message: "Email and OTP are required.",
        };
      }

      const pending = await SignupOtp.findOne({ email });
      if (!pending) {
        return {
          status: httpsCodes.BAD_REQUEST,
          message: language.INVALID_OTP,
        };
      }

      if (new Date(pending.expiresAt).getTime() < Date.now()) {
        await SignupOtp.deleteOne({ _id: pending._id });
        return {
          status: httpsCodes.BAD_REQUEST,
          message: "OTP expired. Please request a new OTP.",
        };
      }

      const receivedOtpHash = hashOtp(otp);
      if (receivedOtpHash !== pending.otpHash) {
        pending.failedAttempts = (pending.failedAttempts || 0) + 1;
        if (pending.failedAttempts >= OTP_MAX_FAILED_ATTEMPTS) {
          await SignupOtp.deleteOne({ _id: pending._id });
          return {
            status: httpsCodes.BAD_REQUEST,
            message: "Too many invalid attempts. Please request a new OTP.",
          };
        }
        await pending.save();
        return {
          status: httpsCodes.BAD_REQUEST,
          message: language.INVALID_OTP,
        };
      }

      const alreadyExists = await User.findOne({
        $or: [{ email: pending.email }, { phone: pending.phone }],
      }).lean();
      if (alreadyExists) {
        await SignupOtp.deleteOne({ _id: pending._id });
        return {
          status: httpsCodes.CONFLICT,
          message: "User already exists with this email or phone number.",
        };
      }

      const newUser = new User({
        name: pending.name,
        email: pending.email,
        phone: pending.phone,
        userType: pending.userType,
        password: pending.passwordHash,
      });
      const savedUser = await newUser.save();
      await SignupOtp.deleteOne({ _id: pending._id });

      const userObj = savedUser.toObject();
      delete userObj.password;

      return {
        status: httpsCodes.SUCCESS_CODE,
        message: "Signup successful. Your email has been verified.",
        result: { user: userObj },
      };
    } catch (error) {
      console.error("Error in AuthManager.verifySignupOtp:", error);
      if (error?.code === 11000) {
        return {
          status: httpsCodes.CONFLICT,
          message: "User already exists with this email or phone number.",
        };
      }
      return {
        status: httpsCodes.SERVER_ERROR_CODE,
        message: "Unable to verify OTP right now. Please try again.",
        error: error.message || error,
      };
    }
  }

  static async createUser(reqObj) {
    try {
      const payload = AuthManager.sanitizeSignupPayload(reqObj);
      const validationError = AuthManager.validateSignupPayload(payload);
      if (validationError) {
        return { status: httpsCodes.BAD_REQUEST, message: validationError };
      }

      const existUser = await User.findOne({
        $or: [{ email: payload.email }, { phone: payload.phone }],
      });
      if (existUser) {
        return {
          status: httpsCodes.CONFLICT,
          message: "User already exists with this email or phone number.",
        };
      }

      const passwordToStore = reqObj.passwordHash ? String(reqObj.passwordHash) : payload.password;
      const newUser = new User({
        name: payload.name,
        email: payload.email,
        phone: payload.phone,
        userType: payload.userType,
        password: passwordToStore,
      });

      const savedUser = await newUser.save();
      const userObj = savedUser.toObject();
      delete userObj.password;

      return {
        status: httpsCodes.SUCCESS_CODE,
        message: language.ONE_RECORD_CREATE,
        result: {
          user: userObj,
        },
      };
    } catch (error) {
      console.error("Error in AuthManager.createUser:", error);
      if (error?.code === 11000) {
        return {
          status: httpsCodes.CONFLICT,
          message: "User already exists with this email or phone number.",
        };
      }
      return {
        status: httpsCodes.SERVER_ERROR_CODE,
        message: "Internal Server Error",
        error: error.message || error,
      };
    }
  }

  static async login(reqObj) {
    try {
      const identifier = String(reqObj.identifier || "").trim();
      const password = String(reqObj.password || "");

      if (!identifier || !password) {
        return {
          status: httpsCodes.BAD_REQUEST,
          message: "Email/Phone and password are required.",
        };
      }

      const normalizedEmail = normalizeEmail(identifier);
      const normalizedPhone = normalizePhone(identifier);
      const lookup = [{ email: identifier }, { email: normalizedEmail }, { phone: identifier }];
      if (normalizedPhone) lookup.push({ phone: normalizedPhone });

      const user = await User.findOne({ $or: lookup });

      if (!user) {
        return {
          status: httpsCodes.NOT_FOUND,
          message: language.NOT_REGISTER,
        };
      }

      const isPasswordValid = await bcrypt.compare(password, user.password);
      if (!isPasswordValid) {
        return {
          status: httpsCodes.UNAUTHORIZE_CODE,
          errorCode: "WRONG_PASSWORD",
          message: language.WRONG_PASSWORD,
        };
      }

      const accessToken = generateAccessToken(user);
      const refreshToken = generateRefreshToken(user);
      const userObj = user.toObject();
      delete userObj.password;

      return {
        status: httpsCodes.SUCCESS_CODE,
        message: language.RECORD_FOUND,
        result: {
          user: userObj,
          accessToken,
          refreshToken,
        },
      };
    } catch (error) {
      console.error("Error in AuthManager.login:", error);
      return {
        status: httpsCodes.SERVER_ERROR_CODE,
        message: "Internal Server Error",
        error: error.message || error,
      };
    }
  }

  static async getUser(userId) {
    try {
      if (!userId || !mongoose.Types.ObjectId.isValid(userId)) {
        return {
          status: httpsCodes.BAD_REQUEST,
          message: "Invalid user ID",
        };
      }

      const userData = await User.findById(userId).select("-password");

      if (!userData) {
        return {
          status: httpsCodes.NOT_FOUND,
          message: language.RECORD_NOT_FOUND,
        };
      }

      return {
        status: httpsCodes.SUCCESS_CODE,
        message: language.RECORD_FOUND,
        result: {
          user: userData,
        },
      };
    } catch (error) {
      console.error("Error in AuthManager.getUser:", error);
      return {
        status: httpsCodes.SERVER_ERROR_CODE,
        message: "Internal Server Error",
        error: error.message || error,
      };
    }
  }

  static async updateUser(id, reqObj) {
    try {
      if (reqObj.password) {
        reqObj.password = await bcrypt.hash(reqObj.password, 10);
      }

      if (reqObj.email) reqObj.email = normalizeEmail(reqObj.email);
      if (reqObj.phone) reqObj.phone = normalizePhone(reqObj.phone);

      const updatedUser = await User.findByIdAndUpdate(id, { $set: reqObj }, { new: true, runValidators: true }).select(
        "-password"
      );

      if (!updatedUser) {
        return {
          status: httpsCodes.NOT_FOUND,
          message: language.NOT_FOUND,
        };
      }

      return {
        status: httpsCodes.SUCCESS_CODE,
        message: language.ONE_RECORD_UPDATE,
        result: updatedUser,
      };
    } catch (error) {
      throw error;
    }
  }

  static async uploadProfilePicture(fileBuffer, fileName) {
    try {
      const cloudinaryResult = await uploadToCloudinary(fileBuffer, fileName);
      return {
        status: httpsCodes.SUCCESS_CODE,
        message: language.UPLOAD_SUCCESS,
        result: cloudinaryResult,
      };
    } catch (error) {
      console.error("Upload Profile Picture Error:", error);
      throw error;
    }
  }
}

module.exports = AuthManager;
