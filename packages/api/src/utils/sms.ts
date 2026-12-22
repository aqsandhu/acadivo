/**
 * @file src/utils/sms.ts
 * @description Back-compat shim — SMS lives in services/sms.service.ts (provider based).
 */
export {
  sendSMS,
  sendSmsMessage,
  sendBulkSMS,
  sendOTPSMS,
  sendFeeReminderSMS,
  sendAttendanceAlertSMS,
  sendWelcomeSMS,
  sendReportReadySMS,
  isPakistaniNumber,
  normalizePhone,
} from "../services/sms.service";
