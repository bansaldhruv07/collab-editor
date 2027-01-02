// Express recognises error middleware by its 4-argument arity, so `_next` must stay.
const errorHandler = (err, req, res, _next) => {
  console.error(`[Error] ${err.message}`);
  console.error(err.stack);
  let statusCode = res.statusCode && res.statusCode !== 200 ? res.statusCode : 500;
  let message = err.message || "Internal server error";
  // A refusal from the services layer, which says what to answer.
  if (err.name === "LibraryError") {
    statusCode = err.status;
  }
  // A request bigger than its route takes (an image over the limit, say)
  if (err.type === "entity.too.large") {
    statusCode = 413;
    message = "That is too large to upload";
  }
  if (err.name === "CastError") {
    statusCode = 400;
    message = "Invalid ID format";
  }
  if (err.name === "ValidationError") {
    statusCode = 400;
    message = Object.values(err.errors)
      .map((e) => e.message)
      .join(", ");
  }
  if (err.code === 11000) {
    statusCode = 400;
    const field = Object.keys(err.keyValue)[0];
    message = `${field} already exists`;
  }
  if (err.name === "JsonWebTokenError") {
    statusCode = 401;
    message = "Invalid token";
  }
  if (err.name === "TokenExpiredError") {
    statusCode = 401;
    message = "Token expired, please login again";
  }
  res.status(statusCode).json({
    message,
    ...(process.env.NODE_ENV === "development" && { stack: err.stack }),
  });
};
const notFound = (req, res, next) => {
  const error = new Error(`Route not found: ${req.originalUrl}`);
  res.status(404);
  next(error);
};
module.exports = { errorHandler, notFound };
