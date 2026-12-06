module.exports = {
  testEnvironment: 'node',
  roots: ['<rootDir>/apps/server/integration'],
  testMatch: ['**/*.test.ts'],
  transform: { '^.+\\.[tj]s$': 'babel-jest' },
  testTimeout: 30000,
};
