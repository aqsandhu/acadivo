/**
 * Runs in every test worker BEFORE any module is loaded: pins the environment to the test
 * database and fixed secrets, so importing src/ never touches the development database.
 */
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || "postgresql://postgres@localhost:5432/acadivo_test?schema=public";
process.env.JWT_ACCESS_SECRET = process.env.JWT_ACCESS_SECRET || "test_access_secret_acadivo_0123456789abcdef";
process.env.JWT_REFRESH_SECRET = process.env.JWT_REFRESH_SECRET || "test_refresh_secret_acadivo_0123456789abcdef";
process.env.JWT_RESET_SECRET = process.env.JWT_RESET_SECRET || "test_reset_secret_acadivo_0123456789abcdef";
process.env.ENCRYPTION_KEY = process.env.ENCRYPTION_KEY || "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
process.env.API_URL = process.env.API_URL || "http://localhost:5000";
process.env.UPLOAD_DIR = process.env.UPLOAD_DIR || require("path").join(require("os").tmpdir(), "acadivo-test-uploads");
process.env.SMS_PROVIDER = "mock";
process.env.EMAIL_PROVIDER = "mock";
process.env.PUSH_PROVIDER = "mock";
process.env.LOG_LEVEL = process.env.LOG_LEVEL || "error";
// Never let real provider credentials from a developer's shell leak into tests.
for (const k of ["CLOUDINARY_CLOUD_NAME", "CLOUDINARY_API_KEY", "CLOUDINARY_API_SECRET", "FIREBASE_PROJECT_ID", "FIREBASE_CLIENT_EMAIL", "FIREBASE_PRIVATE_KEY", "TWILIO_SID", "TWILIO_AUTH_TOKEN", "BACKUP_DIR"]) {
  delete process.env[k];
}
process.env.AI_PROVIDER_MODE = "mock"; // AI: deterministic mock only (never a real provider from a developer shell)
