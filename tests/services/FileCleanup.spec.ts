import { it, describe, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert';
import { FileCleanup } from '../../src/services/FileCleanup';
import { ProxmoxConfig } from '../../src/services/ProxmoxDownloader';
import { existsSync, rmSync, mkdirSync, writeFileSync } from 'fs';
import { join } from 'path';
import childProcess from 'node:child_process';
import fsPromises from 'fs/promises';

describe('FileCleanup', () => {
  let cleanup: FileCleanup;
  let mockLogger: any;
  let loggerInfoMock: any;
  let loggerErrorMock: any;
  let loggerWarnMock: any;
  const testTmpDir = join(__dirname, '..', '..', 'test-tmp-cleanup');
  const testConfig: ProxmoxConfig = {
    host: 'test-host.example.com',
    user: 'test-user',
    remotePath: '/var/lib/vz/dump',
  };

  // Store original environment variable
  const originalEnv = {
    SSHPASS: process.env.SSHPASS,
  };

  // Mock for execSync
  let execSyncMock: any;
  let unlinkMock: any;

  beforeEach(() => {
    // Set up test environment variables
    process.env.SSHPASS = 'test-password';

    // Clean up test directory
    if (existsSync(testTmpDir)) {
      rmSync(testTmpDir, { recursive: true, force: true });
    }

    // Create test directory and files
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

    // Mock execSync
    execSyncMock = mock.method(childProcess, 'execSync', () => {
      return Buffer.from('');
    });

    // Mock unlink
    unlinkMock = mock.method(fsPromises, 'unlink', async () => {
      return Promise.resolve();
    });
  });

  afterEach(() => {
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
    if (execSyncMock) {
      execSyncMock.mock.restore();
    }
    if (unlinkMock) {
      unlinkMock.mock.restore();
    }

    // Restore environment variable
    process.env.SSHPASS = originalEnv.SSHPASS;

    // Clean up test directory
    if (existsSync(testTmpDir)) {
      rmSync(testTmpDir, { recursive: true, force: true });
    }
  });

  describe('constructor', () => {
    it('should create a FileCleanup instance with valid config', () => {
      cleanup = new FileCleanup(mockLogger, testConfig);
      assert.ok(cleanup instanceof FileCleanup);
    });

    it('should accept ProxmoxConfig object', () => {
      const config: ProxmoxConfig = {
        host: 'custom-host.com',
        user: 'custom-user',
        remotePath: '/custom/path',
      };

      cleanup = new FileCleanup(mockLogger, config);
      assert.ok(cleanup instanceof FileCleanup);
    });
  });

  describe('deleteLocalFile', () => {
    beforeEach(() => {
      cleanup = new FileCleanup(mockLogger, testConfig);
    });

    it('should delete local file successfully', async () => {
      const testFile = join(testTmpDir, 'test-file.vma.zst');

      await cleanup.deleteLocalFile(testFile);

      assert.strictEqual(unlinkMock.mock.calls.length, 1);
      assert.strictEqual(unlinkMock.mock.calls[0].arguments[0], testFile);
    });

    it('should log successful deletion', async () => {
      const testFile = join(testTmpDir, 'test-file.vma.zst');

      await cleanup.deleteLocalFile(testFile);

      const logCall = loggerInfoMock.mock.calls.find((call: any) =>
        call.arguments[0] === 'Local file deleted'
      );
      assert.ok(logCall);
      assert.strictEqual(logCall.arguments[1].filePath, testFile);
    });

    it('should throw error when file deletion fails', async () => {
      unlinkMock.mock.restore();
      unlinkMock = mock.method(fsPromises, 'unlink', async () => {
        throw new Error('ENOENT: no such file or directory');
      });

      const testFile = join(testTmpDir, 'non-existent.vma.zst');

      await assert.rejects(
        async () => await cleanup.deleteLocalFile(testFile),
        {
          message: /Failed to delete local file/
        }
      );
    });

    it('should handle files with spaces in path', async () => {
      const testFile = join(testTmpDir, 'file with spaces.vma.zst');

      await cleanup.deleteLocalFile(testFile);

      assert.strictEqual(unlinkMock.mock.calls[0].arguments[0], testFile);
    });

    it('should throw error on permission denied', async () => {
      unlinkMock.mock.restore();
      unlinkMock = mock.method(fsPromises, 'unlink', async () => {
        throw new Error('EACCES: permission denied');
      });

      const testFile = join(testTmpDir, 'protected.vma.zst');

      await assert.rejects(
        async () => await cleanup.deleteLocalFile(testFile),
        {
          message: /Failed to delete local file/
        }
      );
    });
  });

  describe('deleteRemoteFile', () => {
    beforeEach(() => {
      cleanup = new FileCleanup(mockLogger, testConfig);
    });

    it('should delete remote file successfully', async () => {
      await cleanup.deleteRemoteFile('test-file.vma.zst');

      assert.strictEqual(execSyncMock.mock.calls.length, 1);
      const command = execSyncMock.mock.calls[0].arguments[0];
      assert.ok(command.includes('sshpass -e ssh'));
      assert.ok(command.includes('test-user@test-host.example.com'));
      assert.ok(command.includes('rm /var/lib/vz/dump/test-file.vma.zst'));
    });

    it('should log successful deletion', async () => {
      await cleanup.deleteRemoteFile('test-file.vma.zst');

      const logCall = loggerInfoMock.mock.calls.find((call: any) =>
        call.arguments[0] === 'Remote file deleted'
      );
      assert.ok(logCall);
      assert.strictEqual(logCall.arguments[1].fileName, 'test-file.vma.zst');
    });

    it('should throw error when SSH command fails', async () => {
      execSyncMock.mock.restore();
      execSyncMock = mock.method(childProcess, 'execSync', () => {
        throw new Error('SSH connection failed');
      });

      await assert.rejects(
        async () => await cleanup.deleteRemoteFile('test-file.vma.zst'),
        {
          message: /Failed to delete remote file/
        }
      );
    });

    it('should build correct command with custom config', async () => {
      const customConfig: ProxmoxConfig = {
        host: 'custom.example.com',
        user: 'admin',
        remotePath: '/mnt/backups',
      };
      cleanup = new FileCleanup(mockLogger, customConfig);

      await cleanup.deleteRemoteFile('backup.vma.zst');

      const command = execSyncMock.mock.calls[0].arguments[0];
      assert.ok(command.includes('admin@custom.example.com'));
      assert.ok(command.includes('rm /mnt/backups/backup.vma.zst'));
    });

    it('should handle filenames with special characters', async () => {
      await cleanup.deleteRemoteFile('backup_vm-100.vma.zst');

      const command = execSyncMock.mock.calls[0].arguments[0];
      assert.ok(command.includes('backup_vm-100.vma.zst'));
    });

    it('should throw error when file does not exist on remote', async () => {
      execSyncMock.mock.restore();
      execSyncMock = mock.method(childProcess, 'execSync', () => {
        throw new Error('rm: cannot remove: No such file or directory');
      });

      await assert.rejects(
        async () => await cleanup.deleteRemoteFile('non-existent.vma.zst'),
        {
          message: /Failed to delete remote file/
        }
      );
    });
  });

  describe('cleanupFiles', () => {
    beforeEach(() => {
      cleanup = new FileCleanup(mockLogger, testConfig);
    });

    it('should cleanup files that were successfully uploaded', async () => {
      const localFiles = [
        join(testTmpDir, 'file1.vma.zst'),
        join(testTmpDir, 'file2.vma.zst'),
        join(testTmpDir, 'file3.vma.zst'),
      ];
      const uploadedKeys = [
        '2025/12/16/file1.vma.zst',
        '2025/12/16/file2.vma.zst',
        '2025/12/16/file3.vma.zst',
      ];

      await cleanup.cleanupFiles(localFiles, uploadedKeys);

      // Should delete 3 local files
      assert.strictEqual(unlinkMock.mock.calls.length, 3);
      // Should delete 3 remote files
      const sshCalls = execSyncMock.mock.calls.filter((call: any) =>
        call.arguments[0].includes('ssh')
      );
      assert.strictEqual(sshCalls.length, 3);
    });

    it('should skip files that were not uploaded', async () => {
      const localFiles = [
        join(testTmpDir, 'file1.vma.zst'),
        join(testTmpDir, 'file2.vma.zst'),
        join(testTmpDir, 'file3.vma.zst'),
      ];
      const uploadedKeys = [
        '2025/12/16/file1.vma.zst',
        // file2 not uploaded
        '2025/12/16/file3.vma.zst',
      ];

      await cleanup.cleanupFiles(localFiles, uploadedKeys);

      // Should delete only 2 local files
      assert.strictEqual(unlinkMock.mock.calls.length, 2);
      // Should delete only 2 remote files
      const sshCalls = execSyncMock.mock.calls.filter((call: any) =>
        call.arguments[0].includes('ssh')
      );
      assert.strictEqual(sshCalls.length, 2);
    });

    it('should log warning for skipped files', async () => {
      const localFiles = [
        join(testTmpDir, 'file1.vma.zst'),
        join(testTmpDir, 'file2.vma.zst'),
      ];
      const uploadedKeys = [
        '2025/12/16/file1.vma.zst',
        // file2 not uploaded
      ];

      await cleanup.cleanupFiles(localFiles, uploadedKeys);

      const warnCall = loggerWarnMock.mock.calls.find((call: any) =>
        call.arguments[0] === 'Skipping cleanup for file (not uploaded to S3)'
      );
      assert.ok(warnCall);
      assert.strictEqual(warnCall.arguments[1].fileName, 'file2.vma.zst');
    });

    it('should log cleanup start with file counts', async () => {
      const localFiles = [
        join(testTmpDir, 'file1.vma.zst'),
        join(testTmpDir, 'file2.vma.zst'),
      ];
      const uploadedKeys = [
        '2025/12/16/file1.vma.zst',
        '2025/12/16/file2.vma.zst',
      ];

      await cleanup.cleanupFiles(localFiles, uploadedKeys);

      const startCall = loggerInfoMock.mock.calls.find((call: any) =>
        call.arguments[0] === 'Starting file cleanup'
      );
      assert.ok(startCall);
      assert.strictEqual(startCall.arguments[1].totalFiles, 2);
      assert.strictEqual(startCall.arguments[1].uploadedFiles, 2);
    });

    it('should log cleanup completion', async () => {
      const localFiles = [join(testTmpDir, 'file1.vma.zst')];
      const uploadedKeys = ['2025/12/16/file1.vma.zst'];

      await cleanup.cleanupFiles(localFiles, uploadedKeys);

      const completeCall = loggerInfoMock.mock.calls.find((call: any) =>
        call.arguments[0] === 'File cleanup completed'
      );
      assert.ok(completeCall);
    });

    it('should continue cleanup if individual file deletion fails', async () => {
      const localFiles = [
        join(testTmpDir, 'file1.vma.zst'),
        join(testTmpDir, 'file2.vma.zst'),
        join(testTmpDir, 'file3.vma.zst'),
      ];
      const uploadedKeys = [
        '2025/12/16/file1.vma.zst',
        '2025/12/16/file2.vma.zst',
        '2025/12/16/file3.vma.zst',
      ];

      // Make second file deletion fail
      unlinkMock.mock.restore();
      let callCount = 0;
      unlinkMock = mock.method(fsPromises, 'unlink', async (path: string) => {
        callCount++;
        if (callCount === 2) {
          throw new Error('Deletion failed');
        }
        return Promise.resolve();
      });

      await cleanup.cleanupFiles(localFiles, uploadedKeys);

      // Should attempt all 3 deletions
      assert.strictEqual(unlinkMock.mock.calls.length, 3);
    });

    it('should log error for failed deletions', async () => {
      const localFiles = [join(testTmpDir, 'file1.vma.zst')];
      const uploadedKeys = ['2025/12/16/file1.vma.zst'];

      unlinkMock.mock.restore();
      unlinkMock = mock.method(fsPromises, 'unlink', async () => {
        throw new Error('Disk full');
      });

      await cleanup.cleanupFiles(localFiles, uploadedKeys);

      const errorCall = loggerErrorMock.mock.calls.find((call: any) =>
        call.arguments[0] === 'File cleanup failed'
      );
      assert.ok(errorCall);
      assert.strictEqual(errorCall.arguments[1].fileName, 'file1.vma.zst');
    });

    it('should handle empty file lists', async () => {
      const localFiles: string[] = [];
      const uploadedKeys: string[] = [];

      await cleanup.cleanupFiles(localFiles, uploadedKeys);

      // Should not attempt any deletions
      assert.strictEqual(unlinkMock.mock.calls.length, 0);
      assert.strictEqual(execSyncMock.mock.calls.length, 0);
    });

    it('should match files by basename only', async () => {
      const localFiles = [
        join(testTmpDir, 'file1.vma.zst'),
        join('/other/path', 'file2.vma.zst'),
      ];
      const uploadedKeys = [
        '2025/12/16/file1.vma.zst',
        '2025/11/15/file2.vma.zst', // Different date prefix
      ];

      await cleanup.cleanupFiles(localFiles, uploadedKeys);

      // Should delete both files despite different paths
      assert.strictEqual(unlinkMock.mock.calls.length, 2);
      assert.strictEqual(unlinkMock.mock.calls[0].arguments[0], join(testTmpDir, 'file1.vma.zst'));
      assert.strictEqual(unlinkMock.mock.calls[1].arguments[0], join('/other/path', 'file2.vma.zst'));
    });

    it('should delete local file before remote file', async () => {
      const localFiles = [join(testTmpDir, 'file1.vma.zst')];
      const uploadedKeys = ['2025/12/16/file1.vma.zst'];

      const deletionOrder: string[] = [];

      unlinkMock.mock.restore();
      unlinkMock = mock.method(fsPromises, 'unlink', async () => {
        deletionOrder.push('local');
        return Promise.resolve();
      });

      execSyncMock.mock.restore();
      execSyncMock = mock.method(childProcess, 'execSync', () => {
        deletionOrder.push('remote');
        return Buffer.from('');
      });

      await cleanup.cleanupFiles(localFiles, uploadedKeys);

      assert.deepStrictEqual(deletionOrder, ['local', 'remote']);
    });

    it('should continue if local deletion succeeds but remote deletion fails', async () => {
      const localFiles = [join(testTmpDir, 'file1.vma.zst')];
      const uploadedKeys = ['2025/12/16/file1.vma.zst'];

      execSyncMock.mock.restore();
      execSyncMock = mock.method(childProcess, 'execSync', () => {
        throw new Error('SSH failed');
      });

      await cleanup.cleanupFiles(localFiles, uploadedKeys);

      // Local deletion should have succeeded
      assert.strictEqual(unlinkMock.mock.calls.length, 1);
      // Error should be logged
      const errorCall = loggerErrorMock.mock.calls.find((call: any) =>
        call.arguments[0] === 'File cleanup failed'
      );
      assert.ok(errorCall);
    });

    it('should handle files with different date prefixes in S3 keys', async () => {
      const localFiles = [
        join(testTmpDir, 'file1.vma.zst'),
        join(testTmpDir, 'file2.vma.zst'),
      ];
      const uploadedKeys = [
        '2025/12/16/file1.vma.zst',
        '2025/01/01/file2.vma.zst', // Different date
      ];

      await cleanup.cleanupFiles(localFiles, uploadedKeys);

      // Should delete both files
      assert.strictEqual(unlinkMock.mock.calls.length, 2);
      const sshCalls = execSyncMock.mock.calls.filter((call: any) =>
        call.arguments[0].includes('ssh')
      );
      assert.strictEqual(sshCalls.length, 2);
    });
  });

  describe('edge cases', () => {
    beforeEach(() => {
      cleanup = new FileCleanup(mockLogger, testConfig);
    });

    it('should handle filenames with multiple dots', async () => {
      const localFiles = [join(testTmpDir, 'backup.vm.100.v1.0.vma.zst')];
      const uploadedKeys = ['2025/12/16/backup.vm.100.v1.0.vma.zst'];

      await cleanup.cleanupFiles(localFiles, uploadedKeys);

      assert.strictEqual(unlinkMock.mock.calls.length, 1);
    });

    it('should handle very long filenames', async () => {
      const longFileName = 'a'.repeat(200) + '.vma.zst';
      const localFiles = [join(testTmpDir, longFileName)];
      const uploadedKeys = [`2025/12/16/${longFileName}`];

      await cleanup.cleanupFiles(localFiles, uploadedKeys);

      assert.strictEqual(unlinkMock.mock.calls.length, 1);
    });

    it('should handle filenames with spaces', async () => {
      const localFiles = [join(testTmpDir, 'file with spaces.vma.zst')];
      const uploadedKeys = ['2025/12/16/file with spaces.vma.zst'];

      await cleanup.cleanupFiles(localFiles, uploadedKeys);

      assert.strictEqual(unlinkMock.mock.calls.length, 1);
    });

    it('should handle filenames with underscores and hyphens', async () => {
      const localFiles = [join(testTmpDir, 'backup_vm-100-2025-01-01.vma.zst')];
      const uploadedKeys = ['2025/12/16/backup_vm-100-2025-01-01.vma.zst'];

      await cleanup.cleanupFiles(localFiles, uploadedKeys);

      assert.strictEqual(unlinkMock.mock.calls.length, 1);
    });

    it('should handle remote path with trailing slash', async () => {
      const configWithTrailingSlash: ProxmoxConfig = {
        host: 'test-host.example.com',
        user: 'test-user',
        remotePath: '/var/lib/vz/dump/',
      };
      cleanup = new FileCleanup(mockLogger, configWithTrailingSlash);

      await cleanup.deleteRemoteFile('test.vma.zst');

      const command = execSyncMock.mock.calls[0].arguments[0];
      // Should have double slash
      assert.ok(command.includes('/var/lib/vz/dump//test.vma.zst'));
    });

    it('should handle duplicate filenames in different paths', async () => {
      const localFiles = [
        join(testTmpDir, 'backup.vma.zst'),
        join('/other/path', 'backup.vma.zst'),
      ];
      const uploadedKeys = ['2025/12/16/backup.vma.zst'];

      await cleanup.cleanupFiles(localFiles, uploadedKeys);

      // Should delete both files with same name
      assert.strictEqual(unlinkMock.mock.calls.length, 2);
    });

    it('should handle S3 keys with nested date structure', async () => {
      const localFiles = [join(testTmpDir, 'file.vma.zst')];
      const uploadedKeys = ['2025/12/16/subfolder/file.vma.zst'];

      await cleanup.cleanupFiles(localFiles, uploadedKeys);

      // Should still match by basename
      assert.strictEqual(unlinkMock.mock.calls.length, 1);
    });

    it('should be case-sensitive when matching filenames', async () => {
      const localFiles = [
        join(testTmpDir, 'File.vma.zst'),
        join(testTmpDir, 'file.vma.zst'),
      ];
      const uploadedKeys = ['2025/12/16/file.vma.zst'];

      await cleanup.cleanupFiles(localFiles, uploadedKeys);

      // Should only delete the exact match (lowercase)
      assert.strictEqual(unlinkMock.mock.calls.length, 1);
      assert.ok(unlinkMock.mock.calls[0].arguments[0].endsWith('file.vma.zst'));
    });
  });

  describe('logging integration', () => {
    beforeEach(() => {
      cleanup = new FileCleanup(mockLogger, testConfig);
    });

    it('should log all phases of cleanup', async () => {
      const localFiles = [join(testTmpDir, 'file1.vma.zst')];
      const uploadedKeys = ['2025/12/16/file1.vma.zst'];

      await cleanup.cleanupFiles(localFiles, uploadedKeys);

      // Check for cleanup start log
      const startCall = loggerInfoMock.mock.calls.find((call: any) =>
        call.arguments[0] === 'Starting file cleanup'
      );
      assert.ok(startCall);

      // Check for local file deletion log
      const localDeleteCall = loggerInfoMock.mock.calls.find((call: any) =>
        call.arguments[0] === 'Local file deleted'
      );
      assert.ok(localDeleteCall);

      // Check for remote file deletion log
      const remoteDeleteCall = loggerInfoMock.mock.calls.find((call: any) =>
        call.arguments[0] === 'Remote file deleted'
      );
      assert.ok(remoteDeleteCall);

      // Check for individual file cleanup completion log
      const fileCompleteCall = loggerInfoMock.mock.calls.find((call: any) =>
        call.arguments[0] === 'File cleanup completed'
      );
      assert.ok(fileCompleteCall);

      // Check for overall cleanup completion log
      const overallCompleteCall = loggerInfoMock.mock.calls.find((call: any) =>
        call.arguments[0] === 'File cleanup completed'
      );
      assert.ok(overallCompleteCall);
    });

    it('should log with correct metadata', async () => {
      const localFiles = [join(testTmpDir, 'test-file.vma.zst')];
      const uploadedKeys = ['2025/12/16/test-file.vma.zst'];

      await cleanup.cleanupFiles(localFiles, uploadedKeys);

      // Check local deletion log metadata
      const localDeleteCall = loggerInfoMock.mock.calls.find((call: any) =>
        call.arguments[0] === 'Local file deleted'
      );
      assert.strictEqual(localDeleteCall.arguments[1].filePath, join(testTmpDir, 'test-file.vma.zst'));

      // Check remote deletion log metadata
      const remoteDeleteCall = loggerInfoMock.mock.calls.find((call: any) =>
        call.arguments[0] === 'Remote file deleted'
      );
      assert.strictEqual(remoteDeleteCall.arguments[1].fileName, 'test-file.vma.zst');
    });

    it('should log errors with error details', async () => {
      const localFiles = [join(testTmpDir, 'file1.vma.zst')];
      const uploadedKeys = ['2025/12/16/file1.vma.zst'];

      unlinkMock.mock.restore();
      unlinkMock = mock.method(fsPromises, 'unlink', async () => {
        throw new Error('Disk full');
      });

      await cleanup.cleanupFiles(localFiles, uploadedKeys);

      const errorCall = loggerErrorMock.mock.calls.find((call: any) =>
        call.arguments[0] === 'File cleanup failed'
      );
      assert.ok(errorCall);
      assert.ok(errorCall.arguments[1].error.includes('Disk full'));
    });
  });
});
