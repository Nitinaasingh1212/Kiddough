const crypto = require('crypto');
const axios = require('axios');
const { config } = require('../config/env');
const { tryNormalizePhoneNumber } = require('../utils/phone');

const MIME_TO_EXT = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
};

function verifyWebhookSignature(rawBody, signatureHeader, appSecret = config.whatsapp.appSecret) {
  if (!appSecret || !signatureHeader || !rawBody) {
    return false;
  }

  const header = String(signatureHeader).trim();
  if (!header.startsWith('sha256=')) {
    return false;
  }

  const receivedHex = header.slice(7);
  const expectedHex = crypto
    .createHmac('sha256', appSecret)
    .update(Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody), 'utf8'))
    .digest('hex');

  const receivedBuf = Buffer.from(receivedHex, 'hex');
  const expectedBuf = Buffer.from(expectedHex, 'hex');

  if (receivedBuf.length !== expectedBuf.length || expectedBuf.length === 0) {
    return false;
  }

  return crypto.timingSafeEqual(receivedBuf, expectedBuf);
}

function buildFallbackFilename(messageId, mimeType, originalFilename) {
  if (originalFilename && String(originalFilename).trim()) {
    return String(originalFilename).trim();
  }
  const ext = MIME_TO_EXT[String(mimeType || '').toLowerCase()] || 'bin';
  const shortId = String(messageId || Date.now()).replace(/[^a-zA-Z0-9_-]/g, '').slice(-12);
  return `whatsapp-bill-${shortId}.${ext}`;
}

function extractIncomingMessages(payload = {}) {
  const messages = [];
  const entries = Array.isArray(payload.entry) ? payload.entry : [];

  for (const entry of entries) {
    const changes = Array.isArray(entry.changes) ? entry.changes : [];
    for (const change of changes) {
      const value = change?.value || {};
      const contacts = Array.isArray(value.contacts) ? value.contacts : [];
      const rawMessages = Array.isArray(value.messages) ? value.messages : [];

      for (const msg of rawMessages) {
        const senderRaw = msg.from || contacts[0]?.wa_id || '';
        const senderNumber = tryNormalizePhoneNumber(senderRaw) || String(senderRaw);
        const contactName =
          contacts.find((c) => c.wa_id === msg.from)?.profile?.name ||
          contacts[0]?.profile?.name ||
          null;

        const msgType = msg.type || 'unknown';
        const mediaObj =
          msgType === 'document'
            ? msg.document
            : msgType === 'image'
              ? msg.image
              : msg[msgType] || null;

        const mimeType = mediaObj?.mime_type ? String(mediaObj.mime_type).toLowerCase() : null;
        const mediaId = mediaObj?.id || null;
        const originalFilename = mediaId
          ? buildFallbackFilename(msg.id, mimeType, mediaObj?.filename)
          : null;

        const timestampMs = msg.timestamp
          ? Number(msg.timestamp) * 1000
          : Date.now();

        messages.push({
          whatsappMessageId: msg.id,
          senderNumber,
          contactName,
          messageType: msgType,
          mediaId,
          mimeType,
          originalFilename,
          sha256: mediaObj?.sha256 || null,
          receivedAt: new Date(Number.isFinite(timestampMs) ? timestampMs : Date.now()),
        });
      }
    }
  }

  return messages;
}

function createWhatsappService({ httpClient = axios } = {}) {
  async function getMediaInfo(mediaId, runtimeConfig = {}) {
    const accessToken = runtimeConfig.accessToken || config.whatsapp.accessToken;
    const graphVersion = runtimeConfig.graphVersion || config.whatsapp.graphVersion || 'v21.0';

    if (!accessToken) {
      const err = new Error('WHATSAPP_ACCESS_TOKEN is not configured');
      err.permanent = true;
      throw err;
    }

    try {
      const url = `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(mediaId)}`;
      const { data } = await httpClient.get(url, {
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
        timeout: 20000,
      });

      if (!data?.url) {
        const err = new Error('WhatsApp Graph API did not return a media download URL');
        err.permanent = false;
        throw err;
      }

      return {
        url: data.url,
        mimeType: data.mime_type ? String(data.mime_type).toLowerCase() : null,
        fileSize: data.file_size ? Number(data.file_size) : null,
        sha256: data.sha256 || null,
      };
    } catch (err) {
      const status = err.response?.status;
      const apiMsg = err.response?.data?.error?.message || err.message;
      const wrapped = new Error(`WhatsApp media metadata failed: ${apiMsg}`);
      wrapped.statusCode = status;
      // 401/403 token error or 404 expired/non-existent media -> retryable unless 400 invalid ID
      wrapped.permanent = status === 400;
      throw wrapped;
    }
  }

  async function downloadMedia(mediaUrl, { accessToken, maxBytes } = {}) {
    const token = accessToken || config.whatsapp.accessToken;
    if (!token) {
      const err = new Error('WHATSAPP_ACCESS_TOKEN is not configured');
      err.permanent = true;
      throw err;
    }

    try {
      const response = await httpClient.get(mediaUrl, {
        responseType: 'arraybuffer',
        headers: {
          Authorization: `Bearer ${token}`,
        },
        timeout: 60000,
        maxContentLength: maxBytes || Infinity,
        maxBodyLength: maxBytes || Infinity,
      });

      const buffer = Buffer.from(response.data);
      if (maxBytes && buffer.length > maxBytes) {
        const err = new Error(
          `Downloaded file exceeds maximum allowed size (${Math.round(maxBytes / (1024 * 1024))} MB)`
        );
        err.permanent = true;
        throw err;
      }

      return {
        buffer,
        contentType: response.headers?.['content-type'] || null,
        byteLength: buffer.length,
      };
    } catch (err) {
      if (err.permanent !== undefined) throw err;
      const status = err.response?.status;
      const wrapped = new Error(
        `WhatsApp media download failed${status ? ` (HTTP ${status})` : ''}: ${err.message}`
      );
      wrapped.statusCode = status;
      // Expired URL (401/403/404/410) is retryable because next retry fetches a fresh Graph URL
      wrapped.permanent = false;
      throw wrapped;
    }
  }

  async function sendTextMessage(toPhone, bodyText, runtimeConfig = {}) {
    const accessToken = runtimeConfig.accessToken || config.whatsapp.accessToken;
    const phoneNumberId = runtimeConfig.phoneNumberId || config.whatsapp.phoneNumberId;
    const graphVersion = runtimeConfig.graphVersion || config.whatsapp.graphVersion || 'v21.0';

    if (!accessToken || !phoneNumberId) {
      return { sent: false, skipped: true, reason: 'WhatsApp credentials not configured' };
    }

    const endpoint = `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(
      phoneNumberId
    )}/messages`;

    const { data } = await httpClient.post(
      endpoint,
      {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: toPhone,
        type: 'text',
        text: {
          preview_url: false,
          body: bodyText,
        },
      },
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        timeout: 15000,
      }
    );

    return { sent: true, messageId: data?.messages?.[0]?.id || null };
  }

  return {
    getMediaInfo,
    downloadMedia,
    sendTextMessage,
  };
}

const defaultWhatsappService = createWhatsappService();

module.exports = {
  MIME_TO_EXT,
  verifyWebhookSignature,
  buildFallbackFilename,
  extractIncomingMessages,
  createWhatsappService,
  defaultWhatsappService,
};
