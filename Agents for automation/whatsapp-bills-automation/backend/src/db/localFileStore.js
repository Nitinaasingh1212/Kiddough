const fs = require('fs');
const path = require('path');

const DEFAULT_DATA_FILE = path.resolve(__dirname, '../../data/local-store.json');

function createEmptyState() {
  return {
    sequences: {
      admins: 0,
      staff: 0,
      bills: 0,
      webhook_events: 0,
      bill_jobs: 0,
      audit_logs: 0,
    },
    admins: [],
    staff: [],
    bills: [],
    webhook_events: [],
    bill_jobs: [],
    audit_logs: [],
    system_settings: {},
  };
}

function readState(filePath = DEFAULT_DATA_FILE) {
  if (!fs.existsSync(filePath)) {
    const initial = createEmptyState();
    writeState(initial, filePath);
    return initial;
  }
  const raw = fs.readFileSync(filePath, 'utf8');
  if (!raw.trim()) {
    return createEmptyState();
  }
  const parsed = JSON.parse(raw);
  return {
    ...createEmptyState(),
    ...parsed,
    sequences: {
      ...createEmptyState().sequences,
      ...(parsed.sequences || {}),
    },
    system_settings: parsed.system_settings || {},
  };
}

function writeState(state, filePath = DEFAULT_DATA_FILE) {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const tmpFile = `${filePath}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(state, null, 2), 'utf8');
  fs.renameSync(tmpFile, filePath);
}

function nextId(state, tableName) {
  state.sequences[tableName] = Number(state.sequences[tableName] || 0) + 1;
  return state.sequences[tableName];
}

function mutateState(mutator, filePath = DEFAULT_DATA_FILE) {
  const state = readState(filePath);
  const result = mutator(state);
  writeState(state, filePath);
  return result;
}

module.exports = {
  DEFAULT_DATA_FILE,
  createEmptyState,
  readState,
  writeState,
  nextId,
  mutateState,
};
