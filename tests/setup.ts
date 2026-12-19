import { afterEach } from 'vitest';

// Scoring tests run long stretches of simulation without pausing. A short pause
// after each test lets the test runner's own messages through; without it, a file
// of several long tests can make the runner report a timeout although all pass.
afterEach(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
