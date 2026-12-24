const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const { getSessionFilePath, loadSessionState, saveSessionState } = require('../src/state');
const {
  getLastResponseFilePath,
  readLastResponse,
  writeLastResponse
} = require('../src/last-response');

// Windows refuses to open or replace a file that another process has open.
// The hooks and the statusline fragment share files, so they hit this often.

const isWindows = process.platform === 'win32';
const sessionId = 'session-1';
const OLD = '2026-04-12T19:00:00.000Z';
const NEW = '2026-04-12T19:05:00.000Z';

function makeDataDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'idle-timing-contention-'));
}

function leftoverTmpFiles(dataDir) {
  return fs.readdirSync(path.join(dataDir, 'sessions')).filter((name) => name.endsWith('.tmp'));
}

// Start the reader first, but do not wait for it to close.
async function whileFileIsOpen(filePath, fn) {
  const reader = await fsp.open(filePath, 'r');
  const closed = new Promise((resolve) => setTimeout(resolve, 100)).then(() => reader.close());
  try {
    await fn();
  } finally {
    await closed;
  }
}

function failOnce(t, method, matches, code) {
  const original = fsp[method];
  let failed = false;
  t.mock.method(fsp, method, function (...args) {
    if (!failed && matches(String(args[0]))) {
      failed = true;
      return Promise.reject(Object.assign(new Error(`${code}: simulated`), { code }));
    }
    return original.apply(this, args);
  });
}

test('saveSessionState replaces a state file that a reader briefly has open', async () => {
  const dataDir = makeDataDir();
  await saveSessionState({ dataDir, sessionId, state: { lastStopAt: OLD } });

  await whileFileIsOpen(getSessionFilePath(dataDir, sessionId), () =>
    saveSessionState({ dataDir, sessionId, state: { lastStopAt: NEW } })
  );

  assert.equal((await loadSessionState({ dataDir, sessionId })).lastStopAt, NEW);
});

test('writeLastResponse replaces a timestamp file that a reader briefly has open', async () => {
  const dataDir = makeDataDir();
  await writeLastResponse({ dataDir, sessionId, timestamp: OLD });

  await whileFileIsOpen(getLastResponseFilePath(dataDir, sessionId), () =>
    writeLastResponse({ dataDir, sessionId, timestamp: NEW })
  );

  assert.equal(await readLastResponse({ dataDir, sessionId }), NEW);
});

test('saveSessionState removes its temp file when the state file cannot be replaced', async () => {
  const dataDir = makeDataDir();
  fs.mkdirSync(getSessionFilePath(dataDir, sessionId), { recursive: true });

  await assert.rejects(saveSessionState({ dataDir, sessionId, state: { lastStopAt: NEW } }));

  assert.deepEqual(leftoverTmpFiles(dataDir), []);
});

test('writeLastResponse removes its temp file when the timestamp file cannot be replaced', async (t) => {
  const dataDir = makeDataDir();
  fs.mkdirSync(getLastResponseFilePath(dataDir, sessionId), { recursive: true });
  t.mock.method(process.stderr, 'write', () => true);

  await writeLastResponse({ dataDir, sessionId, timestamp: NEW });

  assert.deepEqual(leftoverTmpFiles(dataDir), []);
});

test('loadSessionState retries a busy state file on Windows', { skip: !isWindows }, async (t) => {
  const dataDir = makeDataDir();
  await saveSessionState({ dataDir, sessionId, state: { lastStopAt: OLD } });
  failOnce(t, 'readFile', (p) => p.endsWith('.json'), 'EBUSY');

  assert.equal((await loadSessionState({ dataDir, sessionId })).lastStopAt, OLD);
});

test('readLastResponse retries a busy timestamp file on Windows', { skip: !isWindows }, async (t) => {
  const dataDir = makeDataDir();
  await writeLastResponse({ dataDir, sessionId, timestamp: OLD });
  failOnce(t, 'readFile', (p) => p.endsWith('.lastresponse'), 'EPERM');

  assert.equal(await readLastResponse({ dataDir, sessionId }), OLD);
});

test('saveSessionState retries a lock file that is mid-delete on Windows', { skip: !isWindows }, async (t) => {
  const dataDir = makeDataDir();
  failOnce(t, 'open', (p) => p.endsWith('.lock'), 'EPERM');

  await saveSessionState({ dataDir, sessionId, state: { lastStopAt: NEW } });

  assert.equal((await loadSessionState({ dataDir, sessionId })).lastStopAt, NEW);
});

test('permission errors still surface immediately off Windows', { skip: isWindows }, async (t) => {
  const dataDir = makeDataDir();
  await saveSessionState({ dataDir, sessionId, state: { lastStopAt: OLD } });
  failOnce(t, 'readFile', (p) => p.endsWith('.json'), 'EPERM');

  await assert.rejects(loadSessionState({ dataDir, sessionId }), { code: 'EPERM' });
});
