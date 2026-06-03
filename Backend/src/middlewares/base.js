"use strict";
const express = require("express");
const { unless } = require("express-unless");
const bodyParser = require("body-parser");
const cookieParser = require("cookie-parser");
const session = require("express-session");
const { verifyJWTToken } = require("../helper/helper");
const { httpsCodes } = require("../constants/httpsCodes");
const { language } = require("../constants/language");
const unlessRoutes = require("../config/unlessRoutes");

class Base {
  static init(app) {
    app.use(
      session({
        secret: "your-secret-key",
        resave: false,
        saveUninitialized: false,
      })
    );

    app.use(bodyParser.json({ limit: "5mb" }));
    app.use(bodyParser.urlencoded({ limit: "5mb", extended: false }));
    app.use(cookieParser());
    app.use(express.static("public"));

    // Logger
    app.use((req, res, next) => {
      console.log("Request ===>", {
        url: req.originalUrl,
        method: req.method,
        body: req.body,
        params: req.params,
        query: req.query,
      });
      next();
    });

    // JWT Middleware
    Base.authenticate.unless = unless;
    app.use(Base.authenticate.unless(unlessRoutes));
  }

  static async authenticate(req, res, next) {
    try {
      const authHeader = req.headers.authorization;

      if (!authHeader || !authHeader.startsWith("Bearer ")) {
        return res.status(httpsCodes.UNAUTHORIZE_CODE).json({
          status: httpsCodes.UNAUTHORIZE_CODE,
          message: language.NO_AUTH_GIVEN,
        });
      }

      const token = authHeader.split(" ")[1];
      const decoded = await verifyJWTToken(token);
      req.user = decoded && decoded.decoded ? decoded.decoded : decoded;

      if (!req.user || !req.user.id) {
        return res.status(httpsCodes.UNAUTHORIZE_CODE).json({
          status: httpsCodes.UNAUTHORIZE_CODE,
          message: language.INVALID_AUTH_TOKEN,
        });
      }
      next();
    } catch (error) {
      return res.status(httpsCodes.UNAUTHORIZE_CODE).json({
        status: httpsCodes.UNAUTHORIZE_CODE,
        message: language.INVALID_AUTH_TOKEN,
      });
    }
  }
}

module.exports = Base;
