/**
 * Integration suite config (testplan §3): real Postgres required — locally
 * the docker-compose db (localhost:5432), in CI a service container.
 * Run with: npm run test:integration
 */
/** @type {import('jest').Config} */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  rootDir: '../..',
  testMatch: ['<rootDir>/test/integration/**/*.integration.ts'],
  globalSetup: '<rootDir>/test/integration/global-setup.js',
  testTimeout: 30000,
};
