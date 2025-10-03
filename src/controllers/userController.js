const userService = require("../services/userService");
const { uploadToS3 } = require("../utils/uploadS3");

// --- Update profile ---
const updateProfile = async (request, h) => {
  try {
    const { userId } = request.pre.user;
    const { username, avatar } = request.payload;

    let avatarUrl = null;

    if (avatar) {
      const contentType = avatar.hapi.headers["content-type"];
      const extension = avatar.hapi.filename.split(".").pop();

      // Tambahkan timestamp agar nama file unik → hindari cache browser
      const timestamp = Date.now();
      const filename = `${userId}_${timestamp}.${extension}`;

      // Convert stream to buffer
      const buffer = await new Promise((resolve, reject) => {
        const chunks = [];
        avatar.on("data", (chunk) => chunks.push(chunk));
        avatar.on("end", () => resolve(Buffer.concat(chunks)));
        avatar.on("error", reject);
      });

      avatarUrl = await uploadToS3({
        buffer,
        filename,
        contentType,
        folder: "avatars",
      });
    }

    const updatedUser = await userService.updateUser(userId, {
      username,
      avatarUrl,
    });

    return h.response(updatedUser).code(200);
  } catch (error) {
    console.error("Update profile error:", error);
    return h.response({ error: "Internal Server Error" }).code(500);
  }
};

// --- Get profile ---
const getProfile = async (request, h) => {
  try {
    const userId = request.pre.user.userId;
    const user = await userService.getUserById(userId);
    return h.response(user).code(200);
  } catch (error) {
    console.error("Get profile error:", error);
    return h.response({ error: "Internal Server Error" }).code(500);
  }
};

// --- Get all users ---
const getAllUsers = async (request, h) => {
  try {
    const users = await userService.getAllUsers();
    return h.response(users).code(200);
  } catch (error) {
    console.error("Get all users error:", error);
    return h.response({ error: "Internal Server Error" }).code(500);
  }
};

// --- Search users by query ---
const searchUsers = async (request, h) => {
  const query = request.query.query;

  if (!query) {
    return h.response({ error: "Query parameter is required" }).code(400);
  }

  try {
    const results = await userService.searchUsers(query);
    return h.response(results).code(200);
  } catch (err) {
    console.error("Search users error:", err);
    return h.response({ error: "Internal Server Error" }).code(500);
  }
};

module.exports = {
  updateProfile,
  getProfile,
  getAllUsers,
  searchUsers,
};
