import { expect, it } from "vitest";
import { categorizeFile } from "./categorizeFile.ts";

it.each([
  ["src/feature.ts", "production"],
  ["src/main/kotlin/Writer.kt", "production"],
  ["src/integrationTest/kotlin/Writer.kt", "test"],
  ["src/__tests__/queue.ts", "test"],
  ["pkg/queue_test.go", "test"],
  ["crates/queue/src/lib.rs", "production"],
  ["src/contests.rs", "production"],
  ["crates/queue/tests/retry.rs", "test"],
  ["src/tests.rs", "test"],
  ["src/queue_test.rs", "test"],
  ["src/queue_tests.rs", "test"],
  ["src/test_queue.rs", "test"],
  ["crates/queue/benches/throughput.rs", "test"],
  ["crates/queue/build.rs", "build"],
  ["crates/queue/Cargo.toml", "build"],
  [".cargo/config.toml", "build"],
  ["rust-toolchain.toml", "build"],
  ["Cargo.lock", "generated"],
  ["frontend/page.spec.tsx", "test"],
  ["services/build.gradle.kts", "build"],
  [".github/workflows/build.yml", "build"],
  ["docs/config.txt", "docs"],
  ["test/generated/client.ts", "generated"],
  ["pnpm-lock.yaml", "generated"],
])("categorizes %s as %s", (path, expected) => expect(categorizeFile(path)).toBe(expected));
