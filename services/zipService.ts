
import JSZip from 'jszip';
import { RepoFile } from '../types';

/**
 * Processes an uploaded ZIP file into an array of RepoFile objects.
 */
export const processZipFile = async (file: File): Promise<RepoFile[]> => {
  const zip = new JSZip();
  const contents = await zip.loadAsync(file);
  const files: RepoFile[] = [];

  const relevantExtensions = [
    '.js', '.jsx', '.ts', '.tsx', '.py', '.go', '.java', '.c', '.cpp', '.h', '.hpp', 
    '.rs', '.php', '.rb', '.json', '.yml', '.yaml', '.md', '.css', '.html', '.sh'
  ];

  const ignoredDirs = ['node_modules', '.git', 'dist', 'build', 'vendor', 'out', 'target', '.next'];

  const promises: Promise<void>[] = [];

  contents.forEach((relativePath, zipEntry) => {
    if (zipEntry.dir) return;

    const pathParts = relativePath.split('/');
    if (pathParts.some(part => ignoredDirs.includes(part))) return;

    const ext = relativePath.substring(relativePath.lastIndexOf('.'));
    if (relevantExtensions.includes(ext) || relativePath.toLowerCase().includes('config')) {
      promises.push(
        zipEntry.async('string').then(content => {
          files.push({
            path: relativePath,
            content: content.slice(0, 30000),
            type: 'file'
          });
        })
      );
    }
  });

  await Promise.all(promises);
  return files;
};

/**
 * Packs an array of RepoFile objects back into a ZIP Blob.
 */
export const packToZip = async (files: RepoFile[]): Promise<Blob> => {
  const zip = new JSZip();
  files.forEach(file => {
    zip.file(file.path, file.content);
  });
  return await zip.generateAsync({ type: 'blob' });
};
