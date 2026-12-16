const pool = require('../db/pool');
const { sendDigestEmail } = require('./mailer');

// "Active" = not cancelled and hasn't happened yet. Past or cancelled
// events drop out of the digest automatically — no cleanup needed.
async function getActiveEventsWithCounts() {
  const [events] = await pool.query(
    `SELECT * FROM events WHERE cancelled_at IS NULL AND event_date >= CURDATE() ORDER BY event_date ASC`
  );

  const results = [];
  for (const event of events) {
    const [rows] = await pool.query(
      `SELECT status, COUNT(*) AS count FROM rsvps WHERE event_id = ? GROUP BY status`,
      [event.id]
    );
    const counts = { yes: 0, no: 0, maybe: 0, pending: 0 };
    rows.forEach((r) => {
      if (counts[r.status] !== undefined) counts[r.status] = r.count;
    });
    results.push({ event, counts });
  }
  return results;
}

// Skips sending entirely if there's nothing active — no empty digests
// showing up every morning once your events are done.
async function sendDailyDigest() {
  const activeEvents = await getActiveEventsWithCounts();
  if (activeEvents.length === 0) {
    return { sent: false, reason: 'no active events' };
  }

  const to = process.env.DIGEST_EMAIL || process.env.SMTP_FROM;
  await sendDigestEmail({ to, activeEvents });
  return { sent: true, eventCount: activeEvents.length, to };
}

module.exports = { getActiveEventsWithCounts, sendDailyDigest };
