-- ============================================
-- Automation Execution: Database Migration
-- Run this in the Supabase SQL Editor
-- ============================================

-- 1. Add automation_id column to runs table
-- Links automated runs back to the automation that created them
ALTER TABLE runs
ADD COLUMN IF NOT EXISTS automation_id UUID REFERENCES automations(id) ON DELETE SET NULL;

-- Index for querying runs by automation
CREATE INDEX IF NOT EXISTS idx_runs_automation_id
ON runs(automation_id)
WHERE automation_id IS NOT NULL;

-- 2. Create notifications table (if not already created)
CREATE TABLE IF NOT EXISTS notifications (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  publisher_id UUID NOT NULL REFERENCES publishers(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('automation_complete', 'automation_failed', 'system')),
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  preview_data JSONB DEFAULT '{}'::jsonb,
  is_read BOOLEAN DEFAULT FALSE,
  related_run_id UUID REFERENCES runs(id) ON DELETE SET NULL,
  related_automation_id UUID REFERENCES automations(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Index for fetching user's notifications
CREATE INDEX IF NOT EXISTS idx_notifications_publisher_id
ON notifications(publisher_id, created_at DESC);

-- Index for unread count
CREATE INDEX IF NOT EXISTS idx_notifications_unread
ON notifications(publisher_id)
WHERE is_read = FALSE;

-- 3. RLS policies for notifications
ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;

-- Users can read their own notifications
CREATE POLICY "Users can view own notifications"
ON notifications FOR SELECT
USING (publisher_id = auth.uid());

-- Users can mark their own notifications as read
CREATE POLICY "Users can update own notifications"
ON notifications FOR UPDATE
USING (publisher_id = auth.uid())
WITH CHECK (publisher_id = auth.uid());

-- Only service role can insert notifications (automation runs)
-- No INSERT policy for authenticated users — INSERT happens via service role
