const { S3Client, DeleteObjectCommand } = require("@aws-sdk/client-s3");

const s3 = new S3Client({
  region: process.env.AWS_REGION,
});

const deleteFromS3 = async ({ filename, folder }) => {
  const key = `${folder}/${filename}`;

  const command = new DeleteObjectCommand({
    Bucket: process.env.S3_BUCKET_NAME,
    Key: key,
  });

  await s3.send(command);

  return `Deleted: ${key}`;
};

module.exports = { deleteFromS3 };
