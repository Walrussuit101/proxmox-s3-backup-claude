import { exec } from 'child_process';
import { promisify } from 'util';
import { mkdir, access } from 'fs/promises';
import { join } from 'path';
import { Logger } from './Logger';

const execAsync = promisify(exec);

export interface ProxmoxConfig {
  host: string;
  user: string;
  remotePath: string;
}

export class ProxmoxDownloader {
  private config: ProxmoxConfig;
  private tmpDir: string;
  private logger: Logger;

  constructor(logger: Logger) {
    this.logger = logger;
    this.config = this.loadConfig();
    this.tmpDir = join(__dirname, '..', 'tmp');
  }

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

  private async ensureTmpDirectory(): Promise<void> {
    try {
      await access(this.tmpDir);
    } catch {
      await mkdir(this.tmpDir, { recursive: true });
      this.logger.info('Created temporary directory', { path: this.tmpDir });
    }
  }

  private buildSshpassCommand(remoteFile: string, localPath: string): string {
    const { host, user, remotePath } = this.config;
    const remoteFilePath = `${remotePath}/${remoteFile}`;

    return `sshpass -e scp ${user}@${host}:${remoteFilePath} ${localPath}`;
  }

  async listRemoteFiles(): Promise<string[]> {
    const { host, user, remotePath } = this.config;

    const command = `sshpass -e ssh ${user}@${host} "ls -1 ${remotePath}"`;

    try {
      const { stdout } = await execAsync(command);
      return stdout.trim().split('\n').filter(line => line.length > 0);
    } catch (error) {
      throw new Error(`Failed to list remote files: ${error}`);
    }
  }

  async downloadFile(remoteFileName: string): Promise<string> {
    await this.ensureTmpDirectory();

    const localPath = join(this.tmpDir, remoteFileName);
    const command = this.buildSshpassCommand(remoteFileName, localPath);

    this.logger.info('Downloading file from remote server', { fileName: remoteFileName });

    try {
      await execAsync(command);
      this.logger.info('File download completed', { fileName: remoteFileName, localPath });
      return localPath;
    } catch (error) {
      throw new Error(`Failed to download ${remoteFileName}: ${error}`);
    }
  }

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
        this.logger.error('File download failed', { fileName: file, error: String(error) });
      }
    }

    return downloadedFiles;
  }

  getTmpDirectory(): string {
    return this.tmpDir;
  }
}
