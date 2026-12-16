-- =====================================================
-- RSVP System Schema (MariaDB)
-- =====================================================

CREATE TABLE IF NOT EXISTS events (
    id                          INT AUTO_INCREMENT PRIMARY KEY,
    title                       VARCHAR(255)  NOT NULL,
    description                 TEXT          NULL,
    event_date                  DATETIME      NOT NULL,
    location                    VARCHAR(255)  NULL,
    cancelled_at                TIMESTAMP     NULL DEFAULT NULL,
    day_before_reminder_sent_at TIMESTAMP     NULL DEFAULT NULL,
    created_at                  TIMESTAMP     DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS invitees (
    id            INT AUTO_INCREMENT PRIMARY KEY,
    name          VARCHAR(255)  NOT NULL,
    email         VARCHAR(255)  NOT NULL UNIQUE,
    created_at    TIMESTAMP     DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS rsvps (
    id            INT AUTO_INCREMENT PRIMARY KEY,
    event_id      INT           NOT NULL,
    invitee_id    INT           NOT NULL,
    token         VARCHAR(64)   NOT NULL UNIQUE,
    status        ENUM('pending', 'yes', 'no', 'maybe') DEFAULT 'pending',
    guest_count   INT           DEFAULT 0,
    comment       TEXT          NULL,
    responded_at  TIMESTAMP     NULL,
    created_at    TIMESTAMP     DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT fk_rsvps_event
        FOREIGN KEY (event_id) REFERENCES events(id)
        ON DELETE CASCADE,

    CONSTRAINT fk_rsvps_invitee
        FOREIGN KEY (invitee_id) REFERENCES invitees(id)
        ON DELETE CASCADE,

    CONSTRAINT uq_event_invitee
        UNIQUE (event_id, invitee_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Speeds up the RSVP page lookup: yourdomain.com/rsvp/<token>
CREATE INDEX idx_rsvps_token ON rsvps(token);
-- =====================================================
-- Migration: add invitee groups (e.g. "Friends", "Family")
-- Safe to run against the existing rsvp database — only adds new tables.
-- =====================================================

CREATE TABLE IF NOT EXISTS groups (
    id            INT AUTO_INCREMENT PRIMARY KEY,
    name          VARCHAR(100)  NOT NULL UNIQUE,
    created_at    TIMESTAMP     DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS invitee_groups (
    invitee_id    INT NOT NULL,
    group_id      INT NOT NULL,
    PRIMARY KEY (invitee_id, group_id),

    CONSTRAINT fk_ig_invitee
        FOREIGN KEY (invitee_id) REFERENCES invitees(id)
        ON DELETE CASCADE,

    CONSTRAINT fk_ig_group
        FOREIGN KEY (group_id) REFERENCES groups(id)
        ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Batch sends (invites/reminders/cancellations) are throttled to respect
-- the mail provider's rate limit and can take several minutes, so they run
-- in the background rather than blocking the HTTP request. This table is
-- how the admin UI can check on a send's outcome after the fact.
CREATE TABLE IF NOT EXISTS send_log (
    id            INT AUTO_INCREMENT PRIMARY KEY,
    event_id      INT NOT NULL,
    kind          ENUM('invite', 'reminder', 'cancellation', 'day_before') NOT NULL,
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
