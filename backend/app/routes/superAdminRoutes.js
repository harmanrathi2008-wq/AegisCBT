/**
 * AegisCBT — Modular SuperAdmin Console Router
 * Extracted from server.js for cleaner modularity and code reviewability.
 */

import express from 'express';
import { createModularRouterLimiter } from '../../../middleware/rateLimiters.js';
import { isCompletedExamStatus } from '../../../services/academicAnalyticsService.js';
import { sanitizeHttpUrl, sanitizeStudentForCandidate } from '../../../services/securityUtils.js';

export function createSuperAdminRoutes(deps) {
  const {
    supabaseAdmin,
    verifyAdminJWT,
    requireSuperAdmin,
    decryptStudent,
    invalidateAccessPolicyCache,
    invalidateExamAccessCaches
  } = deps;

  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const router = express.Router();
  router.use('/superadmin', verifyAdminJWT, requireSuperAdmin, createModularRouterLimiter('superadmin_router'));

  // 1. Superadmin Live Stats Overview
  router.get('/superadmin/live-stats', verifyAdminJWT, requireSuperAdmin, async (_req, res) => {
    try {
      const [
        { count: totalStudents, error: errStudents },
        { count: totalBatches, error: errBatches },
        { count: totalExams, error: errExams },
        { count: totalResults, error: errResults },
        { count: totalAttendancePresent },
        { count: totalAttendanceTotal }
      ] = await Promise.all([
        supabaseAdmin.from('students').select('*', { count: 'exact', head: true }),
        supabaseAdmin.from('batches').select('*', { count: 'exact', head: true }).eq('status', 'active'),
        supabaseAdmin.from('exams').select('*', { count: 'exact', head: true }),
        supabaseAdmin.from('exam_results').select('*', { count: 'exact', head: true }),
        supabaseAdmin.from('student_attendance').select('*', { count: 'exact', head: true }).eq('status', 'present'),
        supabaseAdmin.from('student_attendance').select('*', { count: 'exact', head: true })
      ]);

      const attendanceRate = totalAttendanceTotal > 0 ? Math.round((totalAttendancePresent / totalAttendanceTotal) * 100) : null;
      const dbHealthy = !errStudents && !errBatches && !errExams && !errResults;

      res.json({
        totalStudents: totalStudents || 0,
        totalBatches: totalBatches || 0,
        totalExams: totalExams || 0,
        totalResults: totalResults || 0,
        attendanceRate,
        systemHealth: dbHealthy ? 'HEALTHY' : 'DEGRADED'
      });
    } catch (err) {
      console.error('Error fetching live stats:', err.message);
      res.status(500).json({ error: 'Failed to fetch live stats' });
    }
  });

  // 2. Batch Details & Enrolled Students Analytics
  router.get('/superadmin/batch-analytics/:batchId', verifyAdminJWT, requireSuperAdmin, async (req, res) => {
    const { batchId } = req.params;
    if (!UUID_RE.test(String(batchId || '').trim())) {
      return res.status(400).json({ error: 'Invalid batchId UUID format.' });
    }
    try {
      const { data: batch, error: batchErr } = await supabaseAdmin
        .from('batches')
        .select('*')
        .eq('id', batchId)
        .single();

      if (batchErr || !batch) {
        return res.status(404).json({ error: 'Batch not found' });
      }

      const { data: enrollments } = await supabaseAdmin
        .from('student_batch_enrollments')
        .select('student_id, enrolled_at, status, progress_score, students(*)')
        .eq('batch_id', batchId)
        .limit(10000);

      const enrolledStudents = (enrollments || []).map((e) => e.students).filter(Boolean);
      const studentIds = enrolledStudents.map((s) => s.id);

      const examResultsMap = {};
      const attendanceMap = {};

      if (studentIds.length > 0) {
        const CHUNK_SIZE = 200;
        const chunks = [];
        for (let i = 0; i < studentIds.length; i += CHUNK_SIZE) {
          chunks.push(studentIds.slice(i, i + CHUNK_SIZE));
        }

        const chunkResults = await Promise.all(
          chunks.map(async (chunk) => {
            const [resRes, attRes] = await Promise.all([
              supabaseAdmin
                .from('exam_results')
                .select('student_id, percentage, total_score, status')
                .in('student_id', chunk)
                .limit(10000),
              supabaseAdmin
                .from('student_attendance')
                .select('student_id, status')
                .eq('batch_id', batchId)
                .in('student_id', chunk)
                .limit(10000)
            ]);
            return { results: resRes.data || [], att: attRes.data || [] };
          })
        );

        for (const { results, att } of chunkResults) {
          results.forEach((r) => {
            if (!isCompletedExamStatus(r.status)) return;
            if (!examResultsMap[r.student_id]) {
              examResultsMap[r.student_id] = { count: 0, sumPercent: 0 };
            }
            examResultsMap[r.student_id].count += 1;
            examResultsMap[r.student_id].sumPercent += Number(r.percentage || 0);
          });

          att.forEach((a) => {
            if (!attendanceMap[a.student_id]) {
              attendanceMap[a.student_id] = { present: 0, total: 0 };
            }
            attendanceMap[a.student_id].total += 1;
            if (String(a.status || '').toLowerCase() === 'present') {
              attendanceMap[a.student_id].present += 1;
            }
          });
        }
      }

      const studentListWithStats = enrolledStudents.map((student) => {
        const safeStudent = sanitizeStudentForCandidate(decryptStudent(student));
        const rStats = examResultsMap[student.id] || { count: 0, sumPercent: 0 };
        const aStats = attendanceMap[student.id] || { present: 0, total: 0 };
        const avgScore = rStats.count > 0 ? Math.round(rStats.sumPercent / rStats.count) : null;
        const attRate = aStats.total > 0 ? Math.round((aStats.present / aStats.total) * 100) : null;

        return {
          ...safeStudent,
          testsGiven: rStats.count,
          avgScore,
          attendancePercent: attRate
        };
      });

      res.json({ batch, students: studentListWithStats });
    } catch (err) {
      console.error('Error fetching batch analytics:', err.message);
      res.status(500).json({ error: 'Failed to fetch batch analytics' });
    }
  });

  // 3. Update Batch Banner Image
  router.post('/superadmin/update-batch-banner', verifyAdminJWT, requireSuperAdmin, async (req, res) => {
    const { batchId, bannerUrl } = req.body || {};
    const cleanBatchId = String(batchId || '').trim();
    const safeBannerUrl = sanitizeHttpUrl(bannerUrl, '');
    if (!cleanBatchId || !UUID_RE.test(cleanBatchId) || !safeBannerUrl) {
      return res.status(400).json({ error: 'Valid Batch ID UUID and HTTPS Banner URL are required' });
    }
    try {
      const { data, error } = await supabaseAdmin
        .from('batches')
        .update({ banner_url: safeBannerUrl, updated_at: new Date().toISOString() })
        .eq('id', cleanBatchId)
        .select()
        .maybeSingle();

      if (error) throw error;
      if (!data) return res.status(404).json({ error: 'Batch not found.' });
      res.json({ success: true, message: 'Batch banner updated successfully', batch: data });
    } catch (err) {
      console.error('[Update Batch Banner Error]:', err.message);
      res.status(500).json({ error: 'Failed to update batch banner' });
    }
  });

  // 4. Assign Test/Exam to Batch OR Specific Student
  router.post('/superadmin/assign-exam', verifyAdminJWT, requireSuperAdmin, async (req, res) => {
    const { examId, batchId, studentId, customStart, customEnd, note } = req.body || {};
    if (!examId || !batchId || !UUID_RE.test(String(examId).trim()) || !UUID_RE.test(String(batchId).trim())) {
      return res.status(400).json({ error: 'Valid Exam ID and Batch ID UUIDs are required' });
    }
    if (studentId && !UUID_RE.test(String(studentId).trim())) {
      return res.status(400).json({ error: 'Invalid Student ID UUID format' });
    }
    try {
      const accessType = studentId ? 'individual_student' : 'batch';
      const { data, error } = await supabaseAdmin
        .from('exam_assignments')
        .insert({
          exam_id: examId,
          batch_id: batchId,
          student_id: studentId || null,
          access_type: accessType,
          custom_start_time: customStart || null,
          custom_end_time: customEnd || null,
          note: note || null,
          assigned_by: req.user?.id || null
        })
        .select()
        .single();

      if (error) throw error;
      invalidateAccessPolicyCache(studentId || undefined);
      invalidateExamAccessCaches?.(examId, batchId);
      res.json({
        success: true,
        message: `Exam assigned successfully to ${accessType === 'batch' ? 'entire batch' : 'specific student'}`,
        assignment: data
      });
    } catch (err) {
      console.error('[Assign Exam Error]:', err.message);
      res.status(500).json({ error: 'Failed to assign exam' });
    }
  });

  // 5. Mark Attendance for Batch/Student
  router.post('/superadmin/mark-attendance', verifyAdminJWT, requireSuperAdmin, async (req, res) => {
    const { batchId, studentId, date, status, remarks } = req.body || {};
    const cleanBatchId = String(batchId || '').trim();
    const cleanStudentId = String(studentId || '').trim();
    const cleanStatus = String(status || '').trim().toLowerCase();
    if (!cleanBatchId || !cleanStudentId || !cleanStatus || !UUID_RE.test(cleanBatchId) || !UUID_RE.test(cleanStudentId)) {
      return res.status(400).json({ error: 'Valid Batch ID UUID, Student ID UUID, and Status are required' });
    }
    if (!['present', 'absent', 'late', 'excused', 'half_day'].includes(cleanStatus)) {
      return res.status(400).json({ error: 'Invalid attendance status.' });
    }
    const cleanDate = date ? String(date).trim() : new Date().toISOString().split('T')[0];
    if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
      return res.status(400).json({ error: 'Invalid date format (expected YYYY-MM-DD).' });
    }
    try {
      const { data, error } = await supabaseAdmin
        .from('student_attendance')
        .upsert({
          batch_id: cleanBatchId,
          student_id: cleanStudentId,
          date: cleanDate,
          status: cleanStatus,
          remarks: remarks ? String(remarks).trim().slice(0, 500) : null,
          marked_by: req.user?.id || null
        }, { onConflict: 'student_id,batch_id,date' })
        .select()
        .single();

      if (error) throw error;
      res.json({ success: true, message: 'Attendance marked successfully', attendance: data });
    } catch (err) {
      console.error('[Mark Attendance Error]:', err.message);
      res.status(500).json({ error: 'Failed to mark attendance' });
    }
  });

  // 6. Post Targeted Announcement
  router.post('/superadmin/post-announcement', verifyAdminJWT, requireSuperAdmin, async (req, res) => {
    const { batchId, targetStudentId, title, content, fileUrl } = req.body || {};
    if (!batchId || !UUID_RE.test(String(batchId).trim()) || !title || !content) {
      return res.status(400).json({ error: 'Valid Batch ID UUID, Title, and Content are required' });
    }
    if (targetStudentId && !UUID_RE.test(String(targetStudentId).trim())) {
      return res.status(400).json({ error: 'Invalid targetStudentId UUID format' });
    }
    let safeFileUrl = null;
    if (fileUrl) {
      safeFileUrl = sanitizeHttpUrl(fileUrl, '');
      if (!safeFileUrl) {
        return res.status(400).json({ error: 'Announcement fileUrl must be a valid HTTPS URL.' });
      }
    }
    try {
      const { data, error } = await supabaseAdmin
        .from('batch_announcements')
        .insert({
          batch_id: batchId,
          target_student_id: targetStudentId || null,
          title: String(title).trim().slice(0, 200),
          content: String(content).trim().slice(0, 5000),
          file_url: safeFileUrl,
          author_name: 'Superadmin'
        })
        .select()
        .single();

      if (error) throw error;
      res.json({ success: true, message: 'Announcement posted successfully', announcement: data });
    } catch (err) {
      console.error('[Post Superadmin Announcement Error]:', err.message);
      res.status(500).json({ error: 'Failed to post announcement' });
    }
  });

  // 7. Upload Targeted Study Material
  router.post('/superadmin/upload-study-material', verifyAdminJWT, requireSuperAdmin, async (req, res) => {
    const { batchId, targetStudentId, title, description, fileUrl, fileType, subjectCategory } = req.body || {};
    const safeFileUrl = sanitizeHttpUrl(fileUrl, '');
    if (!batchId || !UUID_RE.test(String(batchId).trim()) || !title || !safeFileUrl) {
      return res.status(400).json({ error: 'Valid Batch ID UUID, Title, and HTTPS File URL are required' });
    }
    if (targetStudentId && !UUID_RE.test(String(targetStudentId).trim())) {
      return res.status(400).json({ error: 'Invalid targetStudentId UUID format' });
    }
    try {
      const { data, error } = await supabaseAdmin
        .from('batch_study_materials')
        .insert({
          batch_id: batchId,
          target_student_id: targetStudentId || null,
          title: String(title).trim().slice(0, 200),
          description: description ? String(description).trim().slice(0, 2000) : null,
          file_url: safeFileUrl,
          file_type: fileType || 'PDF',
          subject_category: subjectCategory || 'General'
        })
        .select()
        .single();

      if (error) throw error;
      res.json({ success: true, message: 'Study material uploaded successfully', material: data });
    } catch (err) {
      console.error('[Upload Study Material Error]:', err.message);
      res.status(500).json({ error: 'Failed to upload study material' });
    }
  });

  // 8. Get Full Detailed Profile of Student
  router.get('/superadmin/student-full-profile/:studentId', verifyAdminJWT, requireSuperAdmin, async (req, res) => {
    const { studentId } = req.params;
    if (!UUID_RE.test(String(studentId || '').trim())) {
      return res.status(400).json({ error: 'Invalid studentId UUID format' });
    }
    try {
      const { data: student, error: studentErr } = await supabaseAdmin
        .from('students')
        .select('id, user_id, application_id, roll_no, full_name, email, phone, date_of_birth, dob, category, gender, father_name, mother_name, address, photo_url, status, is_suspended, created_at, updated_at')
        .eq('id', studentId)
        .single();

      if (studentErr || !student) {
        return res.status(404).json({ error: 'Student not found' });
      }

      const [
        { data: enrollments },
        { data: examResults },
        { data: attendance },
        { data: assignedExams }
      ] = await Promise.all([
        supabaseAdmin.from('student_batch_enrollments').select('id, batch_id, status, enrolled_at, progress_score, batches(id, title, batch_type, status)').eq('student_id', studentId).limit(100),
        supabaseAdmin.from('exam_results').select('id, exam_id, status, total_score, total_marks, percentage, submitted_at, started_at, attempt_number, exams(title, subject)').eq('student_id', studentId).order('submitted_at', { ascending: false }).limit(100),
        supabaseAdmin.from('student_attendance').select('id, date, status, batch_id, created_at').eq('student_id', studentId).order('date', { ascending: false }).limit(200),
        supabaseAdmin.from('exam_assignments').select('id, exam_id, batch_id, status, created_at, exams(title, subject), batches(title)').eq('student_id', studentId).limit(100)
      ]);

      const decryptedProfile = decryptStudent(student);
      res.json({
        student: {
          ...decryptedProfile,
          dob: decryptedProfile.dob || decryptedProfile.date_of_birth || null
        },
        enrollments: enrollments || [],
        examResults: examResults || [],
        attendance: attendance || [],
        assignedExams: assignedExams || []
      });
    } catch (err) {
      console.error('[Student Full Profile Error]:', err.message);
      res.status(500).json({ error: 'Failed to fetch student profile' });
    }
  });

  return router;
}
