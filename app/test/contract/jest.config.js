/**
 * Contract suite (testplan §3): live API responses validated against the
 * generated OpenAPI document's source schemas. Needs the same Postgres as
 * the integration suite; runs in app-ci's integration job.
 */
/** @type {import('jest').Config} */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  rootDir: '../..',
  testMatch: ['<rootDir>/test/contract/**/*.contract.ts'],
  globalSetup: '<rootDir>/test/integration/global-setup.js',
  testTimeout: 30000,
};
