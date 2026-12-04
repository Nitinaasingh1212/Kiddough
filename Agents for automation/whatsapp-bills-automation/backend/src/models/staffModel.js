const { config } = require('../config/env');
const { query } = require('../config/database');
const { readState, mutateState, nextId } = require('../db/localFileStore');

async function listStaff({ search = '', status = '', department = '' } = {}) {
  if (config.storageMode === 'local') {
    const state = readState();
    const term = search.trim().toLowerCase();
    return state.staff
      .filter((s) => {
        if (term) {
          const hit =
            s.name.toLowerCase().includes(term) ||
            s.phone_number.includes(term) ||
            (s.department || '').toLowerCase().includes(term);
          if (!hit) return false;
        }
        if (status && ['active', 'inactive'].includes(status) && s.status !== status) {
          return false;
        }
        if (department && department.trim() && s.department !== department.trim()) {
          return false;
        }
        return true;
      })
      .map((s) => {
        const staffBills = state.bills.filter((b) => b.staff_id === s.id);
        const uploaded = staffBills.filter((b) => b.status === 'UPLOADED').length;
        const lastBill = staffBills.sort(
          (a, b) => new Date(b.received_at) - new Date(a.received_at)
        )[0];
        return {
          ...s,
          total_bills: staffBills.length,
          uploaded_bills: uploaded,
          last_bill_at: lastBill?.received_at || null,
        };
      })
      .sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
  }

  const conditions = [];
  const params = [];

  if (search && search.trim()) {
    conditions.push('(s.name LIKE ? OR s.phone_number LIKE ? OR s.department LIKE ?)');
    const term = `%${search.trim()}%`;
    params.push(term, term, term);
  }

  if (status && ['active', 'inactive'].includes(status)) {
    conditions.push('s.status = ?');
    params.push(status);
  }

  if (department && department.trim()) {
    conditions.push('s.department = ?');
    params.push(department.trim());
  }

  const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  return query(
    `SELECT
      s.id,
      s.name,
      s.phone_number,
      s.department,
      s.status,
      s.created_at,
      s.updated_at,
      COUNT(b.id) AS total_bills,
      SUM(CASE WHEN b.status = 'UPLOADED' THEN 1 ELSE 0 END) AS uploaded_bills,
      MAX(b.received_at) AS last_bill_at
    FROM staff s
    LEFT JOIN bills b ON b.staff_id = s.id
    ${whereSql}
    GROUP BY s.id
    ORDER BY s.created_at DESC`,
    params
  );
}

async function findById(id) {
  if (config.storageMode === 'local') {
    return readState().staff.find((s) => s.id === Number(id)) || null;
  }

  const rows = await query(
    'SELECT id, name, phone_number, department, status, created_at, updated_at FROM staff WHERE id = ? LIMIT 1',
    [id]
  );
  return rows[0] || null;
}

async function findByPhoneNumber(phoneNumber) {
  if (config.storageMode === 'local') {
    return readState().staff.find((s) => s.phone_number === phoneNumber) || null;
  }

  const rows = await query(
    'SELECT id, name, phone_number, department, status, created_at, updated_at FROM staff WHERE phone_number = ? LIMIT 1',
    [phoneNumber]
  );
  return rows[0] || null;
}

async function createStaff({ name, phoneNumber, department = 'General', status = 'active' }) {
  if (config.storageMode === 'local') {
    return mutateState((state) => {
      const now = new Date().toISOString();
      const member = {
        id: nextId(state, 'staff'),
        name,
        phone_number: phoneNumber,
        department,
        status,
        created_at: now,
        updated_at: now,
      };
      state.staff.push(member);
      return member;
    });
  }

  const result = await query(
    'INSERT INTO staff (name, phone_number, department, status) VALUES (?, ?, ?, ?)',
    [name, phoneNumber, department, status]
  );
  return findById(result.insertId);
}

async function updateStaff(id, { name, phoneNumber, department, status }) {
  if (config.storageMode === 'local') {
    return mutateState((state) => {
      const member = state.staff.find((s) => s.id === Number(id));
      if (!member) return null;
      if (name !== undefined) member.name = name;
      if (phoneNumber !== undefined) member.phone_number = phoneNumber;
      if (department !== undefined) member.department = department;
      if (status !== undefined) member.status = status;
      member.updated_at = new Date().toISOString();
      return member;
    });
  }

  const fields = [];
  const params = [];

  if (name !== undefined) {
    fields.push('name = ?');
    params.push(name);
  }
  if (phoneNumber !== undefined) {
    fields.push('phone_number = ?');
    params.push(phoneNumber);
  }
  if (department !== undefined) {
    fields.push('department = ?');
    params.push(department);
  }
  if (status !== undefined) {
    fields.push('status = ?');
    params.push(status);
  }

  if (fields.length === 0) {
    return findById(id);
  }

  params.push(id);
  await query(`UPDATE staff SET ${fields.join(', ')} WHERE id = ?`, params);
  return findById(id);
}

async function deactivateStaff(id) {
  if (config.storageMode === 'local') {
    return updateStaff(id, { status: 'inactive' });
  }

  await query("UPDATE staff SET status = 'inactive' WHERE id = ?", [id]);
  return findById(id);
}

async function deleteStaff(id) {
  if (config.storageMode === 'local') {
    return mutateState((state) => {
      const idx = state.staff.findIndex((s) => s.id === Number(id));
      if (idx === -1) return false;
      state.staff.splice(idx, 1);
      for (const b of state.bills) {
        if (b.staff_id === Number(id)) b.staff_id = null;
      }
      return true;
    });
  }

  const result = await query('DELETE FROM staff WHERE id = ?', [id]);
  return result.affectedRows > 0;
}

async function getStaffBills(staffId, limit = 50) {
  const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 200);

  if (config.storageMode === 'local') {
    return readState()
      .bills.filter((b) => b.staff_id === Number(staffId))
      .sort((a, b) => new Date(b.received_at) - new Date(a.received_at))
      .slice(0, safeLimit);
  }

  return query(
    `SELECT
      id,
      bill_reference,
      whatsapp_message_id,
      original_filename,
      stored_filename,
      mime_type,
      file_size,
      google_drive_file_id,
      google_drive_url,
      status,
      error_message,
      retry_count,
      received_at,
      uploaded_at
    FROM bills
    WHERE staff_id = ?
    ORDER BY received_at DESC
    LIMIT ${safeLimit}`,
    [staffId]
  );
}

module.exports = {
  listStaff,
  findById,
  findByPhoneNumber,
  createStaff,
  updateStaff,
  deactivateStaff,
  deleteStaff,
  getStaffBills,
};
