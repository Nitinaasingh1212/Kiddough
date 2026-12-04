const { Readable } = require('stream');
const { createDriveClient } = require('../config/googleDrive');
const { config } = require('../config/env');

const folderLocks = new Map();

function sanitizeDriveName(input, fallback = 'Unknown') {
  const cleaned = String(input || '')
    .replace(/[\\/:*?"<>|]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.slice(0, 120) || fallback;
}

function escapeDriveQuery(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

async function withFolderLock(lockKey, fn) {
  const prev = folderLocks.get(lockKey) || Promise.resolve();
  let release;
  const current = new Promise((resolve) => {
    release = resolve;
  });
  folderLocks.set(lockKey, prev.then(() => current));

  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (folderLocks.get(lockKey) === current) {
      folderLocks.delete(lockKey);
    }
  }
}

function createGoogleDriveService({ driveClientFactory = createDriveClient } = {}) {
  async function findOrCreateFolder(drive, folderName, parentId) {
    const safeName = sanitizeDriveName(folderName, 'Folder');
    const lockKey = `${parentId}:${safeName}`;

    return withFolderLock(lockKey, async () => {
      const q = [
        `name = '${escapeDriveQuery(safeName)}'`,
        "mimeType = 'application/vnd.google-apps.folder'",
        `'${escapeDriveQuery(parentId)}' in parents`,
        'trashed = false',
      ].join(' and ');

      const listRes = await drive.files.list({
        q,
        fields: 'files(id, name)',
        spaces: 'drive',
        pageSize: 1,
        supportsAllDrives: true,
        includeItemsFromAllDrives: true,
      });

      const existing = listRes?.data?.files?.[0];
      if (existing) {
        return existing.id;
      }

      const createRes = await drive.files.create({
        requestBody: {
          name: safeName,
          mimeType: 'application/vnd.google-apps.folder',
          parents: [parentId],
        },
        fields: 'id, name',
        supportsAllDrives: true,
      });

      return createRes.data.id;
    });
  }

  async function ensureFolderHierarchy(
    drive,
    { rootFolderId, destinationFolder = 'Business Bills', receivedAt = new Date(), staffName }
  ) {
    if (!rootFolderId) {
      const err = new Error('GOOGLE_DRIVE_FOLDER_ID is not configured');
      err.permanent = true;
      throw err;
    }

    const dt = new Date(receivedAt);
    const year = String(dt.getUTCFullYear());
    const month = String(dt.getUTCMonth() + 1).padStart(2, '0');
    const staffFolder = sanitizeDriveName(staffName, 'Authorized-Staff').replace(/\s+/g, '-');

    let parentId = rootFolderId;
    const segments = [];

    if (destinationFolder && String(destinationFolder).trim()) {
      segments.push(sanitizeDriveName(destinationFolder));
    }
    segments.push(year, month, staffFolder);

    for (const segment of segments) {
      parentId = await findOrCreateFolder(drive, segment, parentId);
    }

    return {
      targetFolderId: parentId,
      folderPath: segments.join('/'),
    };
  }

  async function findExistingFileByMessageId(drive, folderId, whatsappMessageId) {
    const q = [
      `'${escapeDriveQuery(folderId)}' in parents`,
      `appProperties has { key='whatsappMessageId' and value='${escapeDriveQuery(whatsappMessageId)}' }`,
      'trashed = false',
    ].join(' and ');

    const res = await drive.files.list({
      q,
      fields: 'files(id, name, webViewLink, size, mimeType)',
      pageSize: 1,
      supportsAllDrives: true,
      includeItemsFromAllDrives: true,
    });

    return res?.data?.files?.[0] || null;
  }

  async function uploadBillFile({
    buffer,
    filename,
    mimeType,
    receivedAt,
    staffName,
    senderNumber,
    whatsappMessageId,
    billReference,
    rootFolderId = config.googleDrive.rootFolderId,
    destinationFolder = 'Business Bills',
  }) {
    const drive = driveClientFactory();

    const { targetFolderId, folderPath } = await ensureFolderHierarchy(drive, {
      rootFolderId,
      destinationFolder,
      receivedAt,
      staffName,
    });

    const existing = await findExistingFileByMessageId(drive, targetFolderId, whatsappMessageId);
    if (existing) {
      return {
        fileId: existing.id,
        webViewLink: existing.webViewLink || `https://drive.google.com/file/d/${existing.id}/view`,
        storedFilename: existing.name,
        folderPath,
        deduplicated: true,
      };
    }

    const safeFilename = sanitizeDriveName(filename, `bill-${billReference || Date.now()}`);
    const uploadedAtIso = new Date().toISOString();
    const description = [
      `Reference: ${billReference || 'N/A'}`,
      `Staff: ${staffName || 'Authorized Staff'}`,
      `Sender WhatsApp: ${senderNumber}`,
      `MIME Type: ${mimeType}`,
      `WhatsApp Message ID: ${whatsappMessageId}`,
      `Uploaded At: ${uploadedAtIso}`,
    ].join('\n');

    const createRes = await drive.files.create({
      requestBody: {
        name: safeFilename,
        parents: [targetFolderId],
        description,
        appProperties: {
          whatsappMessageId: String(whatsappMessageId),
          senderNumber: String(senderNumber),
          billReference: String(billReference || ''),
        },
      },
      media: {
        mimeType,
        body: Readable.from(buffer),
      },
      fields: 'id, name, webViewLink, mimeType, size',
      supportsAllDrives: true,
    });

    const file = createRes.data;
    return {
      fileId: file.id,
      webViewLink: file.webViewLink || `https://drive.google.com/file/d/${file.id}/view`,
      storedFilename: file.name || safeFilename,
      folderPath,
      deduplicated: false,
    };
  }

  async function downloadDriveFileStream(fileId) {
    const drive = driveClientFactory();
    const meta = await drive.files.get({
      fileId,
      fields: 'id, name, mimeType, size',
      supportsAllDrives: true,
    });

    const media = await drive.files.get(
      {
        fileId,
        alt: 'media',
        supportsAllDrives: true,
      },
      { responseType: 'stream' }
    );

    return {
      metadata: meta.data,
      stream: media.data,
    };
  }

  return {
    findOrCreateFolder,
    ensureFolderHierarchy,
    findExistingFileByMessageId,
    uploadBillFile,
    downloadDriveFileStream,
  };
}

const defaultGoogleDriveService = createGoogleDriveService();

module.exports = {
  sanitizeDriveName,
  escapeDriveQuery,
  createGoogleDriveService,
  defaultGoogleDriveService,
};
