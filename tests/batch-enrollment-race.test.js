import test from 'node:test';
import assert from 'node:assert/strict';
import { persistBatchEnrollment } from '../backend/app/routes/batchRoutes.js';

function createEnrollmentDb(initialEnrollment = null) {
  let enrollment = initialEnrollment ? { ...initialEnrollment } : null;

  return {
    from(tableName) {
      assert.equal(tableName, 'student_batch_enrollments');
      let operation = null;
      let values = null;
      const filters = [];
      let excludedStatuses = [];

      const query = {
        update(nextValues) {
          operation = 'update';
          values = nextValues;
          return query;
        },
        insert(rows) {
          operation = 'insert';
          values = rows[0];
          return query;
        },
        select() {
          return query;
        },
        eq(field, value) {
          filters.push([field, value]);
          return query;
        },
        not(field, operator, value) {
          assert.equal(field, 'status');
          assert.equal(operator, 'in');
          excludedStatuses = value.replace(/[()]/g, '').split(',');
          return query;
        },
        async maybeSingle() {
          if (operation === 'update') {
            const matches = enrollment &&
              filters.every(([field, value]) => enrollment[field] === value) &&
              !excludedStatuses.includes(enrollment.status);
            if (!matches) return { data: null, error: null };
            enrollment = { ...enrollment, ...values };
            return { data: { ...enrollment }, error: null };
          }
          if (operation === 'insert') {
            if (enrollment) return { data: null, error: { code: '23505' } };
            enrollment = { ...values };
            return { data: { ...enrollment }, error: null };
          }
          return { data: enrollment ? { ...enrollment } : null, error: null };
        }
      };

      return query;
    },
    getEnrollment() {
      return enrollment ? { ...enrollment } : null;
    }
  };
}

test('enrollment persistence does not reactivate a concurrently suspended enrollment', async () => {
  const db = createEnrollmentDb({
    student_id: 'student-1',
    batch_id: 'batch-1',
    status: 'suspended',
    access_source: 'admin',
    expires_at: null
  });

  const result = await persistBatchEnrollment(db, {
    student_id: 'student-1',
    batch_id: 'batch-1',
    status: 'active',
    access_source: 'passcode',
    expires_at: null
  });

  assert.equal(result.blocked, true);
  assert.equal(db.getEnrollment().status, 'suspended');
});

test('enrollment persistence updates an eligible existing enrollment', async () => {
  const db = createEnrollmentDb({
    student_id: 'student-2',
    batch_id: 'batch-2',
    status: 'active',
    access_source: 'passcode',
    expires_at: null
  });

  const result = await persistBatchEnrollment(db, {
    student_id: 'student-2',
    batch_id: 'batch-2',
    status: 'active',
    access_source: 'free',
    expires_at: '2027-01-01T00:00:00.000Z'
  });

  assert.equal(result.blocked, false);
  assert.equal(result.enrollment.access_source, 'free');
  assert.equal(result.enrollment.expires_at, '2027-01-01T00:00:00.000Z');
});

test('authorized admin enrollment can intentionally reactivate a suspended record', async () => {
  const db = createEnrollmentDb({
    student_id: 'student-3',
    batch_id: 'batch-3',
    status: 'suspended',
    access_source: 'admin',
    expires_at: null
  });

  const result = await persistBatchEnrollment(db, {
    student_id: 'student-3',
    batch_id: 'batch-3',
    status: 'active',
    access_source: 'admin',
    expires_at: null
  }, { allowTerminalReactivation: true });

  assert.equal(result.blocked, false);
  assert.equal(db.getEnrollment().status, 'active');
});
