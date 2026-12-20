import type { FileCategory } from "../../../shared/models/changes.ts";

// Path-based composition is a hint about what was edited, not runtime impact.
// Prefer generated files over the surrounding source set, e.g. a test lockfile.
const generated =
  /(^|\/)(__generated__|generated)\/|(^|\/)(package-lock\.json|pnpm-lock\.yaml|[^/]+\.lock(file)?|go\.sum)$|\.(pb\.go|generated\.\w+)$|_pb2\.py$/i;
const testDirectory =
  /(^|\/)(__tests__|__snapshots__|tests?|specs?|testFixtures|[\w-]*test-(support|utils)|integration-test)\/|(^|\/)src\/\w+Test\//i;
const testFile =
  /\.(test|spec)\.[cm]?[jt]sx?$|(^|\/)test_[^/]*\.py$|_test\.(go|py)$|(Test|Tests|IT|ITCase|TestCase)\.(java|kt|groovy)$/;
// Rust unit tests inside an ordinary source file can't be separated by path.
const rustTest = /(^|\/)(([^/]+_)?tests?|test_[^/]+)\.rs$|(^|\/)benches\/.*\.rs$/;
const rustBuild =
  /(^|\/)(build\.rs|Cargo\.toml|\.cargo\/config(\.toml)?|rust-toolchain(\.toml)?|\.?rustfmt\.toml|\.?clippy\.toml)$/;
const docs = /(^|\/)docs?\/|\.(mdx?|rst|adoc)$/i;
const buildDirectory =
  /(^|\/)(\.github|\.circleci|\.buildkite|ci|k8s|kubernetes|helm|charts|terraform|deploy|gradle|buildSrc|build-logic)\//;
const buildFile =
  /(^|\/)(Dockerfile[^/]*|Makefile|Jenkinsfile|CODEOWNERS|pom\.xml|package\.json|tsconfig[^/]*\.json|gradle\.properties|libs\.versions\.toml|go\.mod|pyproject\.toml|requirements[^/]*\.txt)$|\.(tf|tfvars|gradle(\.kts)?|config\.[cm]?[jt]s)$/;

export function categorizeFile(path: string): FileCategory {
  if (generated.test(path)) return "generated";
  if (testDirectory.test(path) || testFile.test(path) || rustTest.test(path)) return "test";
  if (docs.test(path)) return "docs";
  if (/(^|\/)performance-tests\//i.test(path)) return "test";
  if (buildDirectory.test(path) || buildFile.test(path) || rustBuild.test(path)) return "build";
  return "production";
}
