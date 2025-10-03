"use strict";

require("dotenv").config();
const Hapi = require("@hapi/hapi");
const { Server: SocketIO } = require("socket.io");

// Import routes
const contactRoutes = require("./routes/contactRoutes");
const authRoutes = require("./routes/authRoutes");
const userRoutes = require("./routes/userRoutes");
const identityRoutes = require("./routes/identityRoutes");
const messageRoutes = require("./routes/messageRoutes");

const init = async () => {
  const server = Hapi.server({
    port: process.env.PORT || 5000,
    host: "0.0.0.0",
    routes: {
      cors: {
        origin: ["*"], // izinkan semua origin
        headers: [
          "Accept",
          "Content-Type",
          "Authorization",
          "X-Requested-With",
        ], // ✅ tambahkan Authorization di sini
        additionalHeaders: ["authorization"], // ✅ tambahkan ini (huruf kecil untuk compatibility)
        exposedHeaders: ["Authorization"],
        credentials: true, // ✅ izinkan credentials
      },
    },
  });

  // Register all routes
  server.route([
    ...authRoutes,
    ...userRoutes,
    ...contactRoutes,
    ...identityRoutes,
    ...messageRoutes,
  ]);

  // ✅ Tambahkan global handler untuk preflight (OPTIONS) dengan konfigurasi yang benar
  server.route({
    method: "OPTIONS",
    path: "/{any*}",
    handler: (request, h) => {
      const response = h.response();
      response.header("Access-Control-Allow-Origin", "*");
      response.header(
        "Access-Control-Allow-Headers",
        "Authorization, Content-Type, X-Requested-With"
      );
      response.header(
        "Access-Control-Allow-Methods",
        "GET, POST, PUT, DELETE, OPTIONS"
      );
      response.header("Access-Control-Allow-Credentials", "true");
      return response.code(204); // 204 No Content untuk preflight
    },
    options: {
      auth: false,
    },
  });

  // Socket.IO dengan Hapi
  const io = new SocketIO(server.listener, {
    cors: {
      origin: "*", // Ubah di production
      methods: ["GET", "POST"],
      credentials: true,
    },
  });

  server.app.io = io;

  io.on("connection", (socket) => {
    socket.on("join", (username) => {
      socket.join(username);
    });

    socket.on("pingTest", () => {
      socket.emit("pongTest");
    });

    socket.on("disconnect", () => {
      // Optional: cleanup
    });
  });

  await server.start();
  console.log(`✅ Server running at: ${server.info.uri}`);
};

// Handle unhandled rejections
process.on("unhandledRejection", (err) => {
  console.error(err);
  process.exit(1);
});

init();
