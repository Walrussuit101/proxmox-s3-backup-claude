import { S3Client, PutObjectCommand } from '@aws-sdk/client-s3';
import { readdir, readFile } from 'fs/promises';
import { join, basename } from 'path';
import { Logger } from './Logger';

/**
 * Configuration for AWS S3 access.
 */
export interface S3Config {
  /** AWS access key ID for authentication */
  accessKeyId: string;
  /** AWS secret access key for authentication */
  secretAccessKey: string;
  /** AWS region where the S3 bucket is located (e.g., "us-east-1") */
  region: string;
  /** Name of the S3 bucket to upload to */
  bucket: string;
}

/**
 * Uploads files to AWS S3 with automatic date-based folder organization.
 *
 * **Usage:**
 * ```typescript
 * const logger = new Logger('./logs');
 * await logger.initialize();
 * const uploader = new S3Uploader(logger); // Uses default ./tmp
 * // Or with custom directory for testing:
 * // const uploader = new S3Uploader(logger, './test-tmp');
 * const keys = await uploader.uploadAllFiles();
 * ```
 *
 * **Required Environment Variables:**
 * - `AWS_ACCESS_KEY_ID`: AWS access key
 * - `AWS_SECRET_ACCESS_KEY`: AWS secret key
 * - `AWS_REGION`: S3 bucket region (e.g., "us-east-1")
 * - `AWS_S3_BUCKET`: Target S3 bucket name
 *
 * **S3 Key Format:**
 * Files are uploaded with keys in the format: `YYYY/MM/DD/filename`
 * Example: `2025/12/11/backup-100.vma.zst`
 *
 * **Edge Cases:**
 * - Reads entire file into memory before upload (not suitable for very large files)
 * - Continues uploading remaining files even if individual uploads fail
 * - No automatic retry on transient network failures
 * - Does not delete local files after successful upload
 */
export class S3Uploader {
  private s3Client: S3Client;
  private bucket: string;
  private tmpDir: string;
  private logger: Logger;

  /**
   * Creates a new S3Uploader instance.
   *
   * **Throws immediately if required environment variables are missing.**
   *
   * @param logger - Logger instance for tracking upload operations
   * @param tmpDir - Optional custom temporary directory path (defaults to ../../tmp from compiled output)
   * @throws {Error} If required AWS environment variables are not set
   */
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
    this.tmpDir = tmpDir ?? join(__dirname, '..', '..', 'tmp');
  }

  /**
   * Loads and validates AWS S3 configuration from environment variables.
   *
   * **Validation:**
   * - Checks for presence of all required environment variables
   * - Does not validate credentials or bucket existence
   *
   * **Edge Cases:**
   * - Empty string values are treated as missing (falsy check)
   * - No validation of region format or bucket name format
   *
   * @returns Validated S3 configuration
   * @throws {Error} If any required environment variable is missing or empty
   */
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

  /**
   * Generates an S3 object key with date-based folder structure.
   * Format: YYYY/MM/DD/filename
   *
   * **Behavior:**
   * - Uses current date/time to determine folder structure
   * - Preserves original filename
   * - Creates a logical organization for backup files by date
   *
   * **Edge Cases:**
   * - Files uploaded at different times on the same day go to the same folder
   * - Files uploaded across midnight may go to different folders
   * - No deduplication: uploading same filename twice on same day will overwrite
   * - Filename is used as-is (no sanitization of special characters)
   *
   * @param fileName - Original filename to use in the S3 key
   * @returns S3 object key with date-based prefix
   */
  private generateS3Key(fileName: string): string {
    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, '0'); // +1 because months are 0-indexed
    const day = String(now.getDate()).padStart(2, '0');

    return `${year}/${month}/${day}/${fileName}`;
  }

  /**
   * Uploads a single file to S3 with date-based key organization.
   *
   * **Behavior:**
   * - Reads entire file into memory before upload
   * - Extracts filename from path using basename()
   * - Uploads to S3 with auto-generated date-based key
   * - Logs upload start and completion
   *
   * **Edge Cases:**
   * - Entire file is loaded into memory (not suitable for multi-GB files)
   * - Overwrites existing S3 object with same key without warning
   * - No progress reporting for large files
   * - No multipart upload (AWS SDK limit: max 5GB for single PutObject)
   * - No retry on transient failures
   * - Does not set Content-Type or other metadata
   * - Does not delete local file after successful upload
   *
   * @param filePath - Absolute path to the file to upload
   * @returns S3 object key where the file was uploaded
   * @throws {Error} If file read fails or S3 upload fails
   */
  async uploadFile(filePath: string): Promise<string> {
    const fileName = basename(filePath);
    const key = this.generateS3Key(fileName);

    this.logger.info('Uploading file to S3', { fileName, bucket: this.bucket, key });

    try {
      // Read entire file into memory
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

  /**
   * Uploads all files from the tmp directory to S3.
   *
   * **Behavior:**
   * - Scans tmp directory once, then uploads each file sequentially
   * - Continues uploading remaining files even if individual uploads fail
   * - Only returns successfully uploaded S3 keys
   * - Logs errors for failed uploads but doesn't throw
   *
   * **Edge Cases:**
   * - If readdir() fails, the entire operation fails (no partial results)
   * - Files added to tmp directory during upload will not be included
   * - Uploads happen sequentially (no parallelization)
   * - Returns empty array if tmp directory is empty
   * - Subdirectories in the listing will cause upload failures (logged, not thrown)
   * - Does not recursively scan subdirectories
   * - Does not filter by file type or extension
   *
   * @returns Array of S3 object keys for successfully uploaded files
   * @throws {Error} Only if reading the tmp directory fails; individual upload failures are logged
   */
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
          // Log error but continue with remaining files
          this.logger.error('File upload failed', { fileName: file, error: String(error) });
        }
      }

      return uploadedKeys;
    } catch (error) {
      throw new Error(`Failed to read tmp directory: ${error}`);
    }
  }
}
