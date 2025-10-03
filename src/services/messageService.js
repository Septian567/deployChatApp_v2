const db = require("../models/db");

// Kirim pesan
const sendMessage = async ({
  fromUserId,
  toUserId,
  messageText,
  attachments = [],
}) => {
  // 🔹 Validasi: harus ada teks atau file
  const trimmedText = (messageText || "").trim();
  if (!trimmedText && (!attachments || attachments.length === 0)) {
    throw new Error("Pesan tidak boleh kosong. Harus ada teks atau file.");
  }

  const client = await db.connect();

  try {
    await client.query("BEGIN");

    // Simpan pesan utama
    const messageRes = await client.query(
      `INSERT INTO messages (from_user_id, to_user_id, message_text)
       VALUES ($1, $2, $3)
       RETURNING *`,
      [fromUserId, toUserId, trimmedText]
    );

    const message = messageRes.rows[0];

    // Tambahkan visibilitas pesan untuk kedua user
    await client.query(
      `INSERT INTO message_user_visibility (message_id, user_id) 
       VALUES ($1, $2), ($1, $3)`,
      [message.message_id, fromUserId, toUserId]
    );

    // Simpan attachments bila ada
    if (attachments && attachments.length > 0) {
      for (const attachment of attachments) {
        await client.query(
          `INSERT INTO message_attachments 
            (message_id, media_type, media_url, media_name, media_size)
           VALUES ($1, $2, $3, $4, $5)`,
          [
            message.message_id,
            attachment.mediaType,
            attachment.mediaUrl,
            attachment.mediaName,
            attachment.mediaSize,
          ]
        );
      }
    }

    // 🔹 Ambil ulang attachments dari DB supaya pasti konsisten
    const attachmentsRes = await client.query(
      `SELECT media_type, media_url, media_name, media_size
       FROM message_attachments
       WHERE message_id = $1`,
      [message.message_id]
    );

    await client.query("COMMIT");

    return {
      ...message,
      attachments: attachmentsRes.rows.map((a) => ({
        mediaType: a.media_type,
        mediaUrl: a.media_url,
        mediaName: a.media_name,
        mediaSize: a.media_size,
      })),
    };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
};


// Ambil semua pesan antara user dan kontak (2 arah)
const getMessagesBetween = async (userId, contactId) => {
  console.log("[DEBUG] getMessagesBetween called with:", { userId, contactId });

  const client = await db.connect();
  console.log("[DEBUG] Database client acquired");

  try {
    // Query pesan
    console.log("[DEBUG] Fetching messages...");
    const messagesRes = await client.query(
      `SELECT m.*, v.is_visible, v.hidden_at
       FROM messages m
       JOIN message_user_visibility v ON v.message_id = m.message_id
       WHERE
         ((m.from_user_id = $1 AND m.to_user_id = $2)
         OR (m.from_user_id = $2 AND m.to_user_id = $1))
         AND v.user_id = $1
         AND v.is_visible = true
       ORDER BY m.created_at ASC, m.message_id ASC`,
      [userId, contactId]
    );

    console.log("[DEBUG] Messages fetched:", messagesRes.rowCount);
    const messages = messagesRes.rows;

    if (messages.length === 0) {
      console.log("[DEBUG] No messages found, returning empty array");
      return [];
    }

    const messageIds = messages.map((msg) => msg.message_id);
    console.log("[DEBUG] Message IDs:", messageIds);

    // Query attachments
    console.log("[DEBUG] Fetching attachments...");
    const attachmentsRes = await client.query(
      `SELECT * FROM message_attachments WHERE message_id = ANY($1::uuid[])`,
      [messageIds]
    );

    console.log("[DEBUG] Attachments fetched:", attachmentsRes.rowCount);

    // Organize attachments by message_id
    const attachmentsMap = {};
    for (const attachment of attachmentsRes.rows) {
      if (!attachmentsMap[attachment.message_id]) {
        attachmentsMap[attachment.message_id] = [];
      }
      attachmentsMap[attachment.message_id].push({
        media_type: attachment.media_type,
        media_url: attachment.media_url,
        media_name: attachment.media_name,
        media_size: attachment.media_size,
      });
    }
    console.log("[DEBUG] Attachments organized by message ID");

    const result = messages.map((msg) => ({
      message_id: msg.message_id,
      from_user_id: msg.from_user_id,
      to_user_id: msg.to_user_id,
      message_text: msg.is_deleted
        ? "Pesan telah dihapus"
        : msg.message_text,
      is_deleted: msg.is_deleted,
      is_visible: msg.is_visible,
      hidden_at: msg.hidden_at,
      created_at: msg.created_at,
      read_at: msg.read_at,
      updated_at: msg.updated_at,
      attachments: attachmentsMap[msg.message_id] || [],
    }));

    console.log("[DEBUG] Returning messages:", result.length);
    return result;
  } catch (err) {
    console.error("[ERROR] getMessagesBetween failed:", err);
    throw err; // biarkan controller menangani
  } finally {
    client.release();
    console.log("[DEBUG] Database client released");
  }
};




const getMessageById = async (messageId) => {
  const client = await db.connect();

  try {
    const messageRes = await client.query(
      `SELECT * FROM messages WHERE message_id = $1`,
      [messageId]
    );

    if (messageRes.rows.length === 0) return null;
    const message = messageRes.rows[0];

    const attachmentsRes = await client.query(
      `SELECT media_type, media_url, media_name, media_size
       FROM message_attachments WHERE message_id = $1`,
      [messageId]
    );

    return {
      ...message,
      attachments: attachmentsRes.rows.map((a) => ({
        mediaType: a.media_type,
        mediaUrl: a.media_url,
        mediaName: a.media_name,
        mediaSize: a.media_size,
      })),
    };
  } finally {
    client.release();
  }
};


// Ambil pesan terakhir untuk semua kontak user
const getLastMessagePerChat = async (userId) => {
  const result = await db.query(
    `
    SELECT DISTINCT ON (chat_partner_id) *
    FROM (
      SELECT
        m.*,
        v.is_visible,
        v.hidden_at,
        CASE
          WHEN m.from_user_id = $1 THEN m.to_user_id
          ELSE m.from_user_id
        END AS chat_partner_id,
        -- 🔹 kalau message_text kosong, fallback ke jenis file
        COALESCE(
          NULLIF(TRIM(m.message_text), ''),
          CASE
            WHEN ma.media_type = 'image' THEN '[gambar]'
            WHEN ma.media_type = 'audio' OR ma.media_name ILIKE 'audio%' THEN '[audio]'
            WHEN ma.media_type = 'video' OR ma.media_name ILIKE 'video%' THEN '[video]'
            WHEN ma.media_type = 'file' THEN '[dokumen]'
            ELSE '[pesan]'
          END
        ) AS last_message_preview
      FROM messages m
      JOIN message_user_visibility v
        ON v.message_id = m.message_id
       AND v.user_id = $1
      LEFT JOIN LATERAL (
        SELECT media_type, media_name
        FROM message_attachments ma
        WHERE ma.message_id = m.message_id
        LIMIT 1
      ) ma ON true
      WHERE (m.from_user_id = $1 OR m.to_user_id = $1)
        AND v.is_visible = true
    ) sub
    ORDER BY chat_partner_id, created_at DESC, message_id DESC
    `,
    [userId]
  );

  return result.rows.map((msg) => ({
    message_id: msg.message_id,
    chat_partner_id: msg.chat_partner_id,
    from_user_id: msg.from_user_id,
    to_user_id: msg.to_user_id,
    message_text: msg.is_deleted
      ? "Pesan telah dihapus"
      : msg.last_message_preview,
    is_deleted: msg.is_deleted,
    is_visible: msg.is_visible,
    hidden_at: msg.hidden_at,
    created_at: msg.created_at,
    read_at: msg.read_at,
    updated_at: msg.updated_at,
  }));
};






// Tandai pesan sebagai sudah dibaca
const markMessageAsRead = async (messageId) => {
  const result = await db.query(
    `UPDATE messages
     SET read_at = NOW()
     WHERE message_id = $1
     RETURNING *`,
    [messageId]
  );
  return result.rows[0];
};

const updateMessageText = async (messageId, newText) => {
  const client = await db.connect();
  try {
    await client.query("BEGIN");

    // Update text pesan
    const messageRes = await client.query(
      `UPDATE messages
       SET message_text = $1, updated_at = NOW()
       WHERE message_id = $2
       RETURNING message_id, from_user_id, to_user_id, message_text, created_at, updated_at`,
      [newText, messageId]
    );

    const message = messageRes.rows[0];
    if (!message) throw new Error("Pesan tidak ditemukan");

    // Ambil attachment
    const attachmentRes = await client.query(
      `SELECT media_type, media_url, media_name, media_size
       FROM message_attachments
       WHERE message_id = $1`,
      [messageId]
    );

    await client.query("COMMIT");

    return {
      ...message,
      attachments: attachmentRes.rows.map((a) => ({
        mediaType: a.media_type,
        mediaUrl: a.media_url,
        mediaName: a.media_name,
        mediaSize: a.media_size,
      })),
    };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
};


const deleteMessage = async (messageId) => {
  const client = await db.connect();

  try {
    await client.query("BEGIN");

    // 🔹 Hapus semua attachment di DB
    await client.query(
      `DELETE FROM message_attachments WHERE message_id = $1`,
      [messageId]
    );

    // 🔹 Tandai pesan sebagai deleted
    const result = await client.query(
      `UPDATE messages 
       SET is_deleted = true, deleted_at = NOW() 
       WHERE message_id = $1 
       RETURNING *`,
      [messageId]
    );

    await client.query("COMMIT");
    return result.rows[0];
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
};


const deleteConversationBetween = async (fromUserId, toContactId) => {
  const result = await db.query(
    `SELECT message_id FROM messages WHERE (from_user_id = $1 AND to_user_id =$2) OR (from_user_id = $2 AND to_user_id = $1)`,
    [fromUserId, toContactId]
  );

  const messageIds = result.rows.map((row) => row.message_id);
  if (messageIds.length === 0) return [];

  await db.query(
    `UPDATE message_user_visibility SET is_visible = false, hidden_at = NOW() WHERE message_id = ANY($1) AND user_id = $2`,
    [messageIds, fromUserId]
  );

  return messageIds;
};

const deleteMessageForUser = async (userId, messageId) => {
  const client = await db.connect();

  try {
    await client.query("BEGIN");

    // 1️⃣ Update visibility
    const result = await client.query(
      `UPDATE message_user_visibility 
       SET is_visible = false, hidden_at = NOW() 
       WHERE message_id = $1 AND user_id = $2
       RETURNING *`,
      [messageId, userId]
    );

    if (result.rows.length === 0) {
      await client.query("ROLLBACK");
      return null; // Pesan tidak ditemukan atau sudah disembunyikan
    }

    // 2️⃣ Cek apakah semua user sudah sembunyikan pesan
    const visibilityCheck = await client.query(
      `SELECT COUNT(*) AS visible_count 
       FROM message_user_visibility 
       WHERE message_id = $1 AND is_visible = true`,
      [messageId]
    );

    const visibleCount = parseInt(visibilityCheck.rows[0].visible_count, 10);

    if (visibleCount === 0) {
      // Semua user sudah sembunyikan → hapus permanen
      await client.query(
        `DELETE FROM message_user_visibility WHERE message_id = $1`,
        [messageId]
      );
      await client.query(`DELETE FROM messages WHERE message_id = $1`, [
        messageId,
      ]);
    }

    // 3️⃣ Ambil pesan terakhir yang masih visible untuk user ini
    const lastMsgResult = await client.query(
      `SELECT m.*, v.is_visible, v.hidden_at,
              CASE WHEN m.from_user_id = $1 THEN m.to_user_id ELSE m.from_user_id END AS chat_partner_id
       FROM messages m
       JOIN message_user_visibility v
         ON v.message_id = m.message_id
        AND v.user_id = $1
       WHERE v.is_visible = true
       ORDER BY m.created_at DESC
       LIMIT 1`,
      [userId]
    );

    await client.query("COMMIT");

    const lastMessage = lastMsgResult.rows[0] || null;

    // Mapping agar konsisten dengan getLastMessagePerChat
    return lastMessage
      ? {
          message_id: lastMessage.message_id,
          chat_partner_id: lastMessage.chat_partner_id,
          from_user_id: lastMessage.from_user_id,
          to_user_id: lastMessage.to_user_id,
          message_text: lastMessage.is_deleted
            ? "Pesan telah dihapus"
            : lastMessage.message_text,
          is_deleted: lastMessage.is_deleted,
          is_visible: lastMessage.is_visible,
          hidden_at: lastMessage.hidden_at,
          created_at: lastMessage.created_at,
          read_at: lastMessage.read_at,
          updated_at: lastMessage.updated_at,
        }
      : null;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
};



module.exports = {
  sendMessage,
  getMessagesBetween,
  getLastMessagePerChat,
  markMessageAsRead,
  updateMessageText,
  deleteMessage,
  deleteConversationBetween,
  deleteMessageForUser,
  getMessageById,
};
