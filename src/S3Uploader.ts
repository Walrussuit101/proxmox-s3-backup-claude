import { S3Client, PutObjectCommand } from '@aws-sdk/client-s3';
import { readdir, readFile } from 'fs/promises';
import { join, basename } from 'path';

export interface S3Config {
  accessKeyId: string;
  secretAccessKey: string;
  region: string;
  bucket: string;
}

export class S3Uploader {
  private s3Client: S3Client;
  private bucket: string;
  private tmpDir: string;

  constructor(tmpDir?: string) {
    const config = this.loadConfig();

    this.s3Client = new S3Client({
      region: config.region,
      credentials: {
        accessKeyId: config.accessKeyId,
        secretAccessKey: config.secretAccessKey,
      },
    });

    this.bucket = config.bucket;
    this.tmpDir = tmpDir || join(__dirname, '..', 'tmp');
  }

  private loadConfig(): S3Config {
    const accessKeyId = process.env.AWS_ACCESS_KEY_ID;
    const secretAccessKey = process.env.AWS_SECRET_ACCESS_KEY;
    const region = process.env.AWS_REGION;
    const bucket = process.env.AWS_S3_BUCKET;

    if (!accessKeyId || !secretAccessKey || !region || !bucket) {
      throw new Error(
        'Missing required AWS environment variables. Please check your .env file.'
      );
    }

    return {
      accessKeyId,
      secretAccessKey,
      region,
      bucket,
    };
  }

  private generateS3Key(fileName: string): string {
    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');

    return `${year}/${month}/${day}/${fileName}`;
  }

  async uploadFile(filePath: string): Promise<string> {
    const fileName = basename(filePath);
    const key = this.generateS3Key(fileName);

    console.log(`Uploading ${fileName} to s3://${this.bucket}/${key}...`);

    try {
      const fileContent = await readFile(filePath);

      const command = new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: fileContent,
      });

      await this.s3Client.send(command);
      console.log(`Successfully uploaded ${fileName} to S3`);

      return key;
    } catch (error) {
      throw new Error(`Failed to upload ${fileName}: ${error}`);
    }
  }

  async uploadAllFiles(): Promise<string[]> {
    console.log(`Scanning ${this.tmpDir} for files...`);

    try {
      const files = await readdir(this.tmpDir);
      const uploadedKeys: string[] = [];

      console.log(`Found ${files.length} files to upload`);

      for (const file of files) {
        const filePath = join(this.tmpDir, file);

        try {
          const key = await this.uploadFile(filePath);
          uploadedKeys.push(key);
        } catch (error) {
          console.error(`Error uploading ${file}:`, error);
        }
      }

      return uploadedKeys;
    } catch (error) {
      throw new Error(`Failed to read tmp directory: ${error}`);
    }
  }
}
