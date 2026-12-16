-- ============================================================================
-- DIAGNOSTIC: Check Existing Database Schema
-- Run this to see exactly what tables and columns already exist
-- ============================================================================

-- List all public tables
SELECT table_name 
FROM information_schema.tables 
WHERE table_schema = 'public' 
ORDER BY table_name;

-- Show columns in each table
SELECT table_name, column_name, data_type, is_nullable
FROM information_schema.columns 
WHERE table_schema = 'public' 
ORDER BY table_name, ordinal_position;

-- Check if exam_sessions table exists
SELECT EXISTS(
  SELECT 1 FROM information_schema.tables 
  WHERE table_schema = 'public' AND table_name = 'exam_sessions'
) AS exam_sessions_exists;

-- Check if proctoring_sessions table exists
SELECT EXISTS(
  SELECT 1 FROM information_schema.tables 
  WHERE table_schema = 'public' AND table_name = 'proctoring_sessions'
) AS proctoring_sessions_exists;

-- Check foreign keys
SELECT constraint_name, table_name, column_name, referenced_table_name, referenced_column_name
FROM information_schema.key_column_usage
WHERE table_schema = 'public' AND referenced_table_schema = 'public'
ORDER BY table_name, constraint_name;
