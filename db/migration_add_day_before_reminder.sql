-- =====================================================
-- Migration: add day-before-reminder tracking
-- Safe to run against the existing rsvp database — only adds a column.
-- =====================================================

ALTER TABLE events ADD COLUMN day_before_reminder_sent_at TIMESTAMP NULL DEFAULT NULL;
