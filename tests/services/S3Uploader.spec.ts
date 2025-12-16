import { it, describe, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert';
import { S3Uploader } from '../../src/services/S3Uploader';
import { existsSync, rmSync, mkdirSync, writeFileSync } from 'fs';
import { join } from 'path';

describe('S3Uploader', () => {
  let uploader: S3Uploader;
  let mockLogger: any;
  let loggerInfoMock: any;
  let loggerErrorMock: any;
  let loggerWarnMock: any;
  const testTmpDir = join(__dirname, '..', '..', 'test-tmp');

  // Store original environment variables
  const originalEnv = {
    AWS_ACCESS_KEY_ID: process.env.AWS_ACCESS_KEY_ID,
    AWS_SECRET_ACCESS_KEY: process.env.AWS_SECRET_ACCESS_KEY,
    AWS_REGION: process.env.AWS_REGION,
    AWS_S3_BUCKET: process.env.AWS_S3_BUCKET,
  };

  // Mocks for AWS SDK
  let s3SendMock: any;

  beforeEach(async () => {
    // Set up test environment variables
    process.env.AWS_ACCESS_KEY_ID = 'test-access-key-id';
    process.env.AWS_SECRET_ACCESS_KEY = 'test-secret-access-key';
    process.env.AWS_REGION = 'us-east-1';
    process.env.AWS_S3_BUCKET = 'test-bucket';

    // Clean up test directory
    if (existsSync(testTmpDir)) {
      rmSync(testTmpDir, { recursive: true, force: true });
    }

    // Create test directory
    mkdirSync(testTmpDir, { recursive: true });

    // Create mock logger
    mockLogger = {
      info: () => {},
      error: () => {},
      warn: () => {},
      initialize: async () => {},
      close: async () => {},
    };

    // Mock logger methods
    loggerInfoMock = mock.method(mockLogger, 'info');
    loggerErrorMock = mock.method(mockLogger, 'error');
    loggerWarnMock = mock.method(mockLogger, 'warn');

    // Mock AWS SDK S3Client.send method
    const { S3Client } = await import('@aws-sdk/client-s3');
    s3SendMock = mock.method(S3Client.prototype, 'send', async () => {
      return { $metadata: { httpStatusCode: 200 } };
    });
  });

  afterEach(async () => {
    // Restore mocks
    if (loggerInfoMock) {
      loggerInfoMock.mock.restore();
    }
    if (loggerErrorMock) {
      loggerErrorMock.mock.restore();
    }
    if (loggerWarnMock) {
      loggerWarnMock.mock.restore();
    }
    if (s3SendMock) {
      s3SendMock.mock.restore();
    }

    // Restore environment variables
    process.env.AWS_ACCESS_KEY_ID = originalEnv.AWS_ACCESS_KEY_ID;
    process.env.AWS_SECRET_ACCESS_KEY = originalEnv.AWS_SECRET_ACCESS_KEY;
    process.env.AWS_REGION = originalEnv.AWS_REGION;
    process.env.AWS_S3_BUCKET = originalEnv.AWS_S3_BUCKET;

    // Clean up test directory
    if (existsSync(testTmpDir)) {
      rmSync(testTmpDir, { recursive: true, force: true });
    }
  });

  describe('constructor', () => {
    it('should create an S3Uploader instance with valid environment variables', () => {
      uploader = new S3Uploader(mockLogger, testTmpDir);
      assert.ok(uploader instanceof S3Uploader);
    });

    it('should use custom tmpDir when provided', () => {
      uploader = new S3Uploader(mockLogger, testTmpDir);
      assert.ok(uploader);
    });

    it('should throw error when AWS_ACCESS_KEY_ID is missing', () => {
      delete process.env.AWS_ACCESS_KEY_ID;

      assert.throws(
        () => new S3Uploader(mockLogger, testTmpDir),
        {
          message: /Missing required AWS environment variables/
        }
      );
    });

    it('should throw error when AWS_SECRET_ACCESS_KEY is missing', () => {
      delete process.env.AWS_SECRET_ACCESS_KEY;

      assert.throws(
        () => new S3Uploader(mockLogger, testTmpDir),
        {
          message: /Missing required AWS environment variables/
        }
      );
    });

    it('should throw error when AWS_REGION is missing', () => {
      delete process.env.AWS_REGION;

      assert.throws(
        () => new S3Uploader(mockLogger, testTmpDir),
        {
          message: /Missing required AWS environment variables/
        }
      );
    });

    it('should throw error when AWS_S3_BUCKET is missing', () => {
      delete process.env.AWS_S3_BUCKET;

      assert.throws(
        () => new S3Uploader(mockLogger, testTmpDir),
        {
          message: /Missing required AWS environment variables/
        }
      );
    });

    it('should throw error when environment variables are empty strings', () => {
      process.env.AWS_ACCESS_KEY_ID = '';

      assert.throws(
        () => new S3Uploader(mockLogger, testTmpDir),
        {
          message: /Missing required AWS environment variables/
        }
      );
    });
  });

  describe('uploadFile', () => {
    beforeEach(() => {
      uploader = new S3Uploader(mockLogger, testTmpDir);
    });

    it('should upload a file successfully', async () => {
      const testFileName = 'test-backup.vma.zst';
      const testFilePath = join(testTmpDir, testFileName);
      const testContent = 'test file content';

      writeFileSync(testFilePath, testContent);

      const key = await uploader.uploadFile(testFilePath);

      // Verify the key format: YYYY/MM/DD/filename
      assert.ok(key.match(/^\d{4}\/\d{2}\/\d{2}\/.+$/), `Key ${key} does not match expected format`);
      assert.ok(key.endsWith(testFileName));

      // Verify S3 send was called
      assert.strictEqual(s3SendMock.mock.calls.length, 1);
    });

    it('should upload file with correct S3 key format', async () => {
      const testFileName = 'backup-100.vma.zst';
      const testFilePath = join(testTmpDir, testFileName);

      writeFileSync(testFilePath, 'content');

      const key = await uploader.uploadFile(testFilePath);

      // Extract date parts from key
      const parts = key.split('/');
      assert.strictEqual(parts.length, 4);

      const year = parseInt(parts[0]);
      const month = parseInt(parts[1]);
      const day = parseInt(parts[2]);
      const fileName = parts[3];

      // Verify date components are valid
      assert.ok(year >= 2025 && year <= 2100);
      assert.ok(month >= 1 && month <= 12);
      assert.ok(day >= 1 && day <= 31);
      assert.strictEqual(fileName, testFileName);
    });

    it('should use current date for S3 key', async () => {
      const testFilePath = join(testTmpDir, 'test.txt');
      writeFileSync(testFilePath, 'content');

      const now = new Date();
      const expectedYear = now.getFullYear();
      const expectedMonth = String(now.getMonth() + 1).padStart(2, '0');
      const expectedDay = String(now.getDate()).padStart(2, '0');

      const key = await uploader.uploadFile(testFilePath);

      assert.ok(key.startsWith(`${expectedYear}/${expectedMonth}/${expectedDay}/`));
    });

    it('should throw error when file does not exist', async () => {
      const nonExistentPath = join(testTmpDir, 'non-existent.txt');

      await assert.rejects(
        async () => await uploader.uploadFile(nonExistentPath),
        {
          message: /Failed to upload/
        }
      );
    });

    it('should throw error when S3 upload fails', async () => {
      // Override the mock to simulate S3 failure
      s3SendMock.mock.restore();
      const { S3Client } = await import('@aws-sdk/client-s3');
      s3SendMock = mock.method(S3Client.prototype, 'send', async () => {
        throw new Error('S3 upload error');
      });

      const testFilePath = join(testTmpDir, 'test.txt');
      writeFileSync(testFilePath, 'content');

      await assert.rejects(
        async () => await uploader.uploadFile(testFilePath),
        {
          message: /Failed to upload.*test\.txt/
        }
      );
    });

    it('should preserve filename with special characters', async () => {
      const testFileName = 'backup-vm_100-2025.vma.zst';
      const testFilePath = join(testTmpDir, testFileName);

      writeFileSync(testFilePath, 'content');

      const key = await uploader.uploadFile(testFilePath);

      assert.ok(key.endsWith(testFileName));
    });

    it('should handle files with multiple extensions', async () => {
      const testFileName = 'backup.tar.gz.zst';
      const testFilePath = join(testTmpDir, testFileName);

      writeFileSync(testFilePath, 'content');

      const key = await uploader.uploadFile(testFilePath);

      assert.ok(key.endsWith(testFileName));
    });
  });

  describe('uploadAllFiles', () => {
    beforeEach(() => {
      uploader = new S3Uploader(mockLogger, testTmpDir);
    });

    it('should upload all files in directory', async () => {
      // Create test files
      writeFileSync(join(testTmpDir, 'file1.txt'), 'content1');
      writeFileSync(join(testTmpDir, 'file2.txt'), 'content2');
      writeFileSync(join(testTmpDir, 'file3.txt'), 'content3');

      const keys = await uploader.uploadAllFiles();

      assert.strictEqual(keys.length, 3);
      assert.ok(keys.every(key => key.match(/^\d{4}\/\d{2}\/\d{2}\/.+$/)));
      assert.strictEqual(s3SendMock.mock.calls.length, 3);
    });

    it('should return empty array when directory is empty', async () => {
      const keys = await uploader.uploadAllFiles();

      assert.strictEqual(keys.length, 0);
      assert.strictEqual(s3SendMock.mock.calls.length, 0);
    });

    it('should continue uploading when individual file upload fails', async () => {
      // Create test files
      writeFileSync(join(testTmpDir, 'file1.txt'), 'content1');
      writeFileSync(join(testTmpDir, 'file2.txt'), 'content2');
      writeFileSync(join(testTmpDir, 'file3.txt'), 'content3');

      // Mock S3 to fail on second call
      s3SendMock.mock.restore();
      const { S3Client } = await import('@aws-sdk/client-s3');
      let callCount = 0;
      s3SendMock = mock.method(S3Client.prototype, 'send', async () => {
        callCount++;
        if (callCount === 2) {
          throw new Error('S3 upload error');
        }
        return { $metadata: { httpStatusCode: 200 } };
      });

      const keys = await uploader.uploadAllFiles();

      // Should successfully upload 2 out of 3 files
      assert.strictEqual(keys.length, 2);
      assert.strictEqual(s3SendMock.mock.calls.length, 3);
    });

    it('should throw error when reading directory fails', async () => {
      // Use a non-existent directory
      const badUploader = new S3Uploader(mockLogger, '/non-existent-directory');

      await assert.rejects(
        async () => await badUploader.uploadAllFiles(),
        {
          message: /Failed to read tmp directory/
        }
      );
    });

    it('should handle mixed file types', async () => {
      writeFileSync(join(testTmpDir, 'backup.vma.zst'), 'backup data');
      writeFileSync(join(testTmpDir, 'log.txt'), 'log data');
      writeFileSync(join(testTmpDir, 'data.json'), '{"test": true}');

      const keys = await uploader.uploadAllFiles();

      assert.strictEqual(keys.length, 3);
      assert.ok(keys.some(key => key.includes('backup.vma.zst')));
      assert.ok(keys.some(key => key.includes('log.txt')));
      assert.ok(keys.some(key => key.includes('data.json')));
    });

    it('should upload files sequentially', async () => {
      writeFileSync(join(testTmpDir, 'file1.txt'), 'content1');
      writeFileSync(join(testTmpDir, 'file2.txt'), 'content2');

      const uploadTimes: number[] = [];
      s3SendMock.mock.restore();
      const { S3Client } = await import('@aws-sdk/client-s3');
      s3SendMock = mock.method(S3Client.prototype, 'send', async () => {
        uploadTimes.push(Date.now());
        // Add a small delay to ensure sequential execution
        await new Promise(resolve => setTimeout(resolve, 10));
        return { $metadata: { httpStatusCode: 200 } };
      });

      await uploader.uploadAllFiles();

      // Verify that uploads happened sequentially (second started after first)
      assert.ok(uploadTimes[1] >= uploadTimes[0] + 10);
    });

    it('should handle directory with single file', async () => {
      writeFileSync(join(testTmpDir, 'single-file.txt'), 'content');

      const keys = await uploader.uploadAllFiles();

      assert.strictEqual(keys.length, 1);
      assert.ok(keys[0].endsWith('single-file.txt'));
    });
  });

  describe('edge cases', () => {
    beforeEach(() => {
      uploader = new S3Uploader(mockLogger, testTmpDir);
    });

    it('should handle file with very long name', async () => {
      const longFileName = 'a'.repeat(200) + '.txt';
      const testFilePath = join(testTmpDir, longFileName);

      writeFileSync(testFilePath, 'content');

      const key = await uploader.uploadFile(testFilePath);

      assert.ok(key.endsWith(longFileName));
    });

    it('should handle empty file', async () => {
      const testFilePath = join(testTmpDir, 'empty.txt');
      writeFileSync(testFilePath, '');

      const key = await uploader.uploadFile(testFilePath);

      assert.ok(key.endsWith('empty.txt'));
      assert.strictEqual(s3SendMock.mock.calls.length, 1);
    });

    it('should handle binary file content', async () => {
      const testFilePath = join(testTmpDir, 'binary.bin');
      const binaryContent = Buffer.from([0x00, 0x01, 0x02, 0xFF, 0xFE, 0xFD]);
      writeFileSync(testFilePath, binaryContent);

      const key = await uploader.uploadFile(testFilePath);

      assert.ok(key.endsWith('binary.bin'));
      assert.strictEqual(s3SendMock.mock.calls.length, 1);
    });

    it('should handle files with dots in name', async () => {
      const testFileName = 'my.backup.file.v1.0.txt';
      const testFilePath = join(testTmpDir, testFileName);

      writeFileSync(testFilePath, 'content');

      const key = await uploader.uploadFile(testFilePath);

      assert.ok(key.endsWith(testFileName));
    });

    it('should handle filename with spaces', async () => {
      const testFileName = 'my backup file.txt';
      const testFilePath = join(testTmpDir, testFileName);

      writeFileSync(testFilePath, 'content');

      const key = await uploader.uploadFile(testFilePath);

      assert.ok(key.endsWith(testFileName));
    });

    it('should generate different keys for same filename at different times', async () => {
      const testFilePath = join(testTmpDir, 'test.txt');
      writeFileSync(testFilePath, 'content');

      const key1 = await uploader.uploadFile(testFilePath);

      // Mock Date to return a different date
      const originalDate = Date;
      const mockDate = new Date('2026-05-15T12:00:00Z');
      // @ts-ignore
      global.Date = class extends Date {
        constructor() {
          super();
          return mockDate;
        }
      };

      uploader = new S3Uploader(mockLogger, testTmpDir);
      const key2 = await uploader.uploadFile(testFilePath);

      // Restore original Date
      global.Date = originalDate;

      // Keys should have different date prefixes
      assert.notStrictEqual(key1.split('/').slice(0, 3).join('/'),
                           key2.split('/').slice(0, 3).join('/'));
    });

    it('should pad month and day with leading zeros', async () => {
      const testFilePath = join(testTmpDir, 'test.txt');
      writeFileSync(testFilePath, 'content');

      // Mock Date to return a date with single-digit month and day
      const originalDate = Date;
      const mockDate = new Date('2025-01-05T12:00:00Z');
      // @ts-ignore
      global.Date = class extends Date {
        constructor() {
          super();
          return mockDate;
        }
        static now() {
          return mockDate.getTime();
        }
      };

      uploader = new S3Uploader(mockLogger, testTmpDir);
      const key = await uploader.uploadFile(testFilePath);

      // Restore original Date
      global.Date = originalDate;

      // Verify padding
      assert.ok(key.startsWith('2025/01/05/'), `Key ${key} does not have properly padded date`);
    });
  });

  describe('logging integration', () => {
    beforeEach(() => {
      uploader = new S3Uploader(mockLogger, testTmpDir);
    });

    it('should log upload start and completion', async () => {
      const testFilePath = join(testTmpDir, 'test.txt');
      writeFileSync(testFilePath, 'content');

      await uploader.uploadFile(testFilePath);

      // Verify logger.info was called for upload start and completion
      assert.ok(loggerInfoMock.mock.calls.length >= 2);

      // Verify upload start log
      const uploadStartCall = loggerInfoMock.mock.calls.find((call: any) =>
        call.arguments[0] === 'Uploading file to S3'
      );
      assert.ok(uploadStartCall);

      // Verify upload completion log
      const uploadCompleteCall = loggerInfoMock.mock.calls.find((call: any) =>
        call.arguments[0] === 'S3 upload completed'
      );
      assert.ok(uploadCompleteCall);
    });

    it('should log errors for failed uploads', async () => {
      writeFileSync(join(testTmpDir, 'file1.txt'), 'content1');

      // Mock S3 to fail
      s3SendMock.mock.restore();
      const { S3Client } = await import('@aws-sdk/client-s3');
      s3SendMock = mock.method(S3Client.prototype, 'send', async () => {
        throw new Error('Network error');
      });

      const keys = await uploader.uploadAllFiles();

      assert.strictEqual(keys.length, 0);

      // Verify logger.error was called for the failed upload
      assert.ok(loggerErrorMock.mock.calls.length > 0);
      const errorCall = loggerErrorMock.mock.calls.find((call: any) =>
        call.arguments[0] === 'File upload failed'
      );
      assert.ok(errorCall);
    });

    it('should log file count when scanning directory', async () => {
      writeFileSync(join(testTmpDir, 'file1.txt'), 'content1');
      writeFileSync(join(testTmpDir, 'file2.txt'), 'content2');

      await uploader.uploadAllFiles();

      // Verify logger.info was called with file count information
      const fileCountCall = loggerInfoMock.mock.calls.find((call: any) =>
        call.arguments[0] === 'Local files discovered'
      );
      assert.ok(fileCountCall);
      assert.strictEqual(fileCountCall.arguments[1].fileCount, 2);
    });
  });
});
