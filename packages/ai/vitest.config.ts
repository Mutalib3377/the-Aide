import { defineConfig } from "vitest/config";

// Database test files share one throwaway database and reset it, so they run one at a time.
export default defineConfig({ test: { fileParallelism: false } });
