/**
 * @file src/services/email.service.ts
 * @description Email entry point for services. Templates + sendEmail live in utils/email.ts;
 * delivery goes through the EmailProvider selected by EMAIL_PROVIDER (mock | smtp | sendgrid).
 */
export * from "../utils/email";
export { getEmailProvider, setEmailProvider, MockEmailProvider } from "./providers/email.provider";
export type { EmailProvider, EmailMessage, EmailResult } from "./providers/email.provider";
