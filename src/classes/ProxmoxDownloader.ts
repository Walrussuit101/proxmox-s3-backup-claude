import { execSync } from 'child_process';
import { mkdir, access } from 'fs/promises';
import { join } from 'path';
import { Logger } from './Logger';


/**
 * Configuration for connecting to a Proxmox server.
 */
export interface ProxmoxConfig {
  /** Hostname or IP address of the Proxmox server */
  host: string;
  /** SSH username for authentication */
  user: string;
  /** Absolute path to the backup directory on the remote server */
  remotePath: string;
}

/**
 * Downloads backup files from a Proxmox server using SSH/SCP with sshpass authentication.
 *
 * **Usage:**
 * ```typescript
 * const logger = new Logger('./logs');
 * await logger.initialize();
 * const downloader = new ProxmoxDownloader(logger); // Uses default ./tmp
 * // Or with custom directory for testing:
 * // const downloader = new ProxmoxDownloader(logger, './test-tmp');
 * const files = await downloader.downloadAllFiles();
 * ```
 *
 * **Required Environment Variables:**
 * - `PROXMOX_HOST`: Server hostname or IP
 * - `PROXMOX_USER`: SSH username
 * - `PROXMOX_REMOTE_PATH`: Remote directory path (e.g., "/var/lib/vz/dump")
 * - `SSHPASS`: SSH password for sshpass authentication
 *
 * **Security Considerations:**
 * - Uses sshpass which passes passwords via environment variable
 * - Requires sshpass to be installed on the system
 * - Consider using SSH keys instead for production environments
 *
 * **Edge Cases:**
 * - Downloads files to ../../tmp directory relative to compiled output (project root)
 * - Continues downloading remaining files even if individual downloads fail
 * - No verification of file integrity after download
 * - No cleanup of tmp directory (files accumulate until manually deleted)
 */
export class ProxmoxDownloader {
  private config: ProxmoxConfig;
  private tmpDir: string;
  private logger: Logger;

  /**
   * Creates a new ProxmoxDownloader instance.
   *
   * **Throws immediately if required environment variables are missing.**
   *
   * @param logger - Logger instance for tracking download operations
   * @param tmpDir - Optional custom temporary directory path (defaults to ../../tmp from compiled output)
   * @throws {Error} If required environment variables are not set
   */
  constructor(logger: Logger, tmpDir?: string) {
    this.logger = logger;
    this.config = this.loadConfig();
    this.tmpDir = tmpDir ?? join(__dirname, '..', '..', 'tmp');
  }

  /**
   * Loads and validates Proxmox configuration from environment variables.
   *
   * **Validation:**
   * - Checks for presence of all required environment variables
   * - Does not validate format or connectivity
   *
   * **Edge Cases:**
   * - Empty string values are treated as missing (falsy check)
   * - SSHPASS is checked but not returned (used by sshpass via env)
   *
   * @returns Validated Proxmox configuration
   * @throws {Error} If any required environment variable is missing or empty
   */
  private loadConfig(): ProxmoxConfig {
    const host = process.env.PROXMOX_HOST;
    const user = process.env.PROXMOX_USER;
    const remotePath = process.env.PROXMOX_REMOTE_PATH;

    if (!host || !user || !process.env.SSHPASS || !remotePath) {
      throw new Error(
        'Missing required environment variables. Please check your .env file.'
      );
    }

    return {
      host,
      user,
      remotePath,
    };
  }

  /**
   * Ensures the temporary download directory exists, creating it if necessary.
   *
   * **Behavior:**
   * - Uses access() to check existence without catching ENOENT specifically
   * - Creates directory recursively if it doesn't exist
   * - Idempotent: safe to call multiple times
   *
   * **Edge Cases:**
   * - Catches all access errors (not just ENOENT), treats any error as "doesn't exist"
   * - If directory exists but is not accessible, will attempt to create it anyway
   * - No permissions validation; mkdir may fail with insufficient permissions
   *
   * @throws {Error} If directory creation fails
   */
  private async ensureTmpDirectory(): Promise<void> {
    try {
      await access(this.tmpDir);
    } catch {
      // Directory doesn't exist or isn't accessible, create it
      await mkdir(this.tmpDir, { recursive: true });
      this.logger.info('Created temporary directory', { path: this.tmpDir });
    }
  }

  /**
   * Builds an sshpass SCP command for downloading a file.
   *
   * **Command Format:**
   * `sshpass -e scp user@host:/remote/path/file /local/path`
   *
   * **Security Notes:**
   * - `-e` flag reads password from SSHPASS environment variable
   * - No shell escaping is performed on paths (vulnerable to injection if user-controlled)
   * - Assumes remotePath doesn't end with trailing slash
   *
   * **Edge Cases:**
   * - Paths with spaces or special characters may cause command failures
   * - No validation of remote or local paths
   * - Multiple slashes in path (e.g., "//file") are passed as-is
   *
   * @param remoteFile - Filename on the remote server (not full path)
   * @param localPath - Absolute local path where file will be saved
   * @returns Shell command string ready for execution
   */
  private buildSshpassCommand(remoteFile: string, localPath: string): string {
    const { host, user, remotePath } = this.config;
    const remoteFilePath = `${remotePath}/${remoteFile}`;

    return `sshpass -e scp ${user}@${host}:${remoteFilePath} ${localPath}`;
  }

  /**
   * Lists all files in the remote Proxmox backup directory.
   *
   * **Behavior:**
   * - Executes `ls -1` on remote server to get one filename per line
   * - Filters out empty lines from output
   * - Returns only filenames, not full paths
   *
   * **Edge Cases:**
   * - No recursion: only lists files in the exact remotePath directory
   * - Includes subdirectories in the list (ls -1 doesn't distinguish)
   * - Symbolic links are included in results
   * - Empty directory returns empty array (not an error)
   * - No shell escaping on remotePath (vulnerable if user-controlled)
   *
   * @returns Array of filenames in the remote directory
   * @throws {Error} If SSH connection fails or command execution fails
   */
  async listRemoteFiles(): Promise<string[]> {
    const { host, user, remotePath } = this.config;

    const command = `sshpass -e ssh ${user}@${host} "ls -1 ${remotePath}"`;

    try {
      const stdout = execSync(command).toString();
      return stdout.trim().split('\n').filter(line => line.length > 0);
    } catch (error) {
      throw new Error(`Failed to list remote files: ${error}`);
    }
  }

  /**
   * Downloads a single file from the Proxmox server to the local tmp directory.
   *
   * **Behavior:**
   * - Creates tmp directory if it doesn't exist
   * - Downloads to tmp/filename (preserves original filename)
   * - Logs download start and completion
   *
   * **Edge Cases:**
   * - Overwrites existing local file without warning
   * - No progress reporting for large files
   * - No verification of file integrity or size
   * - Partial downloads on failure are not cleaned up
   * - No timeout on download operation
   *
   * @param remoteFileName - Name of the file on remote server (not full path)
   * @returns Absolute local path to the downloaded file
   * @throws {Error} If download fails for any reason (network, permissions, disk space, etc.)
   */
  async downloadFile(remoteFileName: string): Promise<string> {
    await this.ensureTmpDirectory();

    const localPath = join(this.tmpDir, remoteFileName);
    const command = this.buildSshpassCommand(remoteFileName, localPath);

    this.logger.info('Downloading file from remote server', { fileName: remoteFileName });

    try {
      execSync(command);
      this.logger.info('File download completed', { fileName: remoteFileName, localPath });
      return localPath;
    } catch (error) {
      throw new Error(`Failed to download ${remoteFileName}: ${error}`);
    }
  }

  /**
   * Downloads all files from the remote Proxmox backup directory.
   *
   * **Behavior:**
   * - Lists remote directory once, then downloads each file sequentially
   * - Continues downloading remaining files even if individual downloads fail
   * - Only returns successfully downloaded files
   * - Logs errors for failed downloads but doesn't throw
   *
   * **Edge Cases:**
   * - If listRemoteFiles() fails, the entire operation fails (no partial results)
   * - Files added to remote directory during download will not be included
   * - Downloads happen sequentially (no parallelization)
   * - Returns empty array if remote directory is empty
   * - Subdirectories in the listing will cause download failures (logged, not thrown)
   *
   * @returns Array of local paths to successfully downloaded files
   * @throws {Error} Only if listing remote files fails; individual download failures are logged
   */
  async downloadAllFiles(): Promise<string[]> {
    await this.ensureTmpDirectory();

    const files = await this.listRemoteFiles();
    this.logger.info('Remote files discovery completed', { fileCount: files.length });

    const downloadedFiles: string[] = [];

    for (const file of files) {
      try {
        const localPath = await this.downloadFile(file);
        downloadedFiles.push(localPath);
      } catch (error) {
        // Log error but continue with remaining files
        this.logger.error('File download failed', { fileName: file, error: String(error) });
      }
    }

    return downloadedFiles;
  }

  /**
   * Returns the absolute path to the temporary download directory.
   *
   * **Use Case:** Useful for passing to S3Uploader or for cleanup operations.
   *
   * @returns Absolute path to the tmp directory
   */
  getTmpDirectory(): string {
    return this.tmpDir;
  }

  /**
   * Returns the Proxmox server configuration.
   *
   * **Use Case:** Useful for cleanup operations that need to access the remote server.
   *
   * @returns Proxmox configuration object containing host, user, and remotePath
   */
  getConfig(): ProxmoxConfig {
    return this.config;
  }
}
