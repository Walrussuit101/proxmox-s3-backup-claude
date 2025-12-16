import { ProxmoxDownloader } from './services/ProxmoxDownloader';
import { S3Uploader } from './services/S3Uploader';
import { Logger } from './services/Logger';
import { FileCleanup } from './services/FileCleanup';

async function main() {
  const logger = new Logger();
  await logger.initialize();

  try {
    const downloader = new ProxmoxDownloader(logger);
    const uploader = new S3Uploader(logger);
    const cleanup = new FileCleanup(logger, downloader.getConfig());

    logger.info('Starting remote file listing operation');
    const files = await downloader.listRemoteFiles();
    logger.info('Remote file listing completed', { files });

    logger.info('Starting file download operation');
    const downloadedFiles = await downloader.downloadAllFiles();
    logger.info('File download operation completed', {
      downloadedCount: downloadedFiles.length,
      directory: downloader.getTmpDirectory()
    });

    logger.info('Starting S3 upload operation');
    const uploadedKeys = await uploader.uploadAllFiles();
    logger.info('S3 upload operation completed', {
      uploadedCount: uploadedKeys.length,
      keys: uploadedKeys
    });

    logger.info('Starting file cleanup operation');
    await cleanup.cleanupFiles(downloadedFiles, uploadedKeys);
    logger.info('File cleanup operation completed');

    await logger.close();
  } catch (error) {
    logger.error('Operation failed', { error: String(error) });
    await logger.close();
    process.exit(1);
  }
}

main();
