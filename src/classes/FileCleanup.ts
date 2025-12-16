import { execSync } from 'child_process';
import { unlink } from 'fs/promises';
import { basename } from 'path';
import { Logger } from './Logger';
import { ProxmoxConfig } from './ProxmoxDownloader';

/**
 * Deletes backup files from both local storage and Proxmox remote server after successful S3 upload.
 *
 * **Usage:**
 * ```typescript
 * const logger = new Logger('./logs');
 * await logger.initialize();
 * const downloader = new ProxmoxDownloader(logger);
 * const cleanup = new FileCleanup(logger, downloader.getConfig());
 *
 * // After files are downloaded and uploaded
 * await cleanup.cleanupFiles(downloadedPaths, uploadedS3Keys);
 * ```
 *
 * **Behavior:**
 * - Only deletes files that were successfully uploaded to S3
 * - Matches files by basename (filename only, not full path)
 * - Deletes both local copy and remote copy on Proxmox server
 * - Continues cleanup even if individual deletions fail
 *
 * **Security Considerations:**
 * - Uses sshpass which passes passwords via environment variable
 * - Requires sshpass to be installed on the system
 * - No confirmation prompt before deletion (destructive operation)
 *
 * **Edge Cases:**
 * - If local deletion succeeds but remote deletion fails, only local file is removed
 * - Files not uploaded to S3 are preserved on both local and remote
 * - No verification that files actually exist before attempting deletion
 * - Logs errors for failed deletions but continues with remaining files
 */
export class FileCleanup {
  private config: ProxmoxConfig;
  private logger: Logger;

  /**
   * Creates a new FileCleanup instance.
   *
   * **Dependencies:**
   * - Requires Proxmox server configuration for remote file deletion
   * - Uses sshpass for remote SSH operations (must be installed)
   *
   * @param logger - Logger instance for tracking cleanup operations
   * @param config - ProxmoxConfig object containing host, user, and remotePath
   */
  constructor(logger: Logger, config: ProxmoxConfig) {
    this.logger = logger;
    this.config = config;
  }

  /**
   * Builds an sshpass SSH command for deleting a remote file.
   *
   * **Command Format:**
   * `sshpass -e ssh user@host "rm /remote/path/file"`
   *
   * **Security Notes:**
   * - `-e` flag reads password from SSHPASS environment variable
   * - No shell escaping is performed on paths (vulnerable to injection if user-controlled)
   * - Uses `rm` without `-f`, so will fail if file doesn't exist
   *
   * **Edge Cases:**
   * - Paths with spaces or special characters may cause command failures
   * - No validation of remote path
   * - Does not use `rm -f`, so non-existent files will cause errors
   *
   * @param remoteFile - Filename on the remote server (not full path)
   * @returns Shell command string ready for execution
   */
  private buildRemoveCommand(remoteFile: string): string {
    const { host, user, remotePath } = this.config;
    const remoteFilePath = `${remotePath}/${remoteFile}`;
    return `sshpass -e ssh ${user}@${host} "rm ${remoteFilePath}"`;
  }

  /**
   * Deletes a single file from the Proxmox remote server.
   *
   * **Behavior:**
   * - Executes remote `rm` command via SSH
   * - Logs successful deletion
   * - Throws on any failure
   *
   * **Edge Cases:**
   * - Will fail if file doesn't exist (rm without -f)
   * - Will fail if user lacks permissions
   * - No retry on transient SSH failures
   * - Synchronous operation (blocks until complete)
   *
   * @param fileName - Name of the file on remote server (not full path)
   * @throws {Error} If SSH connection fails or file deletion fails
   */
  async deleteRemoteFile(fileName: string): Promise<void> {
    const command = this.buildRemoveCommand(fileName);

    try {
      execSync(command);
      this.logger.info('Remote file deleted', { fileName });
    } catch (error) {
      throw new Error(`Failed to delete remote file ${fileName}: ${error}`);
    }
  }

  /**
   * Deletes a single local file.
   *
   * **Behavior:**
   * - Uses fs.unlink to remove file from local filesystem
   * - Logs successful deletion
   * - Throws on any failure
   *
   * **Edge Cases:**
   * - Will fail if file doesn't exist (ENOENT)
   * - Will fail if user lacks permissions (EACCES)
   * - Will fail if path is a directory (EISDIR)
   * - No confirmation prompt (destructive operation)
   *
   * @param filePath - Absolute path to the local file to delete
   * @throws {Error} If file deletion fails for any reason
   */
  async deleteLocalFile(filePath: string): Promise<void> {
    try {
      await unlink(filePath);
      this.logger.info('Local file deleted', { filePath });
    } catch (error) {
      throw new Error(`Failed to delete local file ${filePath}: ${error}`);
    }
  }

  /**
   * Cleans up files locally and remotely based on successful S3 uploads.
   *
   * **Behavior:**
   * - Extracts filenames from S3 keys (handles date-prefixed paths)
   * - For each local file, checks if it was successfully uploaded to S3
   * - Only deletes files that appear in the uploaded S3 keys list
   * - Deletes both local copy and remote copy for matched files
   * - Continues processing remaining files even if individual deletions fail
   *
   * **Matching Logic:**
   * - S3 keys like "2025/12/16/backup-100.vma.zst" match local files with basename "backup-100.vma.zst"
   * - Matching is case-sensitive and exact
   * - Files must have identical basenames to be considered a match
   *
   * **Edge Cases:**
   * - If local deletion succeeds but remote deletion fails, local file is still gone
   * - Files with duplicate basenames may cause unintended deletions
   * - No rollback if cleanup partially fails
   * - Files not in uploadedS3Keys are skipped and logged as warnings
   * - Logs individual failures but continues with remaining files
   *
   * @param localFilePaths - Array of absolute paths to local files that were downloaded
   * @param uploadedS3Keys - Array of S3 object keys for successfully uploaded files
   * @returns Promise that resolves when all cleanup attempts are complete
   */
  async cleanupFiles(localFilePaths: string[], uploadedS3Keys: string[]): Promise<void> {
    // Extract filenames from S3 keys (keys are like "2025/12/16/backup-100.vma.zst")
    const uploadedFileNames = new Set(uploadedS3Keys.map(key => basename(key)));

    this.logger.info('Starting file cleanup', {
      totalFiles: localFilePaths.length,
      uploadedFiles: uploadedFileNames.size
    });

    for (const localPath of localFilePaths) {
      const fileName = basename(localPath);

      // Only delete if this file was successfully uploaded
      if (uploadedFileNames.has(fileName)) {
        try {
          // Delete local file first
          await this.deleteLocalFile(localPath);

          // Then delete remote file
          await this.deleteRemoteFile(fileName);

          this.logger.info('File cleanup completed', { fileName });
        } catch (error) {
          // Log error but continue with remaining files
          this.logger.error('File cleanup failed', { fileName, error: String(error) });
        }
      } else {
        this.logger.warn('Skipping cleanup for file (not uploaded to S3)', { fileName });
      }
    }

    this.logger.info('File cleanup completed');
  }
}
