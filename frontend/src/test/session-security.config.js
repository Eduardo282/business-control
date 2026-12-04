import { mergeConfig } from "vitest/config";
import config from "../../../vitest.config.js";

// Focused auth runs must not load application .env files.
export default mergeConfig(config, { envDir: false });
