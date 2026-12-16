-- =====================================================
-- Migration: add event cancellation support
-- Safe to run against the existing rsvp database — only adds a column.
-- =====================================================

ALTER TABLE events ADD COLUMN cancelled_at TIMESTAMP NULL DEFAULT NULL;
