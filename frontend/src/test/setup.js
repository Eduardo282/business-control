import "@testing-library/jest-dom/vitest";
import { beforeEach } from "vitest";
import { installWebLocksMock } from "./webLocksMock";

beforeEach(() => { installWebLocksMock(); });
