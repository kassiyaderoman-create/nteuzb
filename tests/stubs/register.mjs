// Test-only: maps third-party packages that the unit under test does not exercise
// to inert stubs, so the sync lock/status logic can run without network installs.
import { register } from "node:module";
register(new URL("./hooks.mjs", import.meta.url));
