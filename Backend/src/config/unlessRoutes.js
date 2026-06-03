const unlessRoutes = {
  path: [
    { url: "/api/auth/signup", method: "POST" },
    { url: "/api/auth/signup/request-otp", method: "POST" },
    { url: "/api/auth/signup/verify-otp", method: "POST" },
    { url: "/api/auth/login", method: "POST" },
    // Stripe browser redirects (no JWT header available in browser redirect)
    { url: "/api/pickup/payment-success", method: "GET" },
    { url: "/api/pickup/payment-cancelled", method: "GET" },
    { url: "/api/pickup/payment/confirm-public", method: "POST" },
    { url: "/api/pickup/payment/webhook", method: "POST" },
  ],
};
module.exports = unlessRoutes;

