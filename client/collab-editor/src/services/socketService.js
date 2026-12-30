import { io } from "socket.io-client";
const SOCKET_URL = import.meta.env.VITE_SOCKET_URL || "http://localhost:5000";
let socket = null;
const connect = (token) => {
  if (socket?.connected) return socket;
  socket = io(SOCKET_URL, {
    auth: { token },
    transports: ["websocket"],
    reconnection: true,
    // Never give up: after 5 attempts the old setting stranded anyone offline for more than a few seconds,
    // with unsent edits that could only be recovered by staying on the page and waiting.
    reconnectionAttempts: Infinity,
    reconnectionDelay: 500,
    reconnectionDelayMax: 5000,
    // A connection attempt that neither succeeds nor fails (captive portal, half-open mobile link) is abandoned
    // after this long. The default of 20 s would leave an editor "offline" for 20 s per attempt.
    timeout: 8000,
  });
  socket.on("connect", () => {});
  socket.on("connect_error", (err) => {
    console.error("Socket connection error:", err.message);
    // socket.io retries by itself after a network failure, but NOT after the server's connection middleware refused
    // us. "Server unavailable" is a temporary refusal (the database was down), so try again shortly.
    if (err.message === "Server unavailable") {
      setTimeout(() => {
        if (socket && !socket.connected) socket.connect();
      }, 2000);
    }
  });
  socket.on("disconnect", () => {});
  return socket;
};
const getSocket = () => socket;
const disconnect = () => {
  if (socket) {
    socket.disconnect();
    socket = null;
  }
};
const socketService = { connect, getSocket, disconnect };
export default socketService;
