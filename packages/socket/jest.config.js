/**
 * Tests run the launcher against the API's real realtime implementation
 * (TypeScript source, so the API does not need to be built first).
 */
module.exports = {
  preset: "ts-jest",
  testEnvironment: "node",
  roots: ["<rootDir>/tests"],
  testMatch: ["**/*.test.ts"],
  moduleFileExtensions: ["ts", "js", "json", "node"],
  moduleNameMapper: {
    "^@acadivo/api/dist/realtime$": "<rootDir>/../api/src/realtime/index.ts",
  },
  transform: {
    "^.+\\.ts$": ["ts-jest", { tsconfig: { isolatedModules: true, module: "commonjs", esModuleInterop: true, strict: true, skipLibCheck: true, types: ["node", "jest"] } }],
  },
  setupFiles: ["<rootDir>/tests/setup.ts"],
  testTimeout: 30000,
};
