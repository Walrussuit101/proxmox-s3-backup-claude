import { createWriteStream, WriteStream } from 'fs';
import { mkdir } from 'fs/promises';
import { join } from 'path';

enum LogLevel {
  INFO = 'INFO',
  WARN = 'WARN',
  ERROR = 'ERROR',
}

export class Logger {
  private logStream: WriteStream | null = null;
  private logFilePath: string;
  private logsDir: string;

  constructor() {
    const timestamp = this.generateTimestamp();
    this.logsDir = join(__dirname, '..', 'logs');
    this.logFilePath = join(this.logsDir, `${timestamp}.log`);
  }

  private generateTimestamp(): string {
    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    const hours = String(now.getHours()).padStart(2, '0');
    const minutes = String(now.getMinutes()).padStart(2, '0');
    const seconds = String(now.getSeconds()).padStart(2, '0');

    return `${year}-${month}-${day}_${hours}-${minutes}-${seconds}`;
  }

  private formatLogEntry(level: LogLevel, message: string, data?: any): string {
    const timestamp = new Date().toISOString();
    const dataStr = data !== undefined ? ` ${JSON.stringify(data)}` : '';
    return `[${timestamp}] [${level}] ${message}${dataStr}\n`;
  }

  async initialize(): Promise<void> {
    try {
      await mkdir(this.logsDir, { recursive: true });
      this.logStream = createWriteStream(this.logFilePath, { flags: 'a' });
    } catch (error) {
      throw new Error(`Failed to initialize logger: ${error}`);
    }
  }

  private writeLog(level: LogLevel, message: string, data?: any): void {
    const logEntry = this.formatLogEntry(level, message, data);

    if (this.logStream) {
      this.logStream.write(logEntry);
    }

    // Also output to console for real-time monitoring
    if (level === LogLevel.ERROR) {
      console.error(logEntry.trim());
    } else {
      console.log(logEntry.trim());
    }
  }

  info(message: string, data?: any): void {
    this.writeLog(LogLevel.INFO, message, data);
  }

  warn(message: string, data?: any): void {
    this.writeLog(LogLevel.WARN, message, data);
  }

  error(message: string, data?: any): void {
    this.writeLog(LogLevel.ERROR, message, data);
  }

  async close(): Promise<void> {
    return new Promise((resolve, reject) => {
      if (this.logStream) {
        this.logStream.end(() => {
          resolve();
        });
      } else {
        resolve();
      }
    });
  }
}
