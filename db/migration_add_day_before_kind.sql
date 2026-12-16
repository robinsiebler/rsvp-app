-- =====================================================
-- Migration: extend send_log.kind to allow 'day_before'
-- Run this AFTER migration_add_send_log.sql (needs that table to exist).
-- Safe to run against the existing rsvp database.
-- =====================================================

ALTER TABLE send_log MODIFY COLUMN kind ENUM('invite', 'reminder', 'cancellation', 'day_before') NOT NULL;
