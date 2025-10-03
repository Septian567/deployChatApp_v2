const { v4: uuidv4 } = require("uuid");
const path = require("path");

const { uploadToS3, deleteFromS3 } = require("../utils/uploadS3");
const messageService = require("../services/messageService");
const userService = require("../services/userService");
const contactService=require("../services/contactService");
const { getS3KeyFromUrl } = require("../utils/S3Helper");

const reservedKeys = ["messageText", "toUserId"];

const sendMessage = async (request, h) => {
  const toUserId = request.payload.toUserId?.toString();
  const messageText = request.payload.messageText?.toString() || "";
  const fromUserId = request.pre.user.userId;

  const files = [];

  try {
    // 🔹 proses attachment (file upload ke S3)
for (const key in request.payload) {
  if (reservedKeys.includes(key)) continue;

  const item = request.payload[key];
  if (item && item._data && item.hapi && item.hapi.filename) {
    const ext = path.extname(item.hapi.filename).toLowerCase();
    const filename = `${uuidv4()}${ext}`;
    const buffer = await streamToBuffer(item);

    const mediaUrl = await uploadToS3({
      buffer,
      filename,
      contentType: item.hapi.headers["content-type"],
      folder: "messages",
    });

    files.push({
      mediaType: detectMediaType(ext),
      mediaUrl,
      mediaName: item.hapi.filename,
      mediaSize: buffer.length,
    });
  }
}

    // 🔹 validasi user
    const fromUser = await userService.getUserById(fromUserId);
    const toUser = await userService.getUserById(toUserId);
    if (!fromUser || !toUser) {
      return h.response({ error: "User tidak ditemukan" }).code(404);
    }

    // 🔹 cek apakah penerima ada di kontak
    const contact = await contactService.getContactByUserIdAndContactId(
      fromUserId,
      toUserId
    );
    if (!contact) {
      return h.response({ error: "Penerima bukan kontak Anda" }).code(403);
    }

    // 🔹 simpan pesan ke database (ini sudah ambil ulang attachments dari DB)
    const message = await messageService.sendMessage({
      fromUserId,
      toUserId,
      messageText,
      attachments: files,
    });

    // 🔹 emit realtime ke kedua user (pengirim & penerima) dengan data LENGKAP
    const io=request.server.app.io;
    console.log("DEBUG: message to emit", message);
    io.to(fromUserId).emit("newMessage", message);
    io.to(toUserId).emit("newMessage", message);

    return h.response(message).code(201);
  } catch (err) {
    console.error("sendMessage error:", err);
    return h.response({ error: "Gagal mengirim pesan" }).code(500);
  }
};

// util: konversi stream -> buffer
const streamToBuffer = async (stream) => {
  return new Promise((resolve, reject) => {
    const chunks = [];
    stream.on("data", (chunk) => chunks.push(chunk));
    stream.on("end", () => resolve(Buffer.concat(chunks)));
    stream.on("error", reject);
  });
};

// util: deteksi jenis file
const detectMediaType = (ext) => {
  const extLower = ext.toLowerCase();
  if ([".jpg", ".jpeg", ".png", ".gif", ".webp"].includes(extLower))
    return "image";
  if ([".mp4", ".mov", ".avi", ".mkv"].includes(extLower)) return "video";
  if ([".mp3", ".wav", ".ogg"].includes(extLower)) return "audio";
  return "file";
};


const getMessagesBetweenUsers = async (request, h) => {
  const { userId, contactId } = request.params;
  const io = request.server.app.io;

  try {
    console.log(
      "Fetching messages for userId:",
      userId,
      "contactId:",
      contactId
    );

    // 🔹 Tambahkan pengecekan contactId
    if (!contactId) {
      console.log("[DEBUG] contactId kosong, tidak mengambil chat");
      return h.response([]).code(200); // return empty array
    }

    const viewer = await userService.getUserById(userId);
    console.log("Viewer found:", viewer);
    if (!viewer) {
      return h.response({ error: "Pengguna tidak ditemukan" }).code(404);
    }

    const contact = await contactService.getContactById(userId, contactId);
    console.log("Contact found:", contact);
    if (!contact) {
      return h.response({ error: "Kontak tidak ditemukan" }).code(404);
    }

    const messages = await messageService.getMessagesBetween(userId, contactId);
    console.log("Messages fetched:", messages.length);

    io.to(userId).emit("messagesFetched", {
      contactId,
      messages,
    });

    return h.response(messages).code(200);
  } catch (error) {
    console.error("[ERROR] getMessagesBetweenUsers failed:", error);
    return h.response({ error: "Gagal mengambil pesan" }).code(500);
  }
};


const updateMessage = async (request, h) => {
  const { message_id } = request.params;
  const { messageText } = request.payload;
  const userId = request.pre.user.userId;

  const io = request.server.app.io;

  try {
    const message = await messageService.getMessageById(message_id);

    if (!message) {
      return h.response({ error: "Pesan tidak ditemukan" }).code(404);
    }

    if (message.from_user_id !== userId) {
      return h
        .response({ error: "Tidak diizinkan mengedit pesan ini" })
        .code(403);
    }

    const updated = await messageService.updateMessageText(
      message_id,
      messageText
    );

    // Emit event ke pengirim & penerima
    const roomSender = message.from_user_id;
    const roomReceiver = message.to_user_id;

    io.to(roomSender).emit("messageUpdated", updated);
    io.to(roomReceiver).emit("messageUpdated", updated);

    return h.response(updated).code(200);
  } catch (error) {
    return h.response({ error: "Gagal mengedit pesan" }).code(500);
  }
};

const getLastMessagesPerChat = async (request, h) => {
  const userId = request.pre.user.userId;
  const io = request.server.app.io; // Ambil instance socket.io dari server Hapi

  try {
    const messages = await messageService.getLastMessagePerChat(userId);

    // Emit pesan-pesan terakhir ke user yang sedang login
    io.to(userId).emit("chatListUpdated", messages);

    return h.response(messages).code(200);
  } catch (err) {
    console.error("Gagal mengambil pesan terakhir per chat:", err);
    return h.response({ error: "Gagal mengambil pesan" }).code(500);
  }
};




const deleteMessage = async (request, h) => {
  const { message_id } = request.params;
  const userId = request.pre.user.userId;
  const io=request.server.app.io;
  
   console.log("🔥 deleteMessage dipanggil dengan params:", request.params);

  try {
    const message=await messageService.getMessageById(message_id);
      console.log("📦 message dari DB:", JSON.stringify(message, null, 2));


    if (!message) {
      return h.response({ error: "Pesan tidak ditemukan" }).code(404);
    }

    if (message.from_user_id !== userId) {
      return h
        .response({ error: "Tidak diizinkan menghapus pesan ini" })
        .code(403);
    }

    // 🔹 Hapus file dari S3 jika ada attachments
    if (message.attachments && message.attachments.length > 0) {
      for (const file of message.attachments) {
        const key = getS3KeyFromUrl(file.mediaUrl);

        console.log("🗑️ Akan hapus:", {
          mediaUrl: file.mediaUrl,
          parsedKey: key,
        });

        if (!key) {
          console.warn("⚠️ Tidak bisa parsing key dari URL:", file.mediaUrl);
          continue;
        }

        try {
          const res = await deleteFromS3({ key });
          console.log("✅ Deleted from S3:", key, res);
        } catch (err) {
          console.error("❌ Gagal hapus file dari S3:", key, err);
        }
      }
    }

    const deleted = await messageService.deleteMessage(message_id);
    const toUser = message.to_user_id;

  io.to(userId).emit("messageDeleted", { message_id, contactId: toUser });
  io.to(toUser).emit("messageDeleted", { message_id, contactId: userId });

    return h
      .response({ message: "Pesan berhasil dihapus", data: deleted })
      .code(200);
  } catch (error) {
    console.error("deleteMessage error:", error);
    return h.response({ error: "Gagal menghapus pesan" }).code(500);
  }
};



const deleteConversation = async (request, h) => {
  const { fromUserId, toContactId } = request.params;

  try {
    const fromUser = await userService.getUserById(fromUserId);
    if (!fromUser) {
      return h.response({ error: "User tidak ditemukan" }).code(404);
    }

    const toContact = await contactService.getContactById(
      fromUserId,
      toContactId
    );

    if (!toContact) {
      return h.response({ error: "Kontak tidak ditemukan" }).code(404);
    }

    const hiddenMessages = await messageService.deleteConversationBetween(
      fromUserId,
      toContactId
    );

    return h
      .response({
        message: "Percakapan berhasil disembunyikan",
        hiddenCount: hiddenMessages.length,
      })
      .code(200);
  } catch (error) {
    return h.response({ error: "Gagal menyembunyikan percakapan" }).code(500);
  }
};

const deleteMessageForUser = async (request, h) => {
  const { user_id, message_id } = request.params;
  const io = request.server.app.io; // Ambil instance socket.io dari server Hapi

  try {
    // Validasi apakah user ada
    const user = await userService.getUserById(user_id);
    if (!user) {
      return h.response({ error: "User tidak ditemukan" }).code(404);
    }

    // Hapus/soft delete pesan untuk user
    const result = await messageService.deleteMessageForUser(
      user_id,
      message_id
    );

    if (!result) {
      // 🔹 Ubah: tetap balikin 200 agar frontend tidak error
      return h
        .response({
          message: "Pesan sudah tidak ada atau sudah disembunyikan",
          ignored: true,
        })
        .code(200);
    }

    // 🔹 Emit event realtime ke user agar frontend bisa update sidebar
    io.to(user_id).emit("messageDeletedForMe", {
      message_id,
      contactId: result.chat_partner_id, // pastikan messageService mengembalikan chat_partner_id
    });

    return h
      .response({
        message: "Pesan berhasil disembunyikan dari user",
        data: result,
      })
      .code(200);
  } catch (error) {
    console.error("deleteMessageForUser error:", error);
    return h.response({ error: "Gagal menyembunyikan pesan" }).code(500);
  }
};



module.exports = {
  sendMessage,
  getLastMessagesPerChat,
  getMessagesBetweenUsers,
  updateMessage,
  deleteMessage,
  deleteConversation,
  deleteMessageForUser,
};
