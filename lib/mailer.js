const nodemailer = require('nodemailer');
const { htmlToPlainText } = require('./sanitize');

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

// Formats a "YYYY-MM-DD HH:MM:SS" wall-clock string (as stored, no timezone)
// for display, without ever constructing a Date object out of it — this
// guarantees the recipient sees exactly the digits the admin typed,
// regardless of what timezone the server happens to run in.
function formatEventDate(raw) {
  if (!raw) return '';
  const [datePart, timePart] = String(raw).replace('T', ' ').split(' ');
  const [year, month, day] = datePart.split('-').map(Number);
  // Date.UTC/getUTCDay is only used to look up the weekday name — this is a
  // pure calendar calculation and is not affected by the runtime's timezone.
  const weekday = WEEKDAY_NAMES[new Date(Date.UTC(year, month - 1, day)).getUTCDay()];
  let out = `${weekday}, ${MONTH_NAMES[month - 1]} ${day}, ${year}`;
  if (timePart) {
    const [hour, minute] = timePart.split(':').map(Number);
    const period = hour >= 12 ? 'PM' : 'AM';
    const hour12 = hour % 12 === 0 ? 12 : hour % 12;
    out += ` at ${hour12}:${String(minute).padStart(2, '0')} ${period}`;
  }
  return out;
}

const transporter = nodemailer.createTransport({
  host: process.env.SMTP_HOST,
  port: Number(process.env.SMTP_PORT) || 465,
  secure: true,
  auth: {
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASSWORD
  },
  // Without pooling, nodemailer opens a fresh TCP+TLS connection for every
  // single sendMail() call — fine for one-off sends, but for a batch of
  // dozens of invites the handshake overhead alone can push total time
  // past a reverse-proxy or browser timeout. Pooling reuses a small set
  // of persistent connections across the whole batch instead.
  pool: true,
  maxConnections: 3,
  maxMessages: 100,
  // Some SMTP providers enforce its own send-rate limit ("too many mails... within
  // the last 5 minutes") — pooling alone sends fast enough to trip it on
  // any batch of more than ~25 or so. This caps us well under that so a
  // large batch queues up and drains gradually instead of getting rejected
  // partway through.
  rateDelta: 5 * 60 * 1000,
  rateLimit: 15
});

async function sendInviteEmail({ to, name, event, rsvpLink, isTest = false }) {
  const eventDate = formatEventDate(event.event_date);

  await transporter.sendMail({
    from: process.env.SMTP_FROM,
    to,
    subject: `${isTest ? '[TEST PREVIEW] ' : ''}You're invited: ${event.title}`,
    text:
      (isTest ? `This is a test preview — it was not sent to any real invitees.\n\n` : '') +
      `Hi ${name},\n\n` +
      `You're invited to ${event.title}!\n\n` +
      `When: ${eventDate}\n` +
      `Where: ${event.location || 'TBD'}\n\n` +
      `${htmlToPlainText(event.description)}\n\n` +
      `Please RSVP here: ${rsvpLink}\n\n` +
      `Hope to see you there!`,
    html: `
      ${isTest ? '<p style="background:#fff3cd;padding:8px 12px;border-radius:4px;"><strong>Test preview</strong> — this was not sent to any real invitees.</p>' : ''}
      <p>Hi ${name},</p>
      <p>You're invited to <strong>${event.title}</strong>!</p>
      <p><strong>When:</strong> ${eventDate}<br>
      <strong>Where:</strong> ${event.location || 'TBD'}</p>
      ${event.description || ''}
      <p>
        <a href="${rsvpLink}"
           style="display:inline-block;padding:10px 20px;background:#4a90d9;
                  color:#fff;text-decoration:none;border-radius:4px;">
          RSVP Now
        </a>
      </p>
      <p>Hope to see you there!</p>
    `
  });
}

async function sendReminderEmail({ to, name, event, rsvpLink }) {
  const eventDate = formatEventDate(event.event_date);

  await transporter.sendMail({
    from: process.env.SMTP_FROM,
    to,
    subject: `Reminder: please RSVP for ${event.title}`,
    text:
      `Hi ${name},\n\n` +
      `Just a friendly reminder — we haven't heard back from you yet about ${event.title}.\n\n` +
      `When: ${eventDate}\n` +
      `Where: ${event.location || 'TBD'}\n\n` +
      `${htmlToPlainText(event.description)}\n\n` +
      `Please RSVP here when you get a chance: ${rsvpLink}\n\n` +
      `Hope to see you there!`,
    html: `
      <p>Hi ${name},</p>
      <p>Just a friendly reminder — we haven't heard back from you yet about <strong>${event.title}</strong>.</p>
      <p><strong>When:</strong> ${eventDate}<br>
      <strong>Where:</strong> ${event.location || 'TBD'}</p>
      ${event.description || ''}
      <p>
        <a href="${rsvpLink}"
           style="display:inline-block;padding:10px 20px;background:#4a90d9;
                  color:#fff;text-decoration:none;border-radius:4px;">
          RSVP Now
        </a>
      </p>
      <p>Hope to see you there!</p>
    `
  });
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function sendCancellationEmail({ to, name, event, message }) {
  const eventDate = formatEventDate(event.event_date);
  // The cancellation reason is plain text typed by the admin (not the rich-text
  // editor), so escape it for HTML and turn line breaks into <br> ourselves.
  const messageHtml = escapeHtml(message).replace(/\n/g, '<br>');

  await transporter.sendMail({
    from: process.env.SMTP_FROM,
    to,
    subject: `Cancelled: ${event.title}`,
    text:
      `Hi ${name},\n\n` +
      `Unfortunately ${event.title} (originally ${eventDate}${event.location ? ` at ${event.location}` : ''}) has been cancelled.\n\n` +
      `${message}\n\n` +
      `Sorry for any inconvenience!`,
    html: `
      <p>Hi ${name},</p>
      <p>Unfortunately <strong>${event.title}</strong> (originally ${eventDate}${event.location ? ` at ${event.location}` : ''}) has been
      <strong style="color:#c0392b;">cancelled</strong>.</p>
      <p>${messageHtml}</p>
      <p>Sorry for any inconvenience!</p>
    `
  });
}

// Sent the evening before an event to everyone who already said Yes or
// Maybe — a "see you tomorrow" confirmation, not a nag to respond, so the
// tone and subject are deliberately different from sendReminderEmail.
async function sendDayBeforeReminderEmail({ to, name, event, rsvpLink }) {
  const eventDate = formatEventDate(event.event_date);

  await transporter.sendMail({
    from: process.env.SMTP_FROM,
    to,
    subject: `Tomorrow: ${event.title}`,
    text:
      `Hi ${name},\n\n` +
      `Just a heads up — ${event.title} is tomorrow!\n\n` +
      `When: ${eventDate}\n` +
      `Where: ${event.location || 'TBD'}\n\n` +
      `${htmlToPlainText(event.description)}\n\n` +
      `Need to change your guest count or add a note? Update it here: ${rsvpLink}\n\n` +
      `See you soon!`,
    html: `
      <p>Hi ${name},</p>
      <p>Just a heads up — <strong>${event.title}</strong> is tomorrow!</p>
      <p><strong>When:</strong> ${eventDate}<br>
      <strong>Where:</strong> ${event.location || 'TBD'}</p>
      ${event.description || ''}
      <p>
        <a href="${rsvpLink}"
           style="display:inline-block;padding:10px 20px;background:#4a90d9;
                  color:#fff;text-decoration:none;border-radius:4px;">
          View / Update Your RSVP
        </a>
      </p>
      <p>See you soon!</p>
    `
  });
}

// activeEvents: [{ event, counts: { yes, no, maybe, pending } }, ...]
async function sendDigestEmail({ to, activeEvents }) {
  const rowsText = activeEvents.map(({ event, counts }) => {
    const eventDate = formatEventDate(event.event_date);
    return `${event.title} (${eventDate}${event.location ? ` at ${event.location}` : ''})\n` +
      `  Yes: ${counts.yes}   No: ${counts.no}   Maybe: ${counts.maybe}   Pending: ${counts.pending}`;
  }).join('\n\n');

  const rowsHtml = activeEvents.map(({ event, counts }) => {
    const eventDate = formatEventDate(event.event_date);
    return `
      <div style="margin-bottom:16px; padding:12px; background:#f4f6f8; border-radius:6px;">
        <div style="font-weight:bold; margin-bottom:4px;">${event.title}</div>
        <div style="color:#555; font-size:0.9em; margin-bottom:10px;">${eventDate}${event.location ? ` at ${event.location}` : ''}</div>
        <span style="display:inline-block;background:#e3f6e8;color:#27ae60;border-radius:6px;padding:4px 10px;font-weight:bold;margin-right:6px;">Yes: ${counts.yes}</span>
        <span style="display:inline-block;background:#fdecea;color:#c0392b;border-radius:6px;padding:4px 10px;font-weight:bold;margin-right:6px;">No: ${counts.no}</span>
        <span style="display:inline-block;background:#fff3cd;color:#8a6100;border-radius:6px;padding:4px 10px;font-weight:bold;margin-right:6px;">Maybe: ${counts.maybe}</span>
        <span style="display:inline-block;background:#eaeef1;color:#555;border-radius:6px;padding:4px 10px;font-weight:bold;">Pending: ${counts.pending}</span>
      </div>
    `;
  }).join('');

  const count = activeEvents.length;

  await transporter.sendMail({
    from: process.env.SMTP_FROM,
    to,
    subject: `RSVP daily digest — ${count} active event${count === 1 ? '' : 's'}`,
    text: `Here's where things stand:\n\n${rowsText}`,
    html: `<p>Here's where things stand:</p>${rowsHtml}`
  });
}

module.exports = { sendInviteEmail, sendReminderEmail, sendCancellationEmail, sendDigestEmail, sendDayBeforeReminderEmail };
