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
