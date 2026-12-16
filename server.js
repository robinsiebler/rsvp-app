require('dotenv').config();
const express = require('express');
const path = require('path');
const cron = require('node-cron');

const adminRoutes = require('./routes/admin');
const rsvpRoutes = require('./routes/rsvp');
const { sendDailyDigest } = require('./lib/digest');
const { prepareDayBeforeReminders, sendDayBeforeReminderBatch } = require('./lib/day-before');

const app = express();

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, 'public')));

// JSON APIs
app.use('/api/admin', adminRoutes);
app.use('/api/rsvp', rsvpRoutes);

// Guest-facing RSVP page (the HTML shell; the page itself fetches
// its data from /api/rsvp/:token once loaded)
app.get('/rsvp/:token', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'rsvp.html'));
});

app.get('/health', (req, res) => res.json({ status: 'ok' }));

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`RSVP server listening on port ${PORT}`);
});

// Daily digest: a summary email of every active (not cancelled, upcoming)
// event's RSVP counts. Runs at DIGEST_HOUR (0-23, default 8) in whatever
// timezone the TZ env var is set to — see .env.example. node-cron needs
// this passed explicitly; it doesn't reliably infer it from process.env.TZ
// on its own, which otherwise causes it to silently schedule in UTC.
const digestHour = process.env.DIGEST_HOUR !== undefined ? Number(process.env.DIGEST_HOUR) : 8;
const digestTimezone = process.env.TZ || 'UTC';
cron.schedule(`0 ${digestHour} * * *`, async () => {
  try {
    const result = await sendDailyDigest();
    console.log('[digest]', result);
  } catch (err) {
    console.error('[digest] failed:', err);
  }
}, {
  timezone: digestTimezone
});
console.log(`[digest] scheduled for ${digestHour}:00 (${digestTimezone})`);

// Day-before reminder: a "see you tomorrow" confirmation sent to everyone
// who RSVP'd Yes or Maybe, for any event happening the next calendar day.
// Runs at DAY_BEFORE_REMINDER_HOUR (0-23, default 18/6pm) — separate from
// DIGEST_HOUR since this is guest-facing, not just a status check for you.
const dayBeforeHour = process.env.DAY_BEFORE_REMINDER_HOUR !== undefined
  ? Number(process.env.DAY_BEFORE_REMINDER_HOUR)
  : 18;
cron.schedule(`0 ${dayBeforeHour} * * *`, async () => {
  try {
    const prepared = await prepareDayBeforeReminders();
    for (const entry of prepared) {
      if (entry.total > 0) {
        const result = await sendDayBeforeReminderBatch(entry);
        console.log(`[day-before] "${entry.event.title}": sent ${result.succeeded.length}, failed ${result.failed.length}`);
      } else {
        console.log(`[day-before] "${entry.event.title}": no Yes/Maybe invitees, nothing to send`);
      }
    }
    if (prepared.length === 0) {
      console.log('[day-before] no events happening tomorrow');
    }
  } catch (err) {
    console.error('[day-before] failed:', err);
  }
}, {
  timezone: digestTimezone
});
console.log(`[day-before] scheduled for ${dayBeforeHour}:00 (${digestTimezone})`);
