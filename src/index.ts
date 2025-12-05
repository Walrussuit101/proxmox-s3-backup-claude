import { ProxmoxDownloader } from './ProxmoxDownloader';
import { S3Uploader } from './S3Uploader';

async function main() {
  try {
    const downloader = new ProxmoxDownloader();
    const uploader = new S3Uploader();

    console.log('Listing remote files...');
    const files = await downloader.listRemoteFiles();
    console.log('Remote files:', files);

    console.log('\nDownloading all files...');
    const downloadedFiles = await downloader.downloadAllFiles();
    console.log(`\nDownloaded ${downloadedFiles.length} files to ${downloader.getTmpDirectory()}`);

    console.log('\nUploading files to S3...');
    const uploadedKeys = await uploader.uploadAllFiles();
    console.log(`\nSuccessfully uploaded ${uploadedKeys.length} files to S3`);
    console.log('Uploaded files:', uploadedKeys);
  } catch (error) {
    console.error('Error:', error);
    process.exit(1);
  }
}

main();
