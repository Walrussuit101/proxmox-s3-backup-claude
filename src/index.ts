import { ProxmoxDownloader } from './ProxmoxDownloader';

async function main() {
  try {
    const downloader = new ProxmoxDownloader();

    console.log('Listing remote files...');
    const files = await downloader.listRemoteFiles();
    console.log('Remote files:', files);

    console.log('\nDownloading all files...');
    const downloadedFiles = await downloader.downloadAllFiles();
    console.log(`\nDownloaded ${downloadedFiles.length} files to ${downloader.getTmpDirectory()}`);
  } catch (error) {
    console.error('Error:', error);
    process.exit(1);
  }
}

main();
