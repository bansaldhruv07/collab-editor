const rateLimit = require("express-rate-limit");
// A page of this app asks for several things, so the default leaves room for ordinary use: 600 is one request every
// one and a half seconds, kept up for the whole window. Signing in has its own, much smaller, budget.
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: Number(process.env.RATE_LIMIT_API_MAX) || 600,
  message: {
    message: "Too many requests from this IP, please try again after 15 minutes",
  },
  standardHeaders: true,
  legacyHeaders: false,
  // Pictures have their own budget (below): one document can hold dozens.
  skip: (req) => req.method === "GET" && req.path.startsWith("/assets/"),
});
const assetLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: Number(process.env.RATE_LIMIT_ASSET_MAX) || 3000,
  message: { message: "Too many image requests, please try again in a few minutes" },
  standardHeaders: true,
  legacyHeaders: false,
});
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: Number(process.env.RATE_LIMIT_AUTH_MAX) || 10,
  message: {
    message: "Too many login attempts, please try again after 15 minutes",
  },
  standardHeaders: true,
  legacyHeaders: false,
});
// Redeeming a share link is the one route where a stranger tries secrets, so it has its own, much tighter, budget.
// (The tokens are 256 random bits, so this is defence in depth, not what makes guessing infeasible.)
const redeemLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: Number(process.env.RATE_LIMIT_REDEEM_MAX) || 20,
  message: {
    message: "Too many attempts to open a share link, please try again after 15 minutes",
  },
  standardHeaders: true,
  legacyHeaders: false,
});
// Changing who has access (invite, re-role, remove, create or revoke a link). Counted per signed-in person, not per IP:
// it sits after the `protect` middleware, so one office network does not share a budget.
const sharingLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: Number(process.env.RATE_LIMIT_SHARING_MAX) || 60,
  keyGenerator: (req) => `user:${req.user._id.toString()}`,
  message: {
    message: "Too many sharing changes, please try again in a few minutes",
  },
  standardHeaders: true,
  legacyHeaders: false,
});
module.exports = { apiLimiter, assetLimiter, authLimiter, redeemLimiter, sharingLimiter };
