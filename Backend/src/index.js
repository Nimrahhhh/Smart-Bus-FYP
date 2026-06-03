const dotenv = require('dotenv')
const express = require('express')
const cors = require('cors')
const connectDB = require('./db/index.js')
const routes = require('./config/routes.js')

dotenv.config({ path: './.env' });

const app = express();

// ─── CORS Middleware MUST be applied BEFORE routes ────────────
const corsOptions = {
  origin: "*",
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: ["Origin", "X-Requested-With", "Content-Type", "Accept", "Authorization"],
  credentials: false,
};
app.use(cors(corsOptions));

// ─── Body parsing middleware ────────────────────────────────────
app.use(express.json({ limit: "10mb" }));
app.use(express.urlencoded({ limit: "10mb", extended: true }));

// ─── Initialize base middleware (session, static files, logging, JWT auth) ────
require("./middlewares/base.js").init(app);

// ─── Apply routes AFTER middleware ────────────────────────────────
routes(app)

const PORT = Number(process.env.PORT || 8000);
const HOST = process.env.HOST || "0.0.0.0";

connectDB()
    .then(() => {
        app.listen(PORT, HOST, () => {
            console.log(`Server running on http://${HOST}:${PORT}`);
        });
    })
    .catch((err) => {
        console.error("MongoDB Connection Error:", err);
    });
module.exports = app;



