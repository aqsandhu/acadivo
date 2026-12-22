// Env needed by the API realtime module (src/config/env validates it on import).
process.env.NODE_ENV = "test";
process.env.DATABASE_URL ||= "postgresql://postgres@localhost:5432/acadivo_test";
process.env.JWT_ACCESS_SECRET ||= "socket-test-access-secret";
process.env.JWT_REFRESH_SECRET ||= "socket-test-refresh-secret";
process.env.JWT_RESET_SECRET ||= "socket-test-reset-secret";
process.env.LOG_LEVEL ||= "error";
