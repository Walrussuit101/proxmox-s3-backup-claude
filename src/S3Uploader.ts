import { S3Client, PutObjectCommand } from '@aws-sdk/client-s3';
import { readdir, readFile } from 'fs/promises';
import { join, basename } from 'path';
import { Logger } from './Logger';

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
  private logger: Logger;

  constructor(logger: Logger, tmpDir?: string) {
    this.logger = logger;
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

    this.logger.info('Uploading file to S3', { fileName, bucket: this.bucket, key });

    try {
      const fileContent = await readFile(filePath);

      const command = new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: fileContent,
      });

      await this.s3Client.send(command);
      this.logger.info('S3 upload completed', { fileName, key });

      return key;
    } catch (error) {
      throw new Error(`Failed to upload ${fileName}: ${error}`);
    }
  }

  async uploadAllFiles(): Promise<string[]> {
    this.logger.info('Scanning directory for files', { directory: this.tmpDir });

    try {
      const files = await readdir(this.tmpDir);
      const uploadedKeys: string[] = [];

      this.logger.info('Local files discovered', { fileCount: files.length });

      for (const file of files) {
        const filePath = join(this.tmpDir, file);

        try {
          const key = await this.uploadFile(filePath);
          uploadedKeys.push(key);
        } catch (error) {
          this.logger.error('File upload failed', { fileName: file, error: String(error) });
        }
      }

      return uploadedKeys;
    } catch (error) {
      throw new Error(`Failed to read tmp directory: ${error}`);
    }
  }
}
