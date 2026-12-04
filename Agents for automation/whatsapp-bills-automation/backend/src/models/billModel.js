const { config } = require('../config/env');
const { query, withTransaction } = require('../config/database');
const { readState, mutateState, nextId } = require('../db/localFileStore');

function enrichLocalBill(bill, state) {
  const staff = state.staff.find((s) => s.id === bill.staff_id);
  const job = state.bill_jobs.find((j) => j.bill_id === bill.id);
  return {
    ...bill,
    staff_name: staff?.name || null,
    staff_department: staff?.department || null,
    staff_status: staff?.status || null,
    job_attempts: job?.attempts ?? null,
    job_max_attempts: job?.max_attempts ?? null,
    job_next_run_at: job?.next_run_at ?? null,
    job_status: job?.status ?? null,
    job_last_error: job?.last_error ?? null,
  };
}

async function findByWhatsappMessageId(whatsappMessageId) {
  if (config.storageMode === 'local') {
    const state = readState();
    const bill = state.bills.find((b) => b.whatsapp_message_id === whatsappMessageId);
    return bill ? enrichLocalBill(bill, state) : null;
  }

  const rows = await query(
    `SELECT b.*, s.name AS staff_name, s.department AS staff_department
     FROM bills b
     LEFT JOIN staff s ON s.id = b.staff_id
     WHERE b.whatsapp_message_id = ?
     LIMIT 1`,
    [whatsappMessageId]
  );
  return rows[0] || null;
}

async function findById(id) {
  if (config.storageMode === 'local') {
    const state = readState();
    const bill = state.bills.find((b) => b.id === Number(id));
    return bill ? enrichLocalBill(bill, state) : null;
  }

  const rows = await query(
    `SELECT
      b.*,
      s.name AS staff_name,
      s.department AS staff_department,
      s.status AS staff_status,
      j.attempts AS job_attempts,
      j.max_attempts AS job_max_attempts,
      j.next_run_at AS job_next_run_at,
      j.status AS job_status,
      j.last_error AS job_last_error
     FROM bills b
     LEFT JOIN staff s ON s.id = b.staff_id
     LEFT JOIN bill_jobs j ON j.bill_id = b.id
     WHERE b.id = ?
     LIMIT 1`,
    [id]
  );
  return rows[0] || null;
}

async function createBillRecord({
  whatsappMessageId,
  staffId = null,
  senderNumber,
  originalFilename = null,
  storedFilename = null,
  mimeType = null,
  fileSize = null,
  status = 'RECEIVED',
  errorMessage = null,
  receivedAt = new Date(),
}) {
  if (config.storageMode === 'local') {
    return mutateState((state) => {
      const existing = state.bills.find((b) => b.whatsapp_message_id === whatsappMessageId);
      if (existing) {
        return { created: false, billId: existing.id };
      }

      const billId = nextId(state, 'bills');
      const billReference = `BILL-${1000 + billId}`;
      const now = new Date().toISOString();

      state.bills.push({
        id: billId,
        bill_reference: billReference,
        whatsapp_message_id: whatsappMessageId,
        staff_id: staffId,
        sender_number: senderNumber,
        original_filename: originalFilename,
        stored_filename: storedFilename,
        mime_type: mimeType,
        file_size: fileSize,
        google_drive_file_id: null,
        google_drive_url: null,
        status,
        error_message: errorMessage,
        retry_count: 0,
        last_retry_at: null,
        received_at: new Date(receivedAt).toISOString(),
        uploaded_at: null,
        created_at: now,
        updated_at: now,
      });

      return { created: true, billId, billReference };
    });
  }

  return withTransaction(async (conn) => {
    const [existing] = await conn.execute(
      'SELECT id FROM bills WHERE whatsapp_message_id = ? LIMIT 1',
      [whatsappMessageId]
    );
    if (existing.length > 0) {
      return { created: false, billId: existing[0].id };
    }

    const [insertRes] = await conn.execute(
      `INSERT INTO bills
        (whatsapp_message_id, staff_id, sender_number, original_filename, stored_filename, mime_type, file_size, status, error_message, received_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        whatsappMessageId,
        staffId,
        senderNumber,
        originalFilename,
        storedFilename,
        mimeType,
        fileSize,
        status,
        errorMessage,
        receivedAt,
      ]
    );

    const billId = insertRes.insertId;
    const billReference = `BILL-${1000 + billId}`;
    await conn.execute('UPDATE bills SET bill_reference = ? WHERE id = ?', [
      billReference,
      billId,
    ]);

    return {
      created: true,
      billId,
      billReference,
    };
  });
}

async function updateBill(id, fields = {}) {
  const allowed = [
    'stored_filename',
    'file_size',
    'mime_type',
    'google_drive_file_id',
    'google_drive_url',
    'status',
    'error_message',
    'retry_count',
    'last_retry_at',
    'uploaded_at',
  ];

  if (config.storageMode === 'local') {
    return mutateState((state) => {
      const bill = state.bills.find((b) => b.id === Number(id));
      if (!bill) return null;
      for (const key of allowed) {
        if (fields[key] !== undefined) {
          bill[key] = fields[key] instanceof Date ? fields[key].toISOString() : fields[key];
        }
      }
      bill.updated_at = new Date().toISOString();
      return enrichLocalBill(bill, state);
    });
  }

  const assignments = [];
  const params = [];

  for (const key of allowed) {
    if (fields[key] !== undefined) {
      assignments.push(`${key} = ?`);
      params.push(fields[key]);
    }
  }

  if (assignments.length === 0) return findById(id);

  params.push(id);
  await query(`UPDATE bills SET ${assignments.join(', ')} WHERE id = ?`, params);
  return findById(id);
}

async function listBills(filters = {}) {
  const {
    search = '',
    status = '',
    staffId = '',
    department = '',
    mimeType = '',
    from = '',
    to = '',
    page = 1,
    limit = 25,
  } = filters;

  const safeLimit = Math.min(Math.max(Number(limit) || 25, 1), 100);
  const safePage = Math.max(Number(page) || 1, 1);

  if (config.storageMode === 'local') {
    const state = readState();
    const term = search.trim().toLowerCase();
    const enriched = state.bills
      .map((b) => enrichLocalBill(b, state))
      .filter((b) => {
        if (term) {
          const hit =
            (b.bill_reference || '').toLowerCase().includes(term) ||
            (b.original_filename || '').toLowerCase().includes(term) ||
            (b.stored_filename || '').toLowerCase().includes(term) ||
            (b.sender_number || '').includes(term) ||
            (b.staff_name || '').toLowerCase().includes(term);
          if (!hit) return false;
        }
        if (status && status.trim() && b.status !== status.trim().toUpperCase()) return false;
        if (staffId && Number(b.staff_id) !== Number(staffId)) return false;
        if (department && department.trim() && b.staff_department !== department.trim()) return false;
        if (mimeType && mimeType.trim() && b.mime_type !== mimeType.trim()) return false;
        const dateStr = String(b.received_at || '').slice(0, 10);
        if (from && from.trim() && dateStr < from.trim()) return false;
        if (to && to.trim() && dateStr > to.trim()) return false;
        return true;
      })
      .sort((a, b) => new Date(b.received_at) - new Date(a.received_at) || b.id - a.id);

    const total = enriched.length;
    const offset = (safePage - 1) * safeLimit;
    return {
      items: enriched.slice(offset, offset + safeLimit),
      pagination: {
        page: safePage,
        limit: safeLimit,
        total,
        totalPages: Math.max(1, Math.ceil(total / safeLimit)),
      },
    };
  }

  const conditions = [];
  const params = [];

  if (search && search.trim()) {
    conditions.push(
      '(b.bill_reference LIKE ? OR b.original_filename LIKE ? OR b.stored_filename LIKE ? OR b.sender_number LIKE ? OR s.name LIKE ?)'
    );
    const term = `%${search.trim()}%`;
    params.push(term, term, term, term, term);
  }

  if (status && status.trim()) {
    conditions.push('b.status = ?');
    params.push(status.trim().toUpperCase());
  }

  if (staffId) {
    conditions.push('b.staff_id = ?');
    params.push(Number(staffId));
  }

  if (department && department.trim()) {
    conditions.push('s.department = ?');
    params.push(department.trim());
  }

  if (mimeType && mimeType.trim()) {
    conditions.push('b.mime_type = ?');
    params.push(mimeType.trim());
  }

  if (from && from.trim()) {
    conditions.push('DATE(b.received_at) >= ?');
    params.push(from.trim());
  }

  if (to && to.trim()) {
    conditions.push('DATE(b.received_at) <= ?');
    params.push(to.trim());
  }

  const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const offset = (safePage - 1) * safeLimit;

  const countRows = await query(
    `SELECT COUNT(*) AS total
     FROM bills b
     LEFT JOIN staff s ON s.id = b.staff_id
     ${whereSql}`,
    params
  );

  const rows = await query(
    `SELECT
      b.id,
      b.bill_reference,
      b.whatsapp_message_id,
      b.staff_id,
      s.name AS staff_name,
      s.department AS staff_department,
      b.sender_number,
      b.original_filename,
      b.stored_filename,
      b.mime_type,
      b.file_size,
      b.google_drive_file_id,
      b.google_drive_url,
      b.status,
      b.error_message,
      b.retry_count,
      b.last_retry_at,
      b.received_at,
      b.uploaded_at,
      b.created_at
     FROM bills b
     LEFT JOIN staff s ON s.id = b.staff_id
     ${whereSql}
     ORDER BY b.received_at DESC, b.id DESC
     LIMIT ${safeLimit} OFFSET ${offset}`,
    params
  );

  const total = Number(countRows[0]?.total || 0);
  return {
    items: rows,
    pagination: {
      page: safePage,
      limit: safeLimit,
      total,
      totalPages: Math.max(1, Math.ceil(total / safeLimit)),
    },
  };
}

async function getDashboardStats() {
  if (config.storageMode === 'local') {
    const state = readState();
    const today = new Date().toISOString().slice(0, 10);
    const month = today.slice(0, 7);

    return {
      totalBills: state.bills.length,
      successfulUploads: state.bills.filter((b) => b.status === 'UPLOADED').length,
      pendingUploads: state.bills.filter((b) =>
        ['RECEIVED', 'QUEUED', 'PROCESSING'].includes(b.status)
      ).length,
      failedUploads: state.bills.filter((b) => b.status === 'FAILED').length,
      rejectedUploads: state.bills.filter((b) => b.status === 'REJECTED').length,
      billsToday: state.bills.filter((b) => String(b.received_at || '').startsWith(today)).length,
      billsThisMonth: state.bills.filter((b) => String(b.received_at || '').startsWith(month))
        .length,
      totalAuthorizedStaff: state.staff.filter((s) => s.status === 'active').length,
      totalStaff: state.staff.length,
    };
  }

  const [billStats] = await query(`
    SELECT
      COUNT(*) AS total_bills,
      SUM(CASE WHEN status = 'UPLOADED' THEN 1 ELSE 0 END) AS successful_uploads,
      SUM(CASE WHEN status IN ('RECEIVED', 'QUEUED', 'PROCESSING') THEN 1 ELSE 0 END) AS pending_uploads,
      SUM(CASE WHEN status = 'FAILED' THEN 1 ELSE 0 END) AS failed_uploads,
      SUM(CASE WHEN status = 'REJECTED' THEN 1 ELSE 0 END) AS rejected_uploads,
      SUM(CASE WHEN DATE(received_at) = UTC_DATE() THEN 1 ELSE 0 END) AS bills_today,
      SUM(CASE WHEN YEAR(received_at) = YEAR(UTC_TIMESTAMP()) AND MONTH(received_at) = MONTH(UTC_TIMESTAMP()) THEN 1 ELSE 0 END) AS bills_this_month
    FROM bills
  `);

  const [staffStats] = await query(`
    SELECT
      COUNT(*) AS total_staff,
      SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) AS active_staff
    FROM staff
  `);

  return {
    totalBills: Number(billStats?.total_bills || 0),
    successfulUploads: Number(billStats?.successful_uploads || 0),
    pendingUploads: Number(billStats?.pending_uploads || 0),
    failedUploads: Number(billStats?.failed_uploads || 0),
    rejectedUploads: Number(billStats?.rejected_uploads || 0),
    billsToday: Number(billStats?.bills_today || 0),
    billsThisMonth: Number(billStats?.bills_this_month || 0),
    totalAuthorizedStaff: Number(staffStats?.active_staff || 0),
    totalStaff: Number(staffStats?.total_staff || 0),
  };
}

async function getRecentActivity(limit = 20) {
  const safeLimit = Math.min(Math.max(Number(limit) || 20, 1), 100);

  if (config.storageMode === 'local') {
    const state = readState();
    const recentBills = state.bills
      .map((b) => enrichLocalBill(b, state))
      .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
      .slice(0, safeLimit);

    const recentAuditLogs = state.audit_logs
      .map((a) => {
        const adm = state.admins.find((x) => x.id === a.admin_id);
        return { ...a, admin_name: adm?.name || null, admin_email: adm?.email || null };
      })
      .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
      .slice(0, safeLimit);

    const rejectedEvents = state.webhook_events
      .filter((e) => e.processing_status === 'REJECTED')
      .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
      .slice(0, safeLimit);

    return { recentBills, recentAuditLogs, rejectedEvents };
  }

  const recentBills = await query(
    `SELECT
      b.id,
      b.bill_reference,
      b.sender_number,
      b.original_filename,
      b.status,
      b.error_message,
      b.received_at,
      b.uploaded_at,
      s.name AS staff_name,
      s.department AS staff_department
     FROM bills b
     LEFT JOIN staff s ON s.id = b.staff_id
     ORDER BY b.created_at DESC
     LIMIT ${safeLimit}`
  );

  const recentAuditLogs = await query(
    `SELECT a.id, a.action, a.description, a.created_at, adm.name AS admin_name, adm.email AS admin_email
     FROM audit_logs a
     LEFT JOIN admins adm ON adm.id = a.admin_id
     ORDER BY a.created_at DESC
     LIMIT ${safeLimit}`
  );

  const rejectedEvents = await query(
    `SELECT id, event_id, event_type, sender_number, payload_summary, processing_status, error_message, created_at
     FROM webhook_events
     WHERE processing_status = 'REJECTED'
     ORDER BY created_at DESC
     LIMIT ${safeLimit}`
  );

  return {
    recentBills,
    recentAuditLogs,
    rejectedEvents,
  };
}

async function getAnalyticsData() {
  if (config.storageMode === 'local') {
    const state = readState();
    const dailyMap = new Map();
    const monthlyMap = new Map();
    const staffMap = new Map();
    const deptMap = new Map();
    const statusMap = new Map();
    const mimeMap = new Map();

    for (const rawBill of state.bills) {
      const b = enrichLocalBill(rawBill, state);
      const day = String(b.received_at || '').slice(0, 10);
      const month = String(b.received_at || '').slice(0, 7);

      if (day) {
        const d = dailyMap.get(day) || { date: day, total: 0, uploaded: 0, failed: 0 };
        d.total += 1;
        if (b.status === 'UPLOADED') d.uploaded += 1;
        if (b.status === 'FAILED') d.failed += 1;
        dailyMap.set(day, d);
      }

      if (month) {
        const m = monthlyMap.get(month) || { month, total: 0, uploaded: 0, failed: 0 };
        m.total += 1;
        if (b.status === 'UPLOADED') m.uploaded += 1;
        if (b.status === 'FAILED') m.failed += 1;
        monthlyMap.set(month, m);
      }

      const staffKey = b.staff_name || `Unknown (${b.sender_number})`;
      const sEntry = staffMap.get(staffKey) || {
        name: staffKey,
        department: b.staff_department || 'Unassigned',
        total: 0,
        uploaded: 0,
      };
      sEntry.total += 1;
      if (b.status === 'UPLOADED') sEntry.uploaded += 1;
      staffMap.set(staffKey, sEntry);

      const deptKey = b.staff_department || 'Unassigned';
      const deptEntry = deptMap.get(deptKey) || { department: deptKey, total: 0, uploaded: 0 };
      deptEntry.total += 1;
      if (b.status === 'UPLOADED') deptEntry.uploaded += 1;
      deptMap.set(deptKey, deptEntry);

      statusMap.set(b.status, (statusMap.get(b.status) || 0) + 1);
      const mimeKey = b.mime_type || 'unknown';
      mimeMap.set(mimeKey, (mimeMap.get(mimeKey) || 0) + 1);
    }

    return {
      dailyUploads: [...dailyMap.values()].sort((a, b) => a.date.localeCompare(b.date)),
      monthlyUploads: [...monthlyMap.values()].sort((a, b) => a.month.localeCompare(b.month)),
      staffWise: [...staffMap.values()].sort((a, b) => b.total - a.total).slice(0, 15),
      departmentWise: [...deptMap.values()].sort((a, b) => b.total - a.total),
      statusBreakdown: [...statusMap.entries()].map(([status, count]) => ({ status, count })),
      fileTypeDistribution: [...mimeMap.entries()].map(([mime_type, count]) => ({
        mime_type,
        count,
      })),
    };
  }

  const dailyUploads = await query(`
    SELECT
      DATE_FORMAT(received_at, '%Y-%m-%d') AS date,
      COUNT(*) AS total,
      SUM(CASE WHEN status = 'UPLOADED' THEN 1 ELSE 0 END) AS uploaded,
      SUM(CASE WHEN status = 'FAILED' THEN 1 ELSE 0 END) AS failed
    FROM bills
    WHERE received_at >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL 30 DAY)
    GROUP BY DATE_FORMAT(received_at, '%Y-%m-%d')
    ORDER BY date ASC
  `);

  const monthlyUploads = await query(`
    SELECT
      DATE_FORMAT(received_at, '%Y-%m') AS month,
      COUNT(*) AS total,
      SUM(CASE WHEN status = 'UPLOADED' THEN 1 ELSE 0 END) AS uploaded,
      SUM(CASE WHEN status = 'FAILED' THEN 1 ELSE 0 END) AS failed
    FROM bills
    WHERE received_at >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL 12 MONTH)
    GROUP BY DATE_FORMAT(received_at, '%Y-%m')
    ORDER BY month ASC
  `);

  const staffWise = await query(`
    SELECT
      COALESCE(s.name, CONCAT('Unknown (', b.sender_number, ')')) AS name,
      COALESCE(s.department, 'Unassigned') AS department,
      COUNT(*) AS total,
      SUM(CASE WHEN b.status = 'UPLOADED' THEN 1 ELSE 0 END) AS uploaded
    FROM bills b
    LEFT JOIN staff s ON s.id = b.staff_id
    GROUP BY b.staff_id, b.sender_number, s.name, s.department
    ORDER BY total DESC
    LIMIT 15
  `);

  const departmentWise = await query(`
    SELECT
      COALESCE(s.department, 'Unassigned') AS department,
      COUNT(*) AS total,
      SUM(CASE WHEN b.status = 'UPLOADED' THEN 1 ELSE 0 END) AS uploaded
    FROM bills b
    LEFT JOIN staff s ON s.id = b.staff_id
    GROUP BY COALESCE(s.department, 'Unassigned')
    ORDER BY total DESC
  `);

  const statusBreakdown = await query(`
    SELECT status, COUNT(*) AS count
    FROM bills
    GROUP BY status
  `);

  const fileTypeDistribution = await query(`
    SELECT
      COALESCE(mime_type, 'unknown') AS mime_type,
      COUNT(*) AS count
    FROM bills
    GROUP BY COALESCE(mime_type, 'unknown')
    ORDER BY count DESC
  `);

  return {
    dailyUploads,
    monthlyUploads,
    staffWise,
    departmentWise,
    statusBreakdown,
    fileTypeDistribution,
  };
}

module.exports = {
  findByWhatsappMessageId,
  findById,
  createBillRecord,
  updateBill,
  listBills,
  getDashboardStats,
  getRecentActivity,
  getAnalyticsData,
};
