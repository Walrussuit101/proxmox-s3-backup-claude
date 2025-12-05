import { exec } from 'child_process';
import { promisify } from 'util';
import { mkdir, access } from 'fs/promises';
import { join } from 'path';

const execAsync = promisify(exec);

export interface ProxmoxConfig {
  host: string;
  user: string;
  password: string;
  remotePath: string;
}

export class ProxmoxDownloader {
  private config: ProxmoxConfig;
  private tmpDir: string;

  constructor() {
    this.config = this.loadConfig();
    this.tmpDir = join(process.cwd(), 'tmp');
  }

  private loadConfig(): ProxmoxConfig {
    const host = process.env.PROXMOX_HOST;
    const user = process.env.PROXMOX_USER;
    const password = process.env.PROXMOX_PASSWORD;
    const remotePath = process.env.PROXMOX_REMOTE_PATH;

    if (!host || !user || !password || !remotePath) {
      throw new Error(
        'Missing required environment variables. Please check your .env file.'
      );
    }

    return {
      host,
      user,
      password,
      remotePath,
    };
  }

  private async ensureTmpDirectory(): Promise<void> {
    try {
      await access(this.tmpDir);
    } catch {
      await mkdir(this.tmpDir, { recursive: true });
      console.log(`Created tmp directory: ${this.tmpDir}`);
    }
  }

  private buildSshpassCommand(remoteFile: string, localPath: string): string {
    const { host, user, password, remotePath } = this.config;
    const remoteFilePath = `${remotePath}/${remoteFile}`;

    return `sshpass -p${password} scp ${user}@${host}:${remoteFilePath} ${localPath}`;
  }

  async listRemoteFiles(): Promise<string[]> {
    const { host, user, password, remotePath } = this.config;

    const command = `sshpass -p${password} ssh ${user}@${host} "ls -1 ${remotePath}"`;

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

    console.log(`Downloading ${remoteFileName}...`);

    try {
      await execAsync(command);
      console.log(`Successfully downloaded ${remoteFileName} to ${localPath}`);
      return localPath;
    } catch (error) {
      throw new Error(`Failed to download ${remoteFileName}: ${error}`);
    }
  }

  async downloadAllFiles(): Promise<string[]> {
    await this.ensureTmpDirectory();

    const files = await this.listRemoteFiles();
    console.log(`Found ${files.length} files on remote server`);

    const downloadedFiles: string[] = [];

    for (const file of files) {
      try {
        const localPath = await this.downloadFile(file);
        downloadedFiles.push(localPath);
      } catch (error) {
        console.error(`Error downloading ${file}:`, error);
      }
    }

    return downloadedFiles;
  }

  getTmpDirectory(): string {
    return this.tmpDir;
  }
}
