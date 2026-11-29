module.exports = {
  projects: [
    {
      displayName: 'web',
      testEnvironment: 'jsdom',
      roots: ['<rootDir>/apps/web/src'],
      testMatch: ['**/*.test.ts', '**/*.test.tsx'],
      transform: { '^.+\\.[tj]sx?$': 'babel-jest' },
      setupFilesAfterEnv: ['<rootDir>/tests/setup.ts'],
      clearMocks: true,
    },
    {
      displayName: 'server',
      testEnvironment: 'node',
      roots: ['<rootDir>/apps/server/tests'],
      testMatch: ['**/*.test.ts'],
      transform: { '^.+\\.[tj]s$': 'babel-jest' },
      clearMocks: true,
    },
  ],
};
