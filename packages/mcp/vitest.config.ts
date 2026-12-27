import '../core/test/absolute-tmpdir';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { setupFiles: ['./test/setup.ts'] },
});
