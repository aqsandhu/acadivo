/** Env defaults for realtime tests; must be imported before anything from src/. */
process.env.NODE_ENV = "test";
process.env.DATABASE_URL ||= "postgresql://postgres@localhost:5432/acadivo_test";
process.env.JWT_ACCESS_SECRET ||= "realtime-test-access-secret";
process.env.JWT_REFRESH_SECRET ||= "realtime-test-refresh-secret";
process.env.JWT_RESET_SECRET ||= "realtime-test-reset-secret";

export {};
