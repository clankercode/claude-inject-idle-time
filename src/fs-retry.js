const fs = require('node:fs/promises');

// Windows refuses to open or replace a file while another process has it open
// or is deleting it. Those errors normally clear within milliseconds, so retry
// briefly. Elsewhere these codes mean a real permission problem: never retry.
const BUSY_CODES = new Set(['EPERM', 'EACCES', 'EBUSY']);
const RETRY_TIMEOUT_MS = 1500;

function isBusyError(error) {
  return process.platform === 'win32' && Boolean(error) && BUSY_CODES.has(error.code);
}

async function retryBusy(fn) {
  const deadline = Date.now() + RETRY_TIMEOUT_MS;

  while (true) {
    try {
      return await fn();
    } catch (error) {
      if (!isBusyError(error) || Date.now() >= deadline) throw error;
      await new Promise((resolve) => setTimeout(resolve, 5 + Math.random() * 20));
    }
  }
}

// Write to a temp file, then swap it into place. Removes the temp on failure.
async function replaceFile(tempFilePath, filePath, data) {
  try {
    await fs.writeFile(tempFilePath, data);
    await retryBusy(() => fs.rename(tempFilePath, filePath));
  } catch (error) {
    await fs.unlink(tempFilePath).catch(() => {});
    throw error;
  }
}

module.exports = { isBusyError, retryBusy, replaceFile };
