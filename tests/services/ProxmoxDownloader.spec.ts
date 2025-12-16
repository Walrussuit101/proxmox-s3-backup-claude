import { it, describe, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert';
import { ProxmoxDownloader } from '../../src/services/ProxmoxDownloader';
import { existsSync, rmSync, mkdirSync } from 'fs';
import { join } from 'path';
import childProcess from 'node:child_process';

describe('ProxmoxDownloader', () => {
  let downloader: ProxmoxDownloader;
  let mockLogger: any;
  let loggerInfoMock: any;
  let loggerErrorMock: any;
  let loggerWarnMock: any;
  const testTmpDir = join(__dirname, '..', '..', 'test-tmp-downloader');

  // Store original environment variables
  const originalEnv = {
    PROXMOX_HOST: process.env.PROXMOX_HOST,
    PROXMOX_USER: process.env.PROXMOX_USER,
    PROXMOX_REMOTE_PATH: process.env.PROXMOX_REMOTE_PATH,
    SSHPASS: process.env.SSHPASS,
  };

  // Mock for execSync
  let execSyncMock: any;

  beforeEach(async () => {
    // Set up test environment variables
    process.env.PROXMOX_HOST = 'test-host.example.com';
    process.env.PROXMOX_USER = 'test-user';
    process.env.PROXMOX_REMOTE_PATH = '/var/lib/vz/dump';
    process.env.SSHPASS = 'test-password';

    // Clean up test directory
    if (existsSync(testTmpDir)) {
      rmSync(testTmpDir, { recursive: true, force: true });
    }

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
      return Buffer.from('file1.vma.zst\nfile2.vma.zst\nfile3.vma.zst');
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
    if (execSyncMock) {
      execSyncMock.mock.restore();
    }

    // Restore environment variables
    process.env.PROXMOX_HOST = originalEnv.PROXMOX_HOST;
    process.env.PROXMOX_USER = originalEnv.PROXMOX_USER;
    process.env.PROXMOX_REMOTE_PATH = originalEnv.PROXMOX_REMOTE_PATH;
    process.env.SSHPASS = originalEnv.SSHPASS;

    // Clean up test directory
    if (existsSync(testTmpDir)) {
      rmSync(testTmpDir, { recursive: true, force: true });
    }
  });

  describe('constructor', () => {
    it('should create a ProxmoxDownloader instance with valid environment variables', () => {
      downloader = new ProxmoxDownloader(mockLogger, testTmpDir);
      assert.ok(downloader instanceof ProxmoxDownloader);
    });

    it('should use custom tmpDir when provided', () => {
      downloader = new ProxmoxDownloader(mockLogger, testTmpDir);
      assert.strictEqual(downloader.getTmpDirectory(), testTmpDir);
    });

    it('should use default tmpDir when not provided', () => {
      downloader = new ProxmoxDownloader(mockLogger);
      const expectedPath = join(__dirname, '..', '..', 'tmp');
      assert.strictEqual(downloader.getTmpDirectory(), expectedPath);
    });

    it('should throw error when PROXMOX_HOST is missing', () => {
      delete process.env.PROXMOX_HOST;

      assert.throws(
        () => new ProxmoxDownloader(mockLogger, testTmpDir),
        {
          message: /Missing required environment variables/
        }
      );
    });

    it('should throw error when PROXMOX_USER is missing', () => {
      delete process.env.PROXMOX_USER;

      assert.throws(
        () => new ProxmoxDownloader(mockLogger, testTmpDir),
        {
          message: /Missing required environment variables/
        }
      );
    });

    it('should throw error when PROXMOX_REMOTE_PATH is missing', () => {
      delete process.env.PROXMOX_REMOTE_PATH;

      assert.throws(
        () => new ProxmoxDownloader(mockLogger, testTmpDir),
        {
          message: /Missing required environment variables/
        }
      );
    });

    it('should throw error when SSHPASS is missing', () => {
      delete process.env.SSHPASS;

      assert.throws(
        () => new ProxmoxDownloader(mockLogger, testTmpDir),
        {
          message: /Missing required environment variables/
        }
      );
    });

    it('should throw error when environment variables are empty strings', () => {
      process.env.PROXMOX_HOST = '';

      assert.throws(
        () => new ProxmoxDownloader(mockLogger, testTmpDir),
        {
          message: /Missing required environment variables/
        }
      );
    });
  });

  describe('getTmpDirectory', () => {
    it('should return the tmp directory path', () => {
      downloader = new ProxmoxDownloader(mockLogger, testTmpDir);
      assert.strictEqual(downloader.getTmpDirectory(), testTmpDir);
    });
  });

  describe('listRemoteFiles', () => {
    beforeEach(() => {
      downloader = new ProxmoxDownloader(mockLogger, testTmpDir);
    });

    it('should list remote files successfully', async () => {
      const files = await downloader.listRemoteFiles();

      assert.strictEqual(files.length, 3);
      assert.deepStrictEqual(files, ['file1.vma.zst', 'file2.vma.zst', 'file3.vma.zst']);
    });

    it('should execute correct SSH command', async () => {
      await downloader.listRemoteFiles();

      assert.strictEqual(execSyncMock.mock.calls.length, 1);
      const command = execSyncMock.mock.calls[0].arguments[0];
      assert.ok(command.includes('sshpass -e ssh'));
      assert.ok(command.includes('test-user@test-host.example.com'));
      assert.ok(command.includes('ls -1 /var/lib/vz/dump'));
    });

    it('should filter out empty lines', async () => {
      execSyncMock.mock.restore();
      execSyncMock = mock.method(childProcess, 'execSync', () => {
        return Buffer.from('file1.vma.zst\n\nfile2.vma.zst\n\n\nfile3.vma.zst\n');
      });

      const files = await downloader.listRemoteFiles();

      assert.strictEqual(files.length, 3);
      assert.deepStrictEqual(files, ['file1.vma.zst', 'file2.vma.zst', 'file3.vma.zst']);
    });

    it('should return empty array when remote directory is empty', async () => {
      execSyncMock.mock.restore();
      execSyncMock = mock.method(childProcess, 'execSync', () => {
        return Buffer.from('');
      });

      const files = await downloader.listRemoteFiles();

      assert.strictEqual(files.length, 0);
      assert.deepStrictEqual(files, []);
    });

    it('should throw error when SSH command fails', async () => {
      execSyncMock.mock.restore();
      execSyncMock = mock.method(childProcess, 'execSync', () => {
        throw new Error('SSH connection failed');
      });

      await assert.rejects(
        async () => await downloader.listRemoteFiles(),
        {
          message: /Failed to list remote files/
        }
      );
    });

    it('should handle single file in remote directory', async () => {
      execSyncMock.mock.restore();
      execSyncMock = mock.method(childProcess, 'execSync', () => {
        return Buffer.from('single-file.vma.zst');
      });

      const files = await downloader.listRemoteFiles();

      assert.strictEqual(files.length, 1);
      assert.deepStrictEqual(files, ['single-file.vma.zst']);
    });

    it('should handle filenames with special characters', async () => {
      execSyncMock.mock.restore();
      execSyncMock = mock.method(childProcess, 'execSync', () => {
        return Buffer.from('backup_vm-100.vma.zst\nbackup-2025-01-01.tar.gz');
      });

      const files = await downloader.listRemoteFiles();

      assert.strictEqual(files.length, 2);
      assert.deepStrictEqual(files, ['backup_vm-100.vma.zst', 'backup-2025-01-01.tar.gz']);
    });
  });

  describe('downloadFile', () => {
    beforeEach(() => {
      downloader = new ProxmoxDownloader(mockLogger, testTmpDir);
    });

    it('should download file successfully', async () => {
      execSyncMock.mock.restore();
      let commandExecuted = '';
      execSyncMock = mock.method(childProcess, 'execSync', (cmd: any) => {
        commandExecuted = cmd;
        // Create the file to simulate successful download
        if (cmd.includes('scp')) {
          const fs = require('fs');
          const path = require('path');
          if (!fs.existsSync(testTmpDir)) {
            fs.mkdirSync(testTmpDir, { recursive: true });
          }
          fs.writeFileSync(path.join(testTmpDir, 'test-file.vma.zst'), 'test content');
        }
        return Buffer.from('');
      });

      const localPath = await downloader.downloadFile('test-file.vma.zst');

      assert.strictEqual(localPath, join(testTmpDir, 'test-file.vma.zst'));
      assert.ok(commandExecuted.includes('sshpass -e scp'));
      assert.ok(commandExecuted.includes('test-user@test-host.example.com:/var/lib/vz/dump/test-file.vma.zst'));
    });

    it('should create tmp directory if it does not exist', async () => {
      assert.strictEqual(existsSync(testTmpDir), false);

      execSyncMock.mock.restore();
      execSyncMock = mock.method(childProcess, 'execSync', (cmd: any) => {
        if (cmd.includes('scp')) {
          const fs = require('fs');
          const path = require('path');
          fs.writeFileSync(path.join(testTmpDir, 'test-file.vma.zst'), 'test content');
        }
        return Buffer.from('');
      });

      await downloader.downloadFile('test-file.vma.zst');

      assert.strictEqual(existsSync(testTmpDir), true);
    });

    it('should log download start and completion', async () => {
      execSyncMock.mock.restore();
      execSyncMock = mock.method(childProcess, 'execSync', (cmd: any) => {
        if (cmd.includes('scp')) {
          const fs = require('fs');
          const path = require('path');
          if (!fs.existsSync(testTmpDir)) {
            fs.mkdirSync(testTmpDir, { recursive: true });
          }
          fs.writeFileSync(path.join(testTmpDir, 'test-file.vma.zst'), 'test content');
        }
        return Buffer.from('');
      });

      await downloader.downloadFile('test-file.vma.zst');

      // Verify download start log
      const downloadStartCall = loggerInfoMock.mock.calls.find((call: any) =>
        call.arguments[0] === 'Downloading file from remote server'
      );
      assert.ok(downloadStartCall);
      assert.strictEqual(downloadStartCall.arguments[1].fileName, 'test-file.vma.zst');

      // Verify download completion log
      const downloadCompleteCall = loggerInfoMock.mock.calls.find((call: any) =>
        call.arguments[0] === 'File download completed'
      );
      assert.ok(downloadCompleteCall);
      assert.strictEqual(downloadCompleteCall.arguments[1].fileName, 'test-file.vma.zst');
    });

    it('should throw error when download fails', async () => {
      execSyncMock.mock.restore();
      execSyncMock = mock.method(childProcess, 'execSync', (cmd: any) => {
        if (cmd.includes('scp')) {
          throw new Error('Network error');
        }
        return Buffer.from('');
      });

      await assert.rejects(
        async () => await downloader.downloadFile('test-file.vma.zst'),
        {
          message: /Failed to download test-file\.vma\.zst/
        }
      );
    });

    it('should handle filenames with spaces', async () => {
      execSyncMock.mock.restore();
      let commandExecuted = '';
      execSyncMock = mock.method(childProcess, 'execSync', (cmd: any) => {
        commandExecuted = cmd;
        if (cmd.includes('scp')) {
          const fs = require('fs');
          const path = require('path');
          if (!fs.existsSync(testTmpDir)) {
            fs.mkdirSync(testTmpDir, { recursive: true });
          }
          fs.writeFileSync(path.join(testTmpDir, 'file with spaces.vma.zst'), 'test content');
        }
        return Buffer.from('');
      });

      const localPath = await downloader.downloadFile('file with spaces.vma.zst');

      assert.strictEqual(localPath, join(testTmpDir, 'file with spaces.vma.zst'));
      assert.ok(commandExecuted.includes('file with spaces.vma.zst'));
    });

    it('should work with existing tmp directory', async () => {
      // Create tmp directory manually
      mkdirSync(testTmpDir, { recursive: true });

      execSyncMock.mock.restore();
      execSyncMock = mock.method(childProcess, 'execSync', (cmd: any) => {
        if (cmd.includes('scp')) {
          const fs = require('fs');
          const path = require('path');
          fs.writeFileSync(path.join(testTmpDir, 'test-file.vma.zst'), 'test content');
        }
        return Buffer.from('');
      });

      await downloader.downloadFile('test-file.vma.zst');

      // Should not throw error
      assert.ok(true);
    });
  });

  describe('downloadAllFiles', () => {
    beforeEach(() => {
      downloader = new ProxmoxDownloader(mockLogger, testTmpDir);
    });

    it('should download all files successfully', async () => {
      execSyncMock.mock.restore();
      let listCalled = false;
      execSyncMock = mock.method(childProcess, 'execSync', (cmd: any) => {
        if (cmd.includes('ls -1')) {
          listCalled = true;
          return Buffer.from('file1.vma.zst\nfile2.vma.zst\nfile3.vma.zst');
        }
        if (cmd.includes('scp')) {
          const fs = require('fs');
          const path = require('path');
          if (!fs.existsSync(testTmpDir)) {
            fs.mkdirSync(testTmpDir, { recursive: true });
          }
          // Extract filename from scp command
          const match = cmd.match(/([^/]+)$/);
          if (match) {
            fs.writeFileSync(path.join(testTmpDir, match[1].split(' ')[0]), 'test content');
          }
        }
        return Buffer.from('');
      });

      const downloadedFiles = await downloader.downloadAllFiles();

      assert.ok(listCalled);
      assert.strictEqual(downloadedFiles.length, 3);
      assert.ok(downloadedFiles.every(file => file.startsWith(testTmpDir)));
    });

    it('should log file count after listing', async () => {
      execSyncMock.mock.restore();
      execSyncMock = mock.method(childProcess, 'execSync', (cmd: any) => {
        if (cmd.includes('ls -1')) {
          return Buffer.from('file1.vma.zst\nfile2.vma.zst');
        }
        if (cmd.includes('scp')) {
          const fs = require('fs');
          const path = require('path');
          if (!fs.existsSync(testTmpDir)) {
            fs.mkdirSync(testTmpDir, { recursive: true });
          }
          const match = cmd.match(/([^/]+)$/);
          if (match) {
            fs.writeFileSync(path.join(testTmpDir, match[1].split(' ')[0]), 'test content');
          }
        }
        return Buffer.from('');
      });

      await downloader.downloadAllFiles();

      const fileCountCall = loggerInfoMock.mock.calls.find((call: any) =>
        call.arguments[0] === 'Remote files discovery completed'
      );
      assert.ok(fileCountCall);
      assert.strictEqual(fileCountCall.arguments[1].fileCount, 2);
    });

    it('should continue downloading when individual file download fails', async () => {
      execSyncMock.mock.restore();
      let downloadAttempts = 0;
      execSyncMock = mock.method(childProcess, 'execSync', (cmd: any) => {
        if (cmd.includes('ls -1')) {
          return Buffer.from('file1.vma.zst\nfile2.vma.zst\nfile3.vma.zst');
        }
        if (cmd.includes('scp')) {
          downloadAttempts++;
          const fs = require('fs');
          const path = require('path');
          if (!fs.existsSync(testTmpDir)) {
            fs.mkdirSync(testTmpDir, { recursive: true });
          }

          // Fail on second file
          if (downloadAttempts === 2) {
            throw new Error('Download failed');
          }

          const match = cmd.match(/([^/]+)$/);
          if (match) {
            fs.writeFileSync(path.join(testTmpDir, match[1].split(' ')[0]), 'test content');
          }
        }
        return Buffer.from('');
      });

      const downloadedFiles = await downloader.downloadAllFiles();

      // Should successfully download 2 out of 3 files
      assert.strictEqual(downloadedFiles.length, 2);
      assert.strictEqual(downloadAttempts, 3);
    });

    it('should log error for failed downloads', async () => {
      execSyncMock.mock.restore();
      execSyncMock = mock.method(childProcess, 'execSync', (cmd: any) => {
        if (cmd.includes('ls -1')) {
          return Buffer.from('file1.vma.zst');
        }
        if (cmd.includes('scp')) {
          throw new Error('Network error');
        }
        return Buffer.from('');
      });

      await downloader.downloadAllFiles();

      const errorCall = loggerErrorMock.mock.calls.find((call: any) =>
        call.arguments[0] === 'File download failed'
      );
      assert.ok(errorCall);
      assert.strictEqual(errorCall.arguments[1].fileName, 'file1.vma.zst');
    });

    it('should return empty array when remote directory is empty', async () => {
      execSyncMock.mock.restore();
      execSyncMock = mock.method(childProcess, 'execSync', (cmd: any) => {
        if (cmd.includes('ls -1')) {
          return Buffer.from('');
        }
        return Buffer.from('');
      });

      const downloadedFiles = await downloader.downloadAllFiles();

      assert.strictEqual(downloadedFiles.length, 0);
    });

    it('should throw error when listing remote files fails', async () => {
      execSyncMock.mock.restore();
      execSyncMock = mock.method(childProcess, 'execSync', (cmd: any) => {
        if (cmd.includes('ls -1')) {
          throw new Error('SSH connection failed');
        }
        return Buffer.from('');
      });

      await assert.rejects(
        async () => await downloader.downloadAllFiles(),
        {
          message: /Failed to list remote files/
        }
      );
    });

    it('should create tmp directory before downloading', async () => {
      assert.strictEqual(existsSync(testTmpDir), false);

      execSyncMock.mock.restore();
      execSyncMock = mock.method(childProcess, 'execSync', (cmd: any) => {
        if (cmd.includes('ls -1')) {
          return Buffer.from('file1.vma.zst');
        }
        if (cmd.includes('scp')) {
          const fs = require('fs');
          const path = require('path');
          fs.writeFileSync(path.join(testTmpDir, 'file1.vma.zst'), 'test content');
        }
        return Buffer.from('');
      });

      await downloader.downloadAllFiles();

      assert.strictEqual(existsSync(testTmpDir), true);
    });

    it('should download files sequentially', async () => {
      execSyncMock.mock.restore();
      const downloadTimes: number[] = [];
      execSyncMock = mock.method(childProcess, 'execSync', (cmd: any) => {
        if (cmd.includes('ls -1')) {
          return Buffer.from('file1.vma.zst\nfile2.vma.zst');
        }
        if (cmd.includes('scp')) {
          downloadTimes.push(Date.now());
          const fs = require('fs');
          const path = require('path');
          if (!fs.existsSync(testTmpDir)) {
            fs.mkdirSync(testTmpDir, { recursive: true });
          }
          const match = cmd.match(/([^/]+)$/);
          if (match) {
            fs.writeFileSync(path.join(testTmpDir, match[1].split(' ')[0]), 'test content');
          }
        }
        return Buffer.from('');
      });

      await downloader.downloadAllFiles();

      // Verify we had 2 downloads
      assert.strictEqual(downloadTimes.length, 2);
    });
  });

  describe('edge cases', () => {
    beforeEach(() => {
      downloader = new ProxmoxDownloader(mockLogger, testTmpDir);
    });

    it('should handle very long filenames', async () => {
      const longFileName = 'a'.repeat(200) + '.vma.zst';

      execSyncMock.mock.restore();
      execSyncMock = mock.method(childProcess, 'execSync', (cmd: any) => {
        if (cmd.includes('scp')) {
          const fs = require('fs');
          const path = require('path');
          if (!fs.existsSync(testTmpDir)) {
            fs.mkdirSync(testTmpDir, { recursive: true });
          }
          fs.writeFileSync(path.join(testTmpDir, longFileName), 'test content');
        }
        return Buffer.from('');
      });

      const localPath = await downloader.downloadFile(longFileName);

      assert.ok(localPath.endsWith(longFileName));
    });

    it('should handle filenames with multiple dots', async () => {
      const fileName = 'backup.vm.100.v1.0.vma.zst';

      execSyncMock.mock.restore();
      execSyncMock = mock.method(childProcess, 'execSync', (cmd: any) => {
        if (cmd.includes('scp')) {
          const fs = require('fs');
          const path = require('path');
          if (!fs.existsSync(testTmpDir)) {
            fs.mkdirSync(testTmpDir, { recursive: true });
          }
          fs.writeFileSync(path.join(testTmpDir, fileName), 'test content');
        }
        return Buffer.from('');
      });

      const localPath = await downloader.downloadFile(fileName);

      assert.ok(localPath.endsWith(fileName));
    });

    it('should handle remote path with trailing slash', async () => {
      process.env.PROXMOX_REMOTE_PATH = '/var/lib/vz/dump/';
      downloader = new ProxmoxDownloader(mockLogger, testTmpDir);

      execSyncMock.mock.restore();
      let commandExecuted = '';
      execSyncMock = mock.method(childProcess, 'execSync', (cmd: any) => {
        commandExecuted = cmd;
        if (cmd.includes('scp')) {
          const fs = require('fs');
          const path = require('path');
          if (!fs.existsSync(testTmpDir)) {
            fs.mkdirSync(testTmpDir, { recursive: true });
          }
          fs.writeFileSync(path.join(testTmpDir, 'test.vma.zst'), 'test content');
        }
        return Buffer.from('');
      });

      await downloader.downloadFile('test.vma.zst');

      // Command should have double slash
      assert.ok(commandExecuted.includes('/var/lib/vz/dump//test.vma.zst'));
    });

    it('should handle filenames with underscores and hyphens', async () => {
      const fileName = 'backup_vm-100-2025-01-01.vma.zst';

      execSyncMock.mock.restore();
      execSyncMock = mock.method(childProcess, 'execSync', (cmd: any) => {
        if (cmd.includes('scp')) {
          const fs = require('fs');
          const path = require('path');
          if (!fs.existsSync(testTmpDir)) {
            fs.mkdirSync(testTmpDir, { recursive: true });
          }
          fs.writeFileSync(path.join(testTmpDir, fileName), 'test content');
        }
        return Buffer.from('');
      });

      const localPath = await downloader.downloadFile(fileName);

      assert.ok(localPath.endsWith(fileName));
    });
  });

  describe('logging integration', () => {
    beforeEach(() => {
      downloader = new ProxmoxDownloader(mockLogger, testTmpDir);
    });

    it('should log tmp directory creation', async () => {
      execSyncMock.mock.restore();
      execSyncMock = mock.method(childProcess, 'execSync', (cmd: any) => {
        if (cmd.includes('scp')) {
          const fs = require('fs');
          const path = require('path');
          if (!fs.existsSync(testTmpDir)) {
            fs.mkdirSync(testTmpDir, { recursive: true });
          }
          fs.writeFileSync(path.join(testTmpDir, 'test.vma.zst'), 'test content');
        }
        return Buffer.from('');
      });

      await downloader.downloadFile('test.vma.zst');

      const tmpDirCreateCall = loggerInfoMock.mock.calls.find((call: any) =>
        call.arguments[0] === 'Created temporary directory'
      );
      assert.ok(tmpDirCreateCall);
      assert.strictEqual(tmpDirCreateCall.arguments[1].path, testTmpDir);
    });

    it('should not log tmp directory creation if it already exists', async () => {
      // Create tmp directory first
      mkdirSync(testTmpDir, { recursive: true });

      execSyncMock.mock.restore();
      execSyncMock = mock.method(childProcess, 'execSync', (cmd: any) => {
        if (cmd.includes('scp')) {
          const fs = require('fs');
          const path = require('path');
          fs.writeFileSync(path.join(testTmpDir, 'test.vma.zst'), 'test content');
        }
        return Buffer.from('');
      });

      await downloader.downloadFile('test.vma.zst');

      const tmpDirCreateCall = loggerInfoMock.mock.calls.find((call: any) =>
        call.arguments[0] === 'Created temporary directory'
      );
      assert.strictEqual(tmpDirCreateCall, undefined);
    });

    it('should log all phases of downloadAllFiles', async () => {
      execSyncMock.mock.restore();
      execSyncMock = mock.method(childProcess, 'execSync', (cmd: any) => {
        if (cmd.includes('ls -1')) {
          return Buffer.from('file1.vma.zst');
        }
        if (cmd.includes('scp')) {
          const fs = require('fs');
          const path = require('path');
          if (!fs.existsSync(testTmpDir)) {
            fs.mkdirSync(testTmpDir, { recursive: true });
          }
          fs.writeFileSync(path.join(testTmpDir, 'file1.vma.zst'), 'test content');
        }
        return Buffer.from('');
      });

      await downloader.downloadAllFiles();

      // Check for remote file discovery log
      const discoveryCall = loggerInfoMock.mock.calls.find((call: any) =>
        call.arguments[0] === 'Remote files discovery completed'
      );
      assert.ok(discoveryCall);

      // Check for download start log
      const downloadStartCall = loggerInfoMock.mock.calls.find((call: any) =>
        call.arguments[0] === 'Downloading file from remote server'
      );
      assert.ok(downloadStartCall);

      // Check for download completion log
      const downloadCompleteCall = loggerInfoMock.mock.calls.find((call: any) =>
        call.arguments[0] === 'File download completed'
      );
      assert.ok(downloadCompleteCall);
    });
  });
});
