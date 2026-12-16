const pool = require('../db/pool');
const { sendDayBeforeReminderEmail } = require('./mailer');
const { createSendLog, completeSendLog, updateSendLogProgress } = require('./send-log');

// Events happening tomorrow (calendar day), not cancelled, that haven't
// already had this reminder sent — checking that last part is what makes
// it safe to call this repeatedly (daily cron + manual "check now") without
// double-emailing anyone.
async function getEventsNeedingDayBeforeReminder() {
  const [events] = await pool.query(
    `SELECT * FROM events
     WHERE cancelled_at IS NULL
       AND day_before_reminder_sent_at IS NULL
       AND DATE(event_date) = DATE_ADD(CURDATE(), INTERVAL 1 DAY)`
  );
  return events;
}

async function getConfirmedInvitees(eventId) {
  const [rows] = await pool.query(
    `SELECT i.id AS invitee_id, i.name, i.email, r.token
     FROM rsvps r
     JOIN invitees i ON i.id = r.invitee_id
     WHERE r.event_id = ? AND r.status IN ('yes', 'maybe')`,
    [eventId]
  );
  return rows;
}

// Marked right before sending starts (not after it finishes) so a second
// trigger — the daily cron landing the same moment as a manual "check now"
// click, say — can't fire a duplicate batch for the same event.
async function markReminderSent(eventId) {
  await pool.query('UPDATE events SET day_before_reminder_sent_at = NOW() WHERE id = ?', [eventId]);
}

module.exports = {
  getEventsNeedingDayBeforeReminder,
  getConfirmedInvitees,
  markReminderSent,
  prepareDayBeforeReminders,
  sendDayBeforeReminderBatch
};

// Phase 1 (fast): find qualifying events, mark each as handled, and
// create its send_log row — but don't actually send anything yet. This
// is what lets a caller (the HTTP endpoint) respond immediately with a
// full list of sendLogIds to poll, before any throttled sending starts.
async function prepareDayBeforeReminders() {
  const events = await getEventsNeedingDayBeforeReminder();
  const prepared = [];

  for (const event of events) {
    const confirmed = await getConfirmedInvitees(event.id);
    // Marked before sending starts, not after — so a second trigger
    // landing at the same moment (daily cron + a manual click, say)
    // can't queue a duplicate batch for this event.
    await markReminderSent(event.id);

    if (confirmed.length === 0) {
      prepared.push({ event, confirmed, sendLogId: null, total: 0 });
      continue;
    }

    const sendLogId = await createSendLog(event.id, 'day_before', confirmed.length);
    prepared.push({ event, confirmed, sendLogId, total: confirmed.length });
  }

  return prepared;
}

// Phase 2 (slow, throttled): actually sends one event's batch. Call once
// per entry returned by prepareDayBeforeReminders() that has total > 0.
async function sendDayBeforeReminderBatch({ event, confirmed, sendLogId }) {
  const succeeded = [];
  const failed = [];
  for (const person of confirmed) {
    const rsvpLink = `${process.env.APP_BASE_URL}/rsvp/${person.token}`;
    try {
      await sendDayBeforeReminderEmail({ to: person.email, name: person.name, event, rsvpLink });
      succeeded.push({ inviteeId: person.invitee_id, email: person.email });
    } catch (err) {
      failed.push({ inviteeId: person.invitee_id, email: person.email, error: err.message });
    }
    await updateSendLogProgress(sendLogId, succeeded.length, failed.length, failed);
  }
  await completeSendLog(sendLogId, succeeded.length, failed.length, failed);
  return { succeeded, failed };
}
