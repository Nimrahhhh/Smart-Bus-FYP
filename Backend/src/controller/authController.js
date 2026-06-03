"use strict";
const express = require("express");
const mongoose = require("mongoose");
const { upload } = require("../helper/helper");
const router = express.Router();
const { httpsCodes } = require("../constants/httpsCodes");
const authManager = require("../manager/authManager");

const requestSignupOtpHandler = async (req, res) => {
  const { name, email, phone, userType, password } = req.body;

  if (!name || !email || !phone || !userType || !password) {
    return res.status(httpsCodes.BAD_REQUEST).json({
      status: httpsCodes.BAD_REQUEST,
      message: "All fields are required.",
    });
  }

  try {
    const reqObj = { name, email, phone, userType, password };
    const result = await authManager.requestSignupOtp(reqObj);
    const statusCode = result?.status || httpsCodes.SUCCESS_CODE;
    res.status(statusCode).json(result);
  } catch (error) {
    console.error("Signup OTP Error:", error);
    res.status(httpsCodes.SERVER_ERROR_CODE).json({
      error: "Failed to send signup OTP",
      details: error.message || error,
    });
  }
};

// Request signup OTP
router.post("/signup", requestSignupOtpHandler);
router.post("/signup/request-otp", requestSignupOtpHandler);

// Verify signup OTP and create account
router.post("/signup/verify-otp", async (req, res) => {
  const { email, otp } = req.body;

  if (!email || !otp) {
    return res.status(httpsCodes.BAD_REQUEST).json({
      status: httpsCodes.BAD_REQUEST,
      message: "Email and OTP are required.",
    });
  }

  try {
    const result = await authManager.verifySignupOtp({ email, otp });
    const statusCode = result?.status || httpsCodes.SUCCESS_CODE;
    res.status(statusCode).json(result);
  } catch (error) {
    console.error("Signup Verify OTP Error:", error);
    res.status(httpsCodes.SERVER_ERROR_CODE).json({
      error: "Failed to verify OTP",
      details: error.message || error,
    });
  }
});

// Login API
router.post("/login", async (req, res) => {
  const { identifier, password } = req.body; // can be email or phone

  if (!identifier || !password) {
    return res.status(httpsCodes.BAD_REQUEST).json({
      status: httpsCodes.BAD_REQUEST,
      message: "Email/Phone and password are required.",
    });
  }

  try {
    const result = await authManager.login({ identifier, password });
    const statusCode = result?.status || httpsCodes.SUCCESS_CODE;
    res.status(statusCode).json(result);
  } catch (error) {
    console.error("Login Error:", error);
    res.status(httpsCodes.SERVER_ERROR_CODE).json({
      error: "Failed to log in",
      details: error.message || error,
    });
  }
});


// Get user by ID
router.get("/:id", async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(httpsCodes.BAD_REQUEST).json({
        status: httpsCodes.BAD_REQUEST,
        message: "Invalid user ID",
      });
    }

    const result = await authManager.getUser(id);
    res.status(result.status).json(result);
  } catch (error) {
    console.error("Get User Error:", error);
    res.status(httpsCodes.SERVER_ERROR_CODE).json({
      status: httpsCodes.SERVER_ERROR_CODE,
      message: "Internal Server Error",
    });
  }
});

// Update User
router.patch("/:id", upload.single("profilePicture"), async (req, res) => {
  const { id } = req.params;
  const reqObj = { ...req.body };

  try {
    if (req.file) {
      const cloudinaryResult = await authManager.uploadProfilePicture(
        req.file.buffer,
        req.file.originalname
      );
      reqObj.profilePicture = cloudinaryResult.result.secure_url;
    }

    const result = await authManager.updateUser(id, reqObj);
    res.status(result.status).json(result);
  } catch (error) {
    res.status(httpsCodes.SERVER_ERROR_CODE).json({
      error: "Failed to update user",
      details: error.message || error,
    });
  }
});

module.exports = router;
