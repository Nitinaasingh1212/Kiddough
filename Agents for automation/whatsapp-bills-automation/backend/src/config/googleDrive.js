const fs = require('fs');
const path = require('path');
const { google } = require('googleapis');
const { config } = require('./env');

const DRIVE_SCOPES = ['https://www.googleapis.com/auth/drive'];

function parseServiceAccountCredentials(rawValue = config.googleDrive.serviceAccountJson) {
  if (!rawValue || !String(rawValue).trim()) {
    return null;
  }

  const trimmed = String(rawValue).trim();

  if (trimmed.startsWith('{')) {
    return JSON.parse(trimmed);
  }

  const resolvedPath = path.isAbsolute(trimmed)
    ? trimmed
    : path.resolve(process.cwd(), trimmed);

  if (fs.existsSync(resolvedPath)) {
    const fileContent = fs.readFileSync(resolvedPath, 'utf8');
    return JSON.parse(fileContent);
  }

  const decoded = Buffer.from(trimmed, 'base64').toString('utf8');
  if (decoded.trim().startsWith('{')) {
    return JSON.parse(decoded);
  }

  throw new Error('GOOGLE_SERVICE_ACCOUNT_JSON must be valid JSON, base64 JSON, or an existing JSON file path');
}

function getDriveConfigStatus() {
  try {
    const credentials = parseServiceAccountCredentials();
    return {
      configured: Boolean(credentials && config.googleDrive.rootFolderId),
      hasCredentials: Boolean(credentials),
      hasRootFolderId: Boolean(config.googleDrive.rootFolderId),
      clientEmail: credentials?.client_email || null,
    };
  } catch (err) {
    return {
      configured: false,
      hasCredentials: false,
      hasRootFolderId: Boolean(config.googleDrive.rootFolderId),
      error: err.message,
    };
  }
}

function createDriveClient() {
  const credentials = parseServiceAccountCredentials();
  if (!credentials) {
    throw new Error('Google Drive service account credentials are not configured');
  }

  const auth = new google.auth.GoogleAuth({
    credentials,
    scopes: DRIVE_SCOPES,
  });

  return google.drive({ version: 'v3', auth });
}

module.exports = {
  DRIVE_SCOPES,
  parseServiceAccountCredentials,
  getDriveConfigStatus,
  createDriveClient,
};
