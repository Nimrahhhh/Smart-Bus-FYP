const routes = (app) => {
  app.use("/api/auth", require("../controller/authController"));
  app.use("/api/location", require("../controller/locationController"));
  app.use("/api/driver", require("../controller/driverController"));
  app.use("/api/pickup", require("../controller/pickupRequestController"));
  app.use("/api/notifications", require("../controller/notificationController"));
  app.use("/api/admin", require("../controller/adminController"));
};

module.exports = routes;
