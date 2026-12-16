const express = require('express');
const crypto = require('crypto');
const router = express.Router();
const pool = require('../db/pool');
const { sendInviteEmail, sendReminderEmail, sendCancellationEmail } = require('../lib/mailer');
const { sendDailyDigest } = require('../lib/digest');
const { prepareDayBeforeReminders, sendDayBeforeReminderBatch } = require('../lib/day-before');
const { cleanDescriptionHtml } = require('../lib/sanitize');
const { createSendLog, completeSendLog, updateSendLogProgress } = require('../lib/send-log');

// Simple shared-secret auth for admin actions.
// Send header: x-admin-token: <ADMIN_TOKEN from .env>
function requireAdmin(req, res, next) {
  const token = req.header('x-admin-token');
  if (!token || token !== process.env.ADMIN_TOKEN) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  next();
}

router.use(requireAdmin);

// List all events
router.get('/events', async (req, res, next) => {
  try {
    const [rows] = await pool.query(
      'SELECT id, title, description, event_date, location, cancelled_at FROM events ORDER BY event_date DESC'
    );
    res.json(rows);
  } catch (err) {
    next(err);
  }
});

// Create a new event
router.post('/events', async (req, res, next) => {
  try {
    const { title, description, event_date, location } = req.body;
    if (!title || !event_date || !location || !description) {
      return res.status(400).json({ error: 'title, event_date, location, and description are all required' });
    }
    // <input type="datetime-local"> sends "YYYY-MM-DDTHH:MM" — MariaDB's
    // DATETIME literal parser wants a space, not a "T", between date and time.
    const normalizedDate = event_date.replace('T', ' ');
    const [result] = await pool.query(
      'INSERT INTO events (title, description, event_date, location) VALUES (?, ?, ?, ?)',
      [title, cleanDescriptionHtml(description), normalizedDate, location || null]
    );
    res.json({ id: result.insertId, title, event_date: normalizedDate });
  } catch (err) {
    next(err);
  }
});

// Update an existing event
router.patch('/events/:id', async (req, res, next) => {
  try {
    const { id } = req.params;
    const { title, description, event_date, location } = req.body;
    if (!title || !event_date || !location || !description) {
      return res.status(400).json({ error: 'title, event_date, location, and description are all required' });
    }
    const normalizedDate = event_date.replace('T', ' ');
    const [result] = await pool.query(
      'UPDATE events SET title = ?, description = ?, event_date = ?, location = ? WHERE id = ?',
      [title, cleanDescriptionHtml(description), normalizedDate, location, id]
    );
    if (result.affectedRows === 0) {
      return res.status(404).json({ error: 'Event not found' });
    }
    res.json({ id: Number(id), title, event_date: normalizedDate, location });
  } catch (err) {
    next(err);
  }
});

// Delete an event (also removes all its RSVPs, via ON DELETE CASCADE —
// existing invitees and their group memberships are untouched)
router.delete('/events/:id', async (req, res, next) => {
  try {
    const { id } = req.params;
    const [result] = await pool.query('DELETE FROM events WHERE id = ?', [id]);
    if (result.affectedRows === 0) {
      return res.status(404).json({ error: 'Event not found' });
    }
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

// Cancel an event: marks it cancelled (keeps it and its RSVP history —
// use DELETE instead if you want it gone entirely) and emails everyone
// who was actually invited, regardless of how they'd RSVP'd so far.
router.post('/events/:id/cancel', async (req, res, next) => {
  try {
    const { id } = req.params;
    const { message } = req.body;
    if (!message || !message.trim()) {
      return res.status(400).json({ error: 'A cancellation message is required' });
    }

    const [[event]] = await pool.query('SELECT * FROM events WHERE id = ?', [id]);
    if (!event) {
      return res.status(404).json({ error: 'Event not found' });
    }

    await pool.query('UPDATE events SET cancelled_at = NOW() WHERE id = ?', [id]);

    const [invited] = await pool.query(
      `SELECT i.id AS invitee_id, i.name, i.email
       FROM rsvps r
       JOIN invitees i ON i.id = r.invitee_id
       WHERE r.event_id = ?`,
      [id]
    );

    if (invited.length === 0) {
      return res.json({ eventId: Number(id), cancelled: true, queued: true, total: 0 });
    }

    const sendLogId = await createSendLog(id, 'cancellation', invited.length);
    res.json({ eventId: Number(id), cancelled: true, queued: true, sendLogId, total: invited.length });

    (async () => {
      const notified = [];
      const failed = [];
      for (const person of invited) {
        try {
          await sendCancellationEmail({ to: person.email, name: person.name, event, message: message.trim() });
          notified.push({ inviteeId: person.invitee_id, email: person.email });
        } catch (sendErr) {
          failed.push({ inviteeId: person.invitee_id, email: person.email, error: sendErr.message });
        }
        await updateSendLogProgress(sendLogId, notified.length, failed.length, failed);
      }
      await completeSendLog(sendLogId, notified.length, failed.length, failed);
    })().catch((err) => {
      console.error('[cancel] background send failed:', err);
      completeSendLog(sendLogId, 0, invited.length, [{ error: err.message }]).catch(() => {});
    });
  } catch (err) {
    next(err);
  }
});

// Add someone to the standing guest list
router.post('/invitees', async (req, res, next) => {
  try {
    const { name, email } = req.body;
    if (!name || !email) {
      return res.status(400).json({ error: 'name and email are required' });
    }
    const [result] = await pool.query(
      'INSERT INTO invitees (name, email) VALUES (?, ?)',
      [name, email]
    );
    res.json({ id: result.insertId, name, email });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ error: 'Invitee with this email already exists' });
    }
    next(err);
  }
});

// List invitees (handy for picking IDs to invite), with their current groups
router.get('/invitees', async (req, res, next) => {
  try {
    const [rows] = await pool.query(`
      SELECT
        i.id, i.name, i.email,
        COALESCE(
          JSON_ARRAYAGG(
            IF(g.id IS NOT NULL, JSON_OBJECT('id', g.id, 'name', g.name), NULL)
          ),
          JSON_ARRAY()
        ) AS groups
      FROM invitees i
      LEFT JOIN invitee_groups ig ON ig.invitee_id = i.id
      LEFT JOIN groups g ON g.id = ig.group_id
      GROUP BY i.id, i.name, i.email
      ORDER BY i.name
    `);
    // MariaDB's JSON_ARRAYAGG includes a JSON NULL for invitees with no groups
    // (from the LEFT JOIN) — strip those out so the client always gets a clean array.
    const cleaned = rows.map((r) => ({
      ...r,
      groups: (typeof r.groups === 'string' ? JSON.parse(r.groups) : r.groups).filter(Boolean)
    }));
    res.json(cleaned);
  } catch (err) {
    next(err);
  }
});

// Update an invitee's name and/or email
router.patch('/invitees/:id', async (req, res, next) => {
  try {
    const { id } = req.params;
    const { name, email } = req.body;
    if (!name || !email) {
      return res.status(400).json({ error: 'name and email are required' });
    }
    const [result] = await pool.query(
      'UPDATE invitees SET name = ?, email = ? WHERE id = ?',
      [name, email, id]
    );
    if (result.affectedRows === 0) {
      return res.status(404).json({ error: 'Invitee not found' });
    }
    res.json({ id: Number(id), name, email });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ error: 'Another invitee already uses this email' });
    }
    next(err);
  }
});

// Remove an invitee entirely (also removes their group memberships and RSVP history,
// since both reference invitees with ON DELETE CASCADE)
router.delete('/invitees/:id', async (req, res, next) => {
  try {
    const { id } = req.params;
    const [result] = await pool.query('DELETE FROM invitees WHERE id = ?', [id]);
    if (result.affectedRows === 0) {
      return res.status(404).json({ error: 'Invitee not found' });
    }
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

// Shared logic: generate/reuse tokens + send invite emails for a list of invitee IDs
async function inviteInviteesToEvent(eventId, inviteeIds, onProgress) {
  const [[event]] = await pool.query('SELECT * FROM events WHERE id = ?', [eventId]);
  if (!event) {
    const err = new Error('Event not found');
    err.status = 404;
    throw err;
  }

  const results = [];
  const failed = [];

  for (const inviteeId of inviteeIds) {
    const [[invitee]] = await pool.query('SELECT * FROM invitees WHERE id = ?', [inviteeId]);
    if (!invitee) continue;

    const token = crypto.randomBytes(24).toString('hex');
    let finalToken = token;
    let reused = false;

    try {
      await pool.query(
        'INSERT INTO rsvps (event_id, invitee_id, token) VALUES (?, ?, ?)',
        [eventId, inviteeId, token]
      );
    } catch (err) {
      if (err.code === 'ER_DUP_ENTRY') {
        const [[existing]] = await pool.query(
          'SELECT token FROM rsvps WHERE event_id = ? AND invitee_id = ?',
          [eventId, inviteeId]
        );
        finalToken = existing.token;
        reused = true;
      } else {
        throw err;
      }
    }

    const rsvpLink = `${process.env.APP_BASE_URL}/rsvp/${finalToken}`;

    if (!reused) {
      // A bad address or a mail server that rejects immediately (rather
      // than bouncing later) shouldn't take down the rest of the batch —
      // catch it here, record it, and keep going. The RSVP row/token still
      // exists for them, so a later "Send Reminders" pass will pick them
      // back up automatically since their status is still "pending".
      try {
        await sendInviteEmail({ to: invitee.email, name: invitee.name, event, rsvpLink });
      } catch (sendErr) {
        failed.push({ inviteeId, email: invitee.email, error: sendErr.message });
        if (onProgress) await onProgress(results.length, failed.length, failed);
        continue;
      }
    }

    results.push({ inviteeId, email: invitee.email, rsvpLink, reused });
    if (onProgress) await onProgress(results.length, failed.length, failed);
  }

  return { eventId, invited: results, failed };
}

// Generate a token per invitee for this event and email the RSVP link
// Check on a background batch send's status/results — poll this after any
// of the send-now endpoints return a sendLogId, since they no longer wait
// for the actual sending to finish before responding.
router.get('/send-log/:id', async (req, res, next) => {
  try {
    const { id } = req.params;
    const [[log]] = await pool.query('SELECT * FROM send_log WHERE id = ?', [id]);
    if (!log) {
      return res.status(404).json({ error: 'Send log not found' });
    }
    res.json({
      ...log,
      failures: log.failures ? JSON.parse(log.failures) : []
    });
  } catch (err) {
    next(err);
  }
});

router.post('/events/:eventId/invite', async (req, res, next) => {
  try {
    const { eventId } = req.params;
    const { inviteeIds } = req.body; // array of invitee IDs

    if (!Array.isArray(inviteeIds) || inviteeIds.length === 0) {
      return res.status(400).json({ error: 'inviteeIds must be a non-empty array' });
    }

    const [[event]] = await pool.query('SELECT id FROM events WHERE id = ?', [eventId]);
    if (!event) {
      return res.status(404).json({ error: 'Event not found' });
    }

    const sendLogId = await createSendLog(eventId, 'invite', inviteeIds.length);
    res.json({ queued: true, sendLogId, total: inviteeIds.length });

    // Runs after the response is already sent — sending is throttled (see
    // lib/mailer.js) and can take several minutes for a large batch, so it
    // can't block the request. Errors are caught here so a failure can't
    // crash the process or vanish unnoticed; they're recorded on the log.
    inviteInviteesToEvent(
      eventId,
      inviteeIds,
      (succeeded, failedCount, failures) => updateSendLogProgress(sendLogId, succeeded, failedCount, failures)
    )
      .then((result) => completeSendLog(sendLogId, result.invited.length, result.failed.length, result.failed))
      .catch((err) => {
        console.error('[invite] background send failed:', err);
        completeSendLog(sendLogId, 0, inviteeIds.length, [{ error: err.message }]).catch(() => {});
      });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    next(err);
  }
});

// Send a one-off test invite to a given address so you can check content
// and appearance before sending to real invitees. Doesn't touch the
// database or create any invitee/RSVP records — the RSVP link in the
// preview is not a real, working link.
router.post('/events/:eventId/test-invite', async (req, res, next) => {
  try {
    const { eventId } = req.params;
    const { email } = req.body;

    if (!email) {
      return res.status(400).json({ error: 'email is required' });
    }

    const [[event]] = await pool.query('SELECT * FROM events WHERE id = ?', [eventId]);
    if (!event) {
      return res.status(404).json({ error: 'Event not found' });
    }

    const rsvpLink = `${process.env.APP_BASE_URL}/rsvp/test-preview-not-a-real-link`;
    await sendInviteEmail({ to: email, name: 'Admin (test)', event, rsvpLink, isTest: true });

    res.json({ eventId: Number(eventId), sentTo: email });
  } catch (err) {
    next(err);
  }
});

// Manually trigger the daily digest right now, instead of waiting for the
// schedule — useful for previewing content/formatting.
router.post('/digest/send-now', async (req, res, next) => {
  try {
    const result = await sendDailyDigest();
    res.json(result);
  } catch (err) {
    next(err);
  }
});

// Manually check for events happening tomorrow and send the day-before
// confirmation reminder to their Yes/Maybe RSVPs, instead of waiting for
// the scheduled check. Safe to click repeatedly — an event only gets this
// reminder once (see day_before_reminder_sent_at).
router.post('/day-before-reminders/send-now', async (req, res, next) => {
  try {
    const prepared = await prepareDayBeforeReminders();

    res.json({
      queued: true,
      events: prepared.map((p) => ({
        eventId: p.event.id,
        title: p.event.title,
        sendLogId: p.sendLogId,
        total: p.total
      }))
    });

    // Runs after the response is already sent — throttled sending (see
    // lib/mailer.js) can take a while for a large guest list.
    (async () => {
      for (const entry of prepared) {
        if (entry.total > 0) {
          await sendDayBeforeReminderBatch(entry);
        }
      }
    })().catch((err) => {
      console.error('[day-before] background send failed:', err);
    });
  } catch (err) {
    next(err);
  }
});

// Invite everyone in a given group to an event (e.g. all "Friends" people)
router.post('/events/:eventId/invite-group/:groupId', async (req, res, next) => {
  try {
    const { eventId, groupId } = req.params;

    const [[event]] = await pool.query('SELECT id FROM events WHERE id = ?', [eventId]);
    if (!event) {
      return res.status(404).json({ error: 'Event not found' });
    }

    const [members] = await pool.query(
      'SELECT invitee_id FROM invitee_groups WHERE group_id = ?',
      [groupId]
    );

    if (members.length === 0) {
      return res.status(404).json({ error: 'No invitees found in this group' });
    }

    const inviteeIds = members.map((m) => m.invitee_id);
    const sendLogId = await createSendLog(eventId, 'invite', inviteeIds.length);
    res.json({ queued: true, sendLogId, total: inviteeIds.length });

    inviteInviteesToEvent(
      eventId,
      inviteeIds,
      (succeeded, failedCount, failures) => updateSendLogProgress(sendLogId, succeeded, failedCount, failures)
    )
      .then((result) => completeSendLog(sendLogId, result.invited.length, result.failed.length, result.failed))
      .catch((err) => {
        console.error('[invite-group] background send failed:', err);
        completeSendLog(sendLogId, 0, inviteeIds.length, [{ error: err.message }]).catch(() => {});
      });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    next(err);
  }
});

// Send a reminder to everyone still marked "pending" for this event
// (optionally scoped to just one group). Reuses each person's existing
// RSVP link — does not generate a new token or touch already-answered invitees.
router.post('/events/:eventId/remind', async (req, res, next) => {
  try {
    const { eventId } = req.params;
    const { groupId } = req.body || {};

    const [[event]] = await pool.query('SELECT * FROM events WHERE id = ?', [eventId]);
    if (!event) {
      return res.status(404).json({ error: 'Event not found' });
    }

    let query = `
      SELECT r.token, i.id AS invitee_id, i.name, i.email
      FROM rsvps r
      JOIN invitees i ON i.id = r.invitee_id
      WHERE r.event_id = ? AND r.status = 'pending'
    `;
    const params = [eventId];

    if (groupId) {
      query += ' AND i.id IN (SELECT invitee_id FROM invitee_groups WHERE group_id = ?)';
      params.push(groupId);
    }

    const [pending] = await pool.query(query, params);

    if (pending.length === 0) {
      return res.json({ queued: true, total: 0 });
    }

    const sendLogId = await createSendLog(eventId, 'reminder', pending.length);
    res.json({ queued: true, sendLogId, total: pending.length });

    (async () => {
      const reminded = [];
      const failed = [];
      for (const person of pending) {
        const rsvpLink = `${process.env.APP_BASE_URL}/rsvp/${person.token}`;
        try {
          await sendReminderEmail({ to: person.email, name: person.name, event, rsvpLink });
          reminded.push({ inviteeId: person.invitee_id, email: person.email });
        } catch (sendErr) {
          failed.push({ inviteeId: person.invitee_id, email: person.email, error: sendErr.message });
        }
        await updateSendLogProgress(sendLogId, reminded.length, failed.length, failed);
      }
      await completeSendLog(sendLogId, reminded.length, failed.length, failed);
    })().catch((err) => {
      console.error('[remind] background send failed:', err);
      completeSendLog(sendLogId, 0, pending.length, [{ error: err.message }]).catch(() => {});
    });
  } catch (err) {
    next(err);
  }
});

// Create a group (e.g. "Friends", "Family")
router.post('/groups', async (req, res, next) => {
  try {
    const { name } = req.body;
    if (!name) {
      return res.status(400).json({ error: 'name is required' });
    }
    const [result] = await pool.query('INSERT INTO groups (name) VALUES (?)', [name]);
    res.json({ id: result.insertId, name });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ error: 'A group with this name already exists' });
    }
    next(err);
  }
});

// List all groups
router.get('/groups', async (req, res, next) => {
  try {
    const [rows] = await pool.query('SELECT id, name FROM groups ORDER BY name');
    res.json(rows);
  } catch (err) {
    next(err);
  }
});

// Add an invitee to a group (safe to call again — duplicates are ignored)
router.post('/invitees/:inviteeId/groups', async (req, res, next) => {
  try {
    const { inviteeId } = req.params;
    const { groupId } = req.body;
    if (!groupId) {
      return res.status(400).json({ error: 'groupId is required' });
    }
    await pool.query(
      'INSERT IGNORE INTO invitee_groups (invitee_id, group_id) VALUES (?, ?)',
      [inviteeId, groupId]
    );
    res.json({ inviteeId: Number(inviteeId), groupId: Number(groupId) });
  } catch (err) {
    next(err);
  }
});

// Remove an invitee from a specific group (doesn't touch the invitee or other groups)
router.delete('/invitees/:inviteeId/groups/:groupId', async (req, res, next) => {
  try {
    const { inviteeId, groupId } = req.params;
    await pool.query(
      'DELETE FROM invitee_groups WHERE invitee_id = ? AND group_id = ?',
      [inviteeId, groupId]
    );
    res.json({ inviteeId: Number(inviteeId), groupId: Number(groupId) });
  } catch (err) {
    next(err);
  }
});

// List everyone in a group
router.get('/groups/:groupId/invitees', async (req, res, next) => {
  try {
    const { groupId } = req.params;
    const [rows] = await pool.query(
      `SELECT i.id, i.name, i.email
       FROM invitees i
       JOIN invitee_groups ig ON ig.invitee_id = i.id
       WHERE ig.group_id = ?
       ORDER BY i.name`,
      [groupId]
    );
    res.json(rows);
  } catch (err) {
    next(err);
  }
});

// Dashboard: see all RSVPs for an event
router.get('/events/:eventId/rsvps', async (req, res, next) => {
  try {
    const { eventId } = req.params;
    const [rows] = await pool.query(
      `SELECT i.name, i.email, r.status, r.guest_count, r.comment, r.responded_at
       FROM rsvps r
       JOIN invitees i ON i.id = r.invitee_id
       WHERE r.event_id = ?
       ORDER BY r.status, i.name`,
      [eventId]
    );
    res.json(rows);
  } catch (err) {
    next(err);
  }
});

module.exports = router;
