/**
 * Jest configuration for @acadivo/api.
 *
 *   npm test                      full suite, in band, against the acadivo_test database
 *   npx jest -c tests/jest.config.js tests/core/health.test.ts     one file
 *
 * Database handling (tests/setup):
 *   - globalSetup syncs the schema into the test database (`prisma db push`).
 *   - On a FULL run the database is emptied once at the start and again before every suite, so
 *     suites are isolated. When you run selected files (a path is given on the command line) the
 *     reset is skipped so parallel developers/agents sharing one test database do not wipe each
 *     other's data. Force either way with TEST_DB_RESET=on|off.
 */
const path = require('path');

module.exports = {
  testEnvironment: 'node',
  rootDir: path.resolve(__dirname, '..'),
  testMatch: ['<rootDir>/tests/**/*.test.ts'],
  moduleFileExtensions: ['ts', 'tsx', 'js', 'jsx', 'json'],
  transform: {
    // Type checking is `npm run typecheck`; tests transpile only (fast, and unrelated type
    // errors elsewhere never block a test run).
    '^.+\\.tsx?$': ['ts-jest', { diagnostics: false, tsconfig: '<rootDir>/tests/tsconfig.json' }],
  },
  globalSetup: '<rootDir>/tests/setup/globalSetup.ts',
  setupFiles: ['<rootDir>/tests/setup/env.ts'],
  setupFilesAfterEnv: ['<rootDir>/tests/setup/afterEnv.ts'],
  moduleNameMapper: {
    '^@/(.*)$': '<rootDir>/src/$1',
    '^@tests/(.*)$': '<rootDir>/tests/$1',
    '^@acadivo/shared$': '<rootDir>/../shared/src',
  },
  collectCoverageFrom: ['src/**/*.ts', '!src/**/*.d.ts', '!src/types/**/*.ts', '!src/index.ts'],
  coverageDirectory: '<rootDir>/coverage',
  coverageReporters: ['text-summary', 'lcov'],
  testTimeout: 30000,
  clearMocks: true,
  // Shared resources (one Postgres database) → suites run one at a time.
  maxWorkers: 1,
};
