const express = require('express');
const router = express.Router();
const pool = require('../db/pool');

// Look up RSVP details by token — used by rsvp.html to render the form
router.get('/:token', async (req, res, next) => {
  try {
    const { token } = req.params;
    const [[row]] = await pool.query(
      `SELECT r.status, r.guest_count, r.comment,
              i.name,
              e.title, e.description, e.event_date, e.location
       FROM rsvps r
       JOIN invitees i ON i.id = r.invitee_id
       JOIN events e ON e.id = r.event_id
       WHERE r.token = ?`,
      [token]
    );

    if (!row) {
      return res.status(404).json({ error: 'Invalid or expired RSVP link' });
    }

    res.json(row);
  } catch (err) {
    next(err);
  }
});

// Submit an RSVP response
router.post('/:token', async (req, res, next) => {
  try {
    const { token } = req.params;
    const { status, guest_count, comment } = req.body;

    if (!['yes', 'no', 'maybe'].includes(status)) {
      return res.status(400).json({ error: 'status must be yes, no, or maybe' });
    }

    const [result] = await pool.query(
      `UPDATE rsvps
       SET status = ?, guest_count = ?, comment = ?, responded_at = NOW()
       WHERE token = ?`,
      [status, guest_count || 0, comment || null, token]
    );

    if (result.affectedRows === 0) {
      return res.status(404).json({ error: 'Invalid or expired RSVP link' });
    }

    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
