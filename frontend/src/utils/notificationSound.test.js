import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";

describe("playNotificationTone", () => {
  let instances;
  let originalAudioContext;

  beforeEach(() => {
    vi.resetModules();
    instances = [];
    originalAudioContext = window.AudioContext;
    window.AudioContext = vi.fn(function MockAudioContext() {
      const ctx = {
        state: "running",
        currentTime: 0,
        destination: {},
        resume: vi.fn().mockResolvedValue(undefined),
        createOscillator: vi.fn(() => ({
          frequency: { value: 0 },
          type: "",
          connect: vi.fn(),
          disconnect: vi.fn(),
          start: vi.fn(),
          stop: vi.fn(),
          onended: null,
        })),
        createGain: vi.fn(() => ({
          gain: { value: 0, exponentialRampToValueAtTime: vi.fn() },
          connect: vi.fn(),
          disconnect: vi.fn(),
        })),
      };
      instances.push(ctx);
      return ctx;
    });
  });

  afterEach(() => {
    window.AudioContext = originalAudioContext;
  });

  it("reuses a single AudioContext across multiple notification sounds", async () => {
    const { playNotificationTone } = await import("./notificationSound.js");

    playNotificationTone({ frequency: 660, duration: 0.25 });
    playNotificationTone({ frequency: 880, duration: 0.3 });
    playNotificationTone();

    expect(window.AudioContext).toHaveBeenCalledTimes(1);
    expect(instances).toHaveLength(1);
    expect(instances[0].createOscillator).toHaveBeenCalledTimes(3);
  });

  it("resumes a suspended AudioContext and recreates it if closed", async () => {
    const { playNotificationTone } = await import("./notificationSound.js");

    playNotificationTone();
    instances[0].state = "suspended";
    playNotificationTone();
    expect(instances[0].resume).toHaveBeenCalledTimes(1);

    instances[0].state = "closed";
    playNotificationTone();
    expect(window.AudioContext).toHaveBeenCalledTimes(2);
  });
});
