const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const express = require('express');
const request = require('supertest');

process.env.NODE_ENV = 'test';

const { createWebhookController } = require('../src/controllers/webhookController');
const createWebhookRouter = require('../src/routes/webhookRoutes');
const { createBillService, computeBackoffSeconds } = require('../src/services/billService');
const { createGoogleDriveService } = require('../src/services/googleDriveService');
const { createBillQueueWorker } = require('../src/jobs/billQueueWorker');
const { errorHandler } = require('../src/middleware/errorHandler');

function signPayload(payloadObj, secret) {
  const raw = Buffer.from(JSON.stringify(payloadObj), 'utf8');
  const sig = crypto.createHmac('sha256', secret).update(raw).digest('hex');
  return { raw, header: `sha256=${sig}` };
}

function createMockRepos(initialStaff = []) {
  const staff = [...initialStaff];
  const bills = [];
  const webhookEvents = [];
  const jobs = [];
  let billSeq = 1;
  let jobSeq = 1;

  const staffModel = {
    async findByPhoneNumber(phone) {
      return staff.find((s) => s.phone_number === phone) || null;
    },
  };

  const webhookEventModel = {
    async createIfNotExists(ev) {
      if (webhookEvents.some((x) => x.event_id === ev.eventId)) {
        return { inserted: false, id: null };
      }
      const record = {
        id: webhookEvents.length + 1,
        event_id: ev.eventId,
        event_type: ev.eventType,
        sender_number: ev.senderNumber,
        payload_summary: ev.payloadSummary,
        processing_status: ev.processingStatus,
        error_message: ev.errorMessage || null,
      };
      webhookEvents.push(record);
      return { inserted: true, id: record.id };
    },
    async updateStatus(eventId, status, err = null) {
      const ev = webhookEvents.find((x) => x.event_id === eventId);
      if (ev) {
        ev.processing_status = status;
        ev.error_message = err;
      }
    },
  };

  const billModel = {
    async findById(id) {
      const b = bills.find((x) => x.id === Number(id));
      if (!b) return null;
      const member = staff.find((s) => s.id === b.staff_id);
      return { ...b, staff_name: member?.name || null };
    },
    async createBillRecord(data) {
      if (bills.some((b) => b.whatsapp_message_id === data.whatsappMessageId)) {
        const existing = bills.find((b) => b.whatsapp_message_id === data.whatsappMessageId);
        return { created: false, billId: existing.id };
      }
      const id = billSeq++;
      const billReference = `BILL-${1000 + id}`;
      bills.push({
        id,
        bill_reference: billReference,
        whatsapp_message_id: data.whatsappMessageId,
        staff_id: data.staffId,
        sender_number: data.senderNumber,
        original_filename: data.originalFilename,
        stored_filename: null,
        mime_type: data.mimeType,
        file_size: null,
        google_drive_file_id: null,
        google_drive_url: null,
        status: data.status,
        error_message: data.errorMessage || null,
        retry_count: 0,
        received_at: data.receivedAt,
        uploaded_at: null,
      });
      return { created: true, billId: id, billReference };
    },
    async updateBill(id, fields) {
      const b = bills.find((x) => x.id === Number(id));
      if (!b) return null;
      Object.assign(b, fields);
      return b;
    },
  };

  const jobModel = {
    async enqueueJob({ billId, whatsappMessageId, mediaId, payload, maxAttempts = 5 }) {
      const existing = jobs.find((j) => j.whatsapp_message_id === whatsappMessageId);
      if (existing) return existing;
      const job = {
        id: jobSeq++,
        bill_id: billId,
        whatsapp_message_id: whatsappMessageId,
        media_id: mediaId,
        payload_json: payload,
        status: 'QUEUED',
        attempts: 0,
        max_attempts: maxAttempts,
        next_run_at: new Date(),
        last_error: null,
      };
      jobs.push(job);
      return job;
    },
    async claimNextDueJob() {
      const next = jobs.find((j) => j.status === 'QUEUED');
      if (!next) return null;
      next.status = 'PROCESSING';
      next.attempts += 1;
      return next;
    },
    async markCompleted(jobId) {
      const j = jobs.find((x) => x.id === jobId);
      if (j) j.status = 'COMPLETED';
    },
    async scheduleRetry(jobId, errorMessage, delaySeconds) {
      const j = jobs.find((x) => x.id === jobId);
      if (j) {
        j.status = 'QUEUED';
        j.last_error = errorMessage;
        j.next_run_at = new Date(Date.now() + delaySeconds * 1000);
      }
    },
    async markPermanentFailure(jobId, errorMessage) {
      const j = jobs.find((x) => x.id === jobId);
      if (j) {
        j.status = 'FAILED';
        j.last_error = errorMessage;
      }
    },
  };

  const settingsModel = {
    async getRuntimeSettings() {
      return {
        whatsapp_phone_number_id: 'phone-id-123',
        meta_graph_version: 'v21.0',
        google_drive_folder_id: 'drive-root-123',
        google_drive_destination_folder: 'Business Bills',
        max_file_size_mb: 15,
        allowed_mime_types: ['application/pdf', 'image/jpeg', 'image/jpg', 'image/png'],
        require_registered_staff: true,
        enable_whatsapp_confirmations: true,
      };
    },
  };

  return { staff, bills, webhookEvents, jobs, staffModel, webhookEventModel, billModel, jobModel, settingsModel };
}

function createFakeDriveClient() {
  const folders = [];
  const uploadedFiles = [];
  let seq = 1;

  const client = {
    files: {
      async list({ q }) {
        if (q.includes("mimeType = 'application/vnd.google-apps.folder'")) {
          const nameMatch = q.match(/name = '([^']+)'/);
          const parentMatch = q.match(/'([^']+)' in parents/);
          const found = folders.filter(
            (f) => f.name === nameMatch?.[1] && f.parentId === parentMatch?.[1]
          );
          return { data: { files: found.map((f) => ({ id: f.id, name: f.name })) } };
        }
        const msgMatch = q.match(/value='([^']+)'/);
        const foundFile = uploadedFiles.find((f) => f.whatsappMessageId === msgMatch?.[1]);
        return { data: { files: foundFile ? [foundFile] : [] } };
      },
      async create({ requestBody }) {
        if (requestBody.mimeType === 'application/vnd.google-apps.folder') {
          const folder = {
            id: `folder-${seq++}`,
            name: requestBody.name,
            parentId: requestBody.parents[0],
          };
          folders.push(folder);
          return { data: folder };
        }
        const file = {
          id: `drive-file-${seq++}`,
          name: requestBody.name,
          parents: requestBody.parents,
          description: requestBody.description,
          whatsappMessageId: requestBody.appProperties?.whatsappMessageId,
          webViewLink: `https://drive.google.com/file/d/drive-file-${seq - 1}/view`,
        };
        uploadedFiles.push(file);
        return { data: file };
      },
    },
  };

  return { client, folders, uploadedFiles };
}

test('Phase 3: GET /webhook verification and POST /webhook signature security', async () => {
  const repos = createMockRepos();
  const billService = createBillService(repos);
  const controller = createWebhookController({
    billService,
    worker: null,
    verifyToken: 'my_verify_token',
    appSecret: 'my_meta_app_secret',
  });

  const app = express();
  app.use(
    express.json({
      verify: (req, _res, buf) => {
        req.rawBody = buf;
      },
    })
  );
  app.use('/webhook', createWebhookRouter({ controller }));
  app.use(errorHandler);

  const okVerify = await request(app).get(
    '/webhook?hub.mode=subscribe&hub.verify_token=my_verify_token&hub.challenge=CHALLENGE_99'
  );
  assert.equal(okVerify.status, 200);
  assert.equal(okVerify.text, 'CHALLENGE_99');

  const badVerify = await request(app).get(
    '/webhook?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=CHALLENGE_99'
  );
  assert.equal(badVerify.status, 403);

  const badSig = await request(app)
    .post('/webhook')
    .set('x-hub-signature-256', 'sha256=deadbeef')
    .send({ object: 'whatsapp_business_account', entry: [] });
  assert.equal(badSig.status, 401);
});

test('Phase 3-5: PDF upload, image upload, duplicate protection, unauthorized sender, unsupported MIME', async () => {
  const repos = createMockRepos([
    { id: 10, name: 'Amit Patel', phone_number: '919876543210', department: 'Accounts', status: 'active' },
  ]);
  const fakeDrive = createFakeDriveClient();
  const driveService = createGoogleDriveService({ driveClientFactory: () => fakeDrive.client });

  const sentNotifications = [];
  const billService = createBillService({
    ...repos,
    whatsappService: {
      async getMediaInfo(mediaId) {
        return {
          url: `https://lookaside.fbsbx.com/media/${mediaId}`,
          mimeType: mediaId === 'media-img' ? 'image/jpeg' : 'application/pdf',
          fileSize: 2048,
        };
      },
      async downloadMedia() {
        return { buffer: Buffer.from('%PDF-1.4 mock'), byteLength: 13 };
      },
    },
    googleDriveService: driveService,
    notificationService: {
      async notifyUploadSuccess(msg) {
        sentNotifications.push({ type: 'success', ...msg });
      },
      async notifyUploadFailure(msg) {
        sentNotifications.push({ type: 'failure', ...msg });
      },
    },
  });

  const worker = createBillQueueWorker({ jobModel: repos.jobModel, billService });
  const appSecret = 'meta_secret_123';
  const controller = createWebhookController({
    billService,
    worker: null,
    verifyToken: 'verify_123',
    appSecret,
  });

  const app = express();
  app.use(
    express.json({
      verify: (req, _res, buf) => {
        req.rawBody = buf;
      },
    })
  );
  app.use('/webhook', createWebhookRouter({ controller }));

  async function postSigned(payload) {
    const { raw, header } = signPayload(payload, appSecret);
    return request(app)
      .post('/webhook')
      .set('Content-Type', 'application/json')
      .set('x-hub-signature-256', header)
      .send(raw.toString('utf8'));
  }

  // 1. Authorized PDF upload
  const pdfPayload = {
    object: 'whatsapp_business_account',
    entry: [
      {
        changes: [
          {
            value: {
              messages: [
                {
                  id: 'wamid.pdf.1',
                  from: '919876543210',
                  timestamp: String(Math.floor(new Date('2026-12-04T06:00:00Z').getTime() / 1000)),
                  type: 'document',
                  document: {
                    id: 'media-pdf',
                    mime_type: 'application/pdf',
                    filename: 'invoice-001.pdf',
                  },
                },
              ],
            },
          },
        ],
      },
    ],
  };

  const pdfRes = await postSigned(pdfPayload);
  assert.equal(pdfRes.status, 200);
  assert.equal(pdfRes.body.processed[0].outcome, 'QUEUED');

  // 2. Duplicate message rejected cleanly
  const dupRes = await postSigned(pdfPayload);
  assert.equal(dupRes.status, 200);
  assert.equal(dupRes.body.processed[0].outcome, 'DUPLICATE');

  // 3. Authorized image upload
  const imgRes = await postSigned({
    object: 'whatsapp_business_account',
    entry: [
      {
        changes: [
          {
            value: {
              messages: [
                {
                  id: 'wamid.img.2',
                  from: '919876543210',
                  timestamp: String(Math.floor(new Date('2026-12-04T07:00:00Z').getTime() / 1000)),
                  type: 'image',
                  image: {
                    id: 'media-img',
                    mime_type: 'image/jpeg',
                  },
                },
              ],
            },
          },
        ],
      },
    ],
  });
  assert.equal(imgRes.body.processed[0].outcome, 'QUEUED');

  // 4. Unauthorized sender rejected (never uploads to Drive)
  const unauthRes = await postSigned({
    object: 'whatsapp_business_account',
    entry: [
      {
        changes: [
          {
            value: {
              messages: [
                {
                  id: 'wamid.unauth.3',
                  from: '910000000000',
                  type: 'document',
                  document: {
                    id: 'media-bad',
                    mime_type: 'application/pdf',
                    filename: 'rogue.pdf',
                  },
                },
              ],
            },
          },
        ],
      },
    ],
  });
  assert.equal(unauthRes.body.processed[0].outcome, 'REJECTED');

  // 5. Unsupported MIME format rejected
  const badMimeRes = await postSigned({
    object: 'whatsapp_business_account',
    entry: [
      {
        changes: [
          {
            value: {
              messages: [
                {
                  id: 'wamid.badmime.4',
                  from: '919876543210',
                  type: 'document',
                  document: {
                    id: 'media-zip',
                    mime_type: 'application/zip',
                    filename: 'archive.zip',
                  },
                },
              ],
            },
          },
        ],
      },
    ],
  });
  assert.equal(badMimeRes.body.processed[0].outcome, 'REJECTED');

  // Drain worker jobs (should process PDF and Image, creating shared hierarchy Business Bills/2026/12/Amit-Patel)
  const processedCount = await worker.drainDueJobs(10);
  assert.equal(processedCount, 2);
  assert.equal(fakeDrive.uploadedFiles.length, 2);
  assert.deepEqual(
    fakeDrive.folders.map((f) => f.name),
    ['Business Bills', '2026', '12', 'Amit-Patel']
  );
  assert.equal(repos.bills[0].status, 'UPLOADED');
  assert.equal(repos.bills[1].status, 'UPLOADED');
  assert.equal(repos.bills[2].status, 'REJECTED');
  assert.equal(repos.bills[3].status, 'REJECTED');
  assert.equal(sentNotifications.length, 2);
  assert.equal(sentNotifications[0].type, 'success');
});

test('Phase 5: Google Drive failure schedules exponential backoff and marks FAILED at max attempts', async () => {
  assert.equal(computeBackoffSeconds(1), 60);
  assert.equal(computeBackoffSeconds(2), 120);
  assert.equal(computeBackoffSeconds(3), 240);

  const repos = createMockRepos([
    { id: 10, name: 'Amit Patel', phone_number: '919876543210', department: 'Accounts', status: 'active' },
  ]);

  let failureNotified = false;
  const billService = createBillService({
    ...repos,
    whatsappService: {
      async getMediaInfo() {
        return { url: 'https://example.com/file', mimeType: 'application/pdf', fileSize: 100 };
      },
      async downloadMedia() {
        return { buffer: Buffer.from('pdf'), byteLength: 3 };
      },
    },
    googleDriveService: {
      async uploadBillFile() {
        throw new Error('Google Drive 503 Backend Error');
      },
    },
    notificationService: {
      async notifyUploadSuccess() {},
      async notifyUploadFailure() {
        failureNotified = true;
      },
    },
  });

  const billCreated = await repos.billModel.createBillRecord({
    whatsappMessageId: 'wamid.fail.1',
    staffId: 10,
    senderNumber: '919876543210',
    originalFilename: 'fail.pdf',
    mimeType: 'application/pdf',
    status: 'QUEUED',
    receivedAt: new Date(),
  });

  const job = await repos.jobModel.enqueueJob({
    billId: billCreated.billId,
    whatsappMessageId: 'wamid.fail.1',
    mediaId: 'media-fail',
    payload: { billId: billCreated.billId },
    maxAttempts: 2,
  });

  // Attempt 1 -> Retry scheduled
  const firstJob = await repos.jobModel.claimNextDueJob();
  const res1 = await billService.processJob(firstJob);
  assert.equal(res1.status, 'RETRY_SCHEDULED');
  assert.equal(res1.delaySeconds, 60);
  assert.equal(repos.bills[0].status, 'QUEUED');

  // Force next_run_at due and run Attempt 2 -> Permanent FAILED
  job.next_run_at = new Date(0);
  const secondJob = await repos.jobModel.claimNextDueJob();
  const res2 = await billService.processJob(secondJob);
  assert.equal(res2.status, 'FAILED');
  assert.equal(repos.bills[0].status, 'FAILED');
  assert.equal(failureNotified, true);
});
