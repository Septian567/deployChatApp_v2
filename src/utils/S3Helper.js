// utils/s3Helper.js
function getS3KeyFromUrl(mediaUrl) {
  try {
    const url = new URL(mediaUrl);
    let key = url.pathname.startsWith("/")
      ? url.pathname.slice(1)
      : url.pathname;
    return decodeURIComponent(key);
  } catch (err) {
    console.error("Gagal parsing S3 key:", err);
    return null;
  }
}

module.exports = { getS3KeyFromUrl };
