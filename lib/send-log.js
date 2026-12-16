const pool = require('../db/pool');

// Batch sends are throttled (see lib/mailer.js) and can take several
// minutes, so they run in the background rather than blocking the
// request that started them. These helpers record progress in send_log
// so the admin UI (or, for the day-before reminder, a background job)
// can check back on the outcome after the fact.
async function createSendLog(eventId, kind, total) {
  const [result] = await pool.query(
    'INSERT INTO send_log (event_id, kind, total) VALUES (?, ?, ?)',
    [eventId, kind, total]
  );
  return result.insertId;
}

async function completeSendLog(id, succeeded, failed, failures) {
  await pool.query(
    'UPDATE send_log SET succeeded = ?, failed = ?, failures = ?, status = ?, completed_at = NOW() WHERE id = ?',
    [succeeded, failed, JSON.stringify(failures || []), 'completed', id]
  );
}

async function updateSendLogProgress(id, succeeded, failed, failures) {
  await pool.query(
    'UPDATE send_log SET succeeded = ?, failed = ?, failures = ? WHERE id = ?',
    [succeeded, failed, JSON.stringify(failures || []), id]
  );
}

module.exports = { createSendLog, completeSendLog, updateSendLogProgress };
