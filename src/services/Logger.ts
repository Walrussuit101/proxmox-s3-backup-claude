import { createWriteStream, WriteStream } from 'fs';
import { mkdir } from 'fs/promises';
import { join } from 'path';

/**
 * Log levels supported by the Logger.
 * Used to categorize log messages by severity.
 */
enum LogLevel {
  INFO = 'INFO',
  WARN = 'WARN',
  ERROR = 'ERROR',
}

/**
 * File-based logger that writes logs to timestamped files and outputs to console.
 *
 * **Usage:**
 * ```typescript
 * const logger = new Logger('./logs'); // Optional: specify log directory
 * await logger.initialize(); // Must call before logging
 * logger.info('Backup started', { vmid: 100 });
 * await logger.close(); // Call when done to flush buffers
 * ```
 *
 * **Features:**
 * - Creates timestamped log files in specified directory (defaults to '../logs')
 * - Writes to both file and console simultaneously
 * - Supports structured logging with optional data objects
 * - ISO 8601 timestamps for each log entry
 *
 * **Edge Cases:**
 * - If `initialize()` is not called, logs only go to console (logStream remains null)
 * - Multiple Logger instances create separate log files (one per instantiation time)
 * - File writes are asynchronous; call `close()` to ensure all data is flushed
 */
export class Logger {
  private logStream: WriteStream | null = null;
  private logFilePath: string;
  private logsDir: string;

  /**
   * Creates a new Logger instance with a timestamped log file path.
   *
   * **Note:** The log file is not created until `initialize()` is called.
   * The timestamp is generated at construction time, so multiple instances
   * created in the same second will have the same filename (last one wins).
   *
   * @param logDir - Optional directory path for log files. Defaults to '../logs' relative to module location.
   */
  constructor(logDir?: string) {
    const timestamp = this.generateTimestamp();
    this.logsDir = logDir ?? join(__dirname, '..', '..', 'logs');
    this.logFilePath = join(this.logsDir, `${timestamp}.log`);
  }

  /**
   * Generates a timestamp string for log filenames.
   * Format: YYYY-MM-DD_HH-MM-SS (e.g., "2025-12-11_14-30-45")
   *
   * **Edge Case:** No milliseconds are included, so multiple Logger instances
   * created within the same second will generate the same filename.
   *
   * @returns Formatted timestamp string safe for use in filenames
   */
  private generateTimestamp(): string {
    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, '0'); // +1 because months are 0-indexed
    const day = String(now.getDate()).padStart(2, '0');
    const hours = String(now.getHours()).padStart(2, '0');
    const minutes = String(now.getMinutes()).padStart(2, '0');
    const seconds = String(now.getSeconds()).padStart(2, '0');

    return `${year}-${month}-${day}_${hours}-${minutes}-${seconds}`;
  }

  /**
   * Formats a log entry with timestamp, level, message, and optional data.
   * Format: [ISO8601_TIMESTAMP] [LEVEL] message {optional_json_data}\n
   *
   * **Edge Cases:**
   * - Circular references in `data` will throw an error during JSON.stringify
   * - Large objects in `data` may produce very long log lines
   * - `undefined` data is omitted; `null` is serialized as "null"
   *
   * @param level - The severity level of the log entry
   * @param message - Human-readable log message
   * @param data - Optional structured data to include (will be JSON stringified)
   * @returns Formatted log entry string with trailing newline
   */
  private formatLogEntry(level: LogLevel, message: string, data?: any): string {
    const timestamp = new Date().toISOString();
    const dataStr = data !== undefined ? ` ${JSON.stringify(data)}` : '';
    return `[${timestamp}] [${level}] ${message}${dataStr}\n`;
  }

  /**
   * Initializes the logger by creating the logs directory and opening the log file.
   *
   * **Must be called before logging to enable file output.**
   * If not called, logs will only appear in the console.
   *
   * **Edge Cases:**
   * - NOT safe to call twice: calling on an already-initialized logger creates a new stream without closing the old one (resource leak)
   * - Creates parent directories recursively if they don't exist
   * - Uses append mode ('a'), so won't overwrite existing log files
   * - If two loggers have the same filename, they will both append to the same file
   *
   * @throws {Error} If directory creation or file stream creation fails
   */
  async initialize(): Promise<void> {
    try {
      // Create logs directory if it doesn't exist (recursive: true makes this idempotent)
      await mkdir(this.logsDir, { recursive: true });
      // Open file in append mode so we don't overwrite existing logs
      this.logStream = createWriteStream(this.logFilePath, { flags: 'a' });
    } catch (error) {
      throw new Error(`Failed to initialize logger: ${error}`);
    }
  }

  /**
   * Core logging method that writes to both file and console.
   *
   * **Behavior:**
   * - Always writes to console (stderr for ERROR, stdout for INFO/WARN)
   * - Only writes to file if `initialize()` was called successfully
   * - File writes are buffered and asynchronous (no backpressure handling)
   *
   * **Edge Cases:**
   * - If logStream is null, silently skips file write (logs still go to console)
   * - No error handling for write failures (errors are emitted on the stream)
   * - Circular references in `data` will throw during JSON.stringify
   *
   * @param level - The severity level of the log entry
   * @param message - Human-readable log message
   * @param data - Optional structured data to log
   */
  private writeLog(level: LogLevel, message: string, data?: any): void {
    const logEntry = this.formatLogEntry(level, message, data);

    // Write to file if stream is available
    if (this.logStream) {
      this.logStream.write(logEntry);
    }

    // Also output to console for real-time monitoring
    // Use console.error for ERROR level to write to stderr
    if (level === LogLevel.ERROR) {
      console.error(logEntry.trim());
    } else {
      console.log(logEntry.trim());
    }
  }

  /**
   * Logs an informational message.
   * Use for general status updates and non-critical information.
   *
   * @param message - Human-readable log message
   * @param data - Optional structured data to include
   */
  info(message: string, data?: any): void {
    this.writeLog(LogLevel.INFO, message, data);
  }

  /**
   * Logs a warning message.
   * Use for potentially problematic situations that don't prevent operation.
   *
   * @param message - Human-readable log message
   * @param data - Optional structured data to include
   */
  warn(message: string, data?: any): void {
    this.writeLog(LogLevel.WARN, message, data);
  }

  /**
   * Logs an error message.
   * Use for errors and exceptions. Writes to stderr instead of stdout.
   *
   * @param message - Human-readable log message
   * @param data - Optional structured data (e.g., error stack traces)
   */
  error(message: string, data?: any): void {
    this.writeLog(LogLevel.ERROR, message, data);
  }

  /**
   * Closes the log file stream and flushes any buffered data.
   *
   * **Important:** Always call this before application exit to ensure
   * all log data is written to disk. Buffered data may be lost if the
   * process exits without calling close().
   *
   * **Edge Cases:**
   * - Calling multiple times will attempt to end an already-ended stream (behavior depends on Node.js stream implementation)
   * - Safe to call if `initialize()` was never called (no-op)
   * - Does not reject on errors (stream errors should be handled separately)
   *
   * @returns Promise that resolves when the stream is fully closed
   */
  async close(): Promise<void> {
    return new Promise((resolve, reject) => {
      if (this.logStream) {
        // End the stream and wait for it to finish flushing
        this.logStream.end(() => {
          resolve();
        });
      } else {
        // No stream to close, resolve immediately
        resolve();
      }
    });
  }
}
