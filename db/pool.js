const mysql = require('mysql2/promise');

const pool = mysql.createPool({
  host: process.env.DB_HOST,
  port: process.env.DB_PORT || 3306,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  charset: 'utf8mb4',
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
  // Return DATETIME/TIMESTAMP columns as the literal strings stored in the
  // database (e.g. "2026-09-01 19:00:00") instead of JS Date objects. This
  // app treats event times as plain wall-clock values with no timezone —
  // whatever the admin typed is what invitees should see — so letting the
  // driver construct Date objects (which assumes the container's local
  // timezone) risks silently shifting the displayed time.
  dateStrings: true
});

module.exports = pool;
