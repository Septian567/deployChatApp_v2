const {
  S3Client,
  PutObjectCommand,
  DeleteObjectCommand,
} = require("@aws-sdk/client-s3");

const s3 = new S3Client({
  region: process.env.AWS_REGION,
});

const uploadToS3 = async ({ buffer, filename, contentType, folder }) => {
  const key = `${folder}/${filename}`;

  const command = new PutObjectCommand({
    Bucket: process.env.S3_BUCKET_NAME,
    Key: key,
    Body: buffer,
    ContentType: contentType,
  });

  await s3.send(command);

  return `https://${process.env.S3_BUCKET_NAME}.s3.${process.env.AWS_REGION}.amazonaws.com/${key}`;
};

const deleteFromS3 = async ({ key }) => {
  console.log("🔹 [S3] Akan hapus:", key);

  const command = new DeleteObjectCommand({
    Bucket: process.env.S3_BUCKET_NAME,
    Key: key,
  });

  const res = await s3.send(command);

  console.log("✅ [S3] Response delete:", res);

  return res;
};

module.exports = { uploadToS3, deleteFromS3 };
