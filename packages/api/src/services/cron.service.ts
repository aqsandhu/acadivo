/**
 * @file src/services/cron.service.ts
 * @description Back-compat shim — jobs live in src/jobs/cron.jobs.ts.
 */
export {
  startCronJobs,
  stopCronJobs,
  runJobNow,
  JOBS,
  runFeeReminders,
  runAbsenceAlerts,
  generateMonthlyAttendanceSummary,
  runSubscriptionExpiryWarnings,
  runDatabaseBackup,
} from "../jobs/cron.jobs";
export { startCronJobs as initFeeReminderCron, runFeeReminders as sendFeeDueReminders } from "../jobs/cron.jobs";
