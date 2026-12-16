-- =====================================================
-- Migration: add send_log table for background batch sends
-- Safe to run against the existing rsvp database.
-- =====================================================

CREATE TABLE IF NOT EXISTS send_log (
    id            INT AUTO_INCREMENT PRIMARY KEY,
    event_id      INT NOT NULL,
    kind          ENUM('invite', 'reminder', 'cancellation') NOT NULL,
    total         INT NOT NULL,
    succeeded     INT NOT NULL DEFAULT 0,
    failed        INT NOT NULL DEFAULT 0,
    failures      TEXT NULL,
    status        ENUM('in_progress', 'completed') NOT NULL DEFAULT 'in_progress',
    started_at    TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    completed_at  TIMESTAMP NULL,

    CONSTRAINT fk_send_log_event
        FOREIGN KEY (event_id) REFERENCES events(id)
        ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
