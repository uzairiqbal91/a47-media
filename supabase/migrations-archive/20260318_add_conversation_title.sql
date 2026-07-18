-- Add title column to agent_conversations for chat history UI
ALTER TABLE public.agent_conversations ADD COLUMN IF NOT EXISTS title text;
