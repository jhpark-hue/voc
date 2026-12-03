import { sql } from "./db";

// Execute department change (shared logic for immediate and scheduled changes)
export async function executeDepartmentChange(
  oldDepartment: string,
  newDepartment: string,
  changeId: string
): Promise<{
  petitions: number;
  users: number;
  approvalLines: number;
  responseTemplates: number;
  ragData: number;
  responseFeedback: number;
}> {
  console.log(`[department-change] Executing change: ${oldDepartment} -> ${newDepartment} (ID: ${changeId})`);

  const result = await sql`
    WITH 
    petition_main_updates AS (
      UPDATE petitions 
      SET department = ${newDepartment}, updated_at = NOW() 
      WHERE department = ${oldDepartment}
      RETURNING id
    ),
    petition_collab_updates AS (
      UPDATE petitions 
      SET collaborative_departments = (
        SELECT COALESCE(
          jsonb_agg(
            CASE 
              WHEN jsonb_typeof(elem) = 'string' AND elem = to_jsonb(${oldDepartment}) THEN to_jsonb(${newDepartment})
              ELSE elem
            END
          ),
          '[]'::jsonb
        )
        FROM jsonb_array_elements(COALESCE(collaborative_departments, '[]'::jsonb)) elem
      ),
      updated_at = NOW()
      WHERE collaborative_departments IS NOT NULL 
        AND collaborative_departments @> jsonb_build_array(${oldDepartment})
      RETURNING id
    ),
    user_updates AS (
      UPDATE users 
      SET department = ${newDepartment} 
      WHERE department = ${oldDepartment}
      RETURNING id
    ),
    approval_line_updates AS (
      UPDATE approval_lines 
      SET department = ${newDepartment}, updated_at = NOW() 
      WHERE department = ${oldDepartment}
      RETURNING id
    ),
    response_template_updates AS (
      UPDATE response_templates 
      SET department = ${newDepartment}, updated_at = NOW() 
      WHERE department = ${oldDepartment}
      RETURNING id
    ),
    rag_data_updates AS (
      UPDATE rag_data 
      SET department = ${newDepartment} 
      WHERE department = ${oldDepartment}
      RETURNING id
    ),
    response_feedback_updates AS (
      UPDATE response_feedback 
      SET department = ${newDepartment} 
      WHERE department = ${oldDepartment}
      RETURNING id
    ),
    counts AS (
      SELECT 
        (SELECT COUNT(*)::int FROM petition_main_updates) as petitions,
        (SELECT COUNT(*)::int FROM user_updates) as users,
        (SELECT COUNT(*)::int FROM approval_line_updates) as approval_lines,
        (SELECT COUNT(*)::int FROM response_template_updates) as response_templates,
        (SELECT COUNT(*)::int FROM rag_data_updates) as rag_data,
        (SELECT COUNT(*)::int FROM response_feedback_updates) as response_feedback
    ),
    update_history AS (
      UPDATE department_change_history
      SET 
        affected_data = (
          SELECT jsonb_build_object(
            'petitions', petitions,
            'users', users,
            'approvalLines', approval_lines,
            'responseTemplates', response_templates,
            'ragData', rag_data,
            'responseFeedback', response_feedback
          )
          FROM counts
        ),
        status = 'completed'
      WHERE id = ${changeId}
      RETURNING id
    )
    SELECT * FROM counts
  `;

  const affectedData = {
    petitions: result[0]?.petitions || 0,
    users: result[0]?.users || 0,
    approvalLines: result[0]?.approval_lines || 0,
    responseTemplates: result[0]?.response_templates || 0,
    ragData: result[0]?.rag_data || 0,
    responseFeedback: result[0]?.response_feedback || 0,
  };

  console.log(`[department-change] Change executed successfully:`, affectedData);
  return affectedData;
}

// Check and execute scheduled department changes
export async function executeScheduledDepartmentChanges(): Promise<void> {
  console.log(`[department-scheduler] Checking for scheduled changes...`);

  try {
    // Check if database is available (sql will be undefined if not provisioned)
    if (!sql) {
      console.log(`[department-scheduler] Database not available, skipping scheduled change check`);
      return;
    }

    // Get all pending changes that should be executed today or earlier
    const now = new Date();
    now.setHours(0, 0, 0, 0);

    let pendingChanges;
    try {
      pendingChanges = await sql`
        SELECT 
          id,
          old_department,
          new_department,
          effective_date
        FROM department_change_history
        WHERE status = 'pending'
          AND effective_date <= ${now.toISOString()}
        ORDER BY effective_date ASC
      `;
    } catch (dbError: any) {
      // If the table or column doesn't exist, this is expected for MemStorage mode
      if (dbError?.code === '42P01' || dbError?.code === '42703') {
        console.log(`[department-scheduler] Database table/column not found, skipping (using MemStorage)`);
        return;
      }
      throw dbError;
    }

    if (pendingChanges.length === 0) {
      console.log(`[department-scheduler] No scheduled changes to execute`);
      return;
    }

    console.log(`[department-scheduler] Found ${pendingChanges.length} scheduled changes to execute`);

    for (const change of pendingChanges) {
      try {
        await executeDepartmentChange(
          change.old_department,
          change.new_department,
          change.id
        );
        console.log(`[department-scheduler] Successfully executed change: ${change.id}`);
      } catch (error) {
        console.error(`[department-scheduler] Failed to execute change ${change.id}:`, error);
        // Mark as failed but don't stop processing other changes
        await sql`
          UPDATE department_change_history
          SET status = 'cancelled'
          WHERE id = ${change.id}
        `;
      }
    }

    console.log(`[department-scheduler] Completed processing ${pendingChanges.length} changes`);
  } catch (error) {
    console.error("[department-scheduler] Error checking scheduled changes:", error);
  }
}

// Start scheduler (runs every day at midnight)
export function startDepartmentChangeScheduler(): void {
  // Run immediately on startup to catch any missed changes
  executeScheduledDepartmentChanges();

  // Then run every hour (check if any changes need to be executed)
  // This ensures changes are executed promptly even if server was down at midnight
  setInterval(() => {
    executeScheduledDepartmentChanges();
  }, 60 * 60 * 1000); // Every hour

  console.log("[department-scheduler] Scheduler started - checking every hour");
}
