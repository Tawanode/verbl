import { afterEach, expect, it, vi } from "vitest";
import { FasterWhisperSpeechProvider } from "@/voice/faster-whisper-provider";

function microphone() {
  const processor = { onaudioprocess: null as null | ((value: { inputBuffer: { getChannelData: () => Float32Array } }) => void), connect: vi.fn(), disconnect: vi.fn() };
  const track = { stop: vi.fn(), label: "Diagnostic input", getSettings: () => ({ sampleRate: 48000, deviceId: "diagnostic" }) };
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
  const getUserMedia = vi.fn(async () => stream);
  class MockContext {
    state = "running";
    sampleRate = 48000;
    destination = {};
    createMediaStreamSource() { return { connect: vi.fn(), disconnect: vi.fn() }; }
    createScriptProcessor() { return processor; }
    createGain() { return { gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() }; }
    close = vi.fn(async () => undefined);
  }
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia } });
  vi.stubGlobal("window", { AudioContext: MockContext, location: { origin: "http://localhost" } });
  let elapsed = 0;
  vi.spyOn(performance, "now").mockImplementation(() => elapsed);
  function frames(amplitude: number, count: number) {
    const frame = new Float32Array(2048);
    for (let i = 0; i < frame.length; i++) frame[i] = amplitude * Math.sin(i * Math.PI / 32);
    for (let i = 0; i < count; i++) {
      elapsed += frame.length / 48;
      processor.onaudioprocess?.({ inputBuffer: { getChannelData: () => frame } });
    }
  }
  const options = {
    sessionId: "simulated", locale: "hi-IN" as const, onStart: vi.fn(), onEnd: vi.fn(),
    onSpeechStart: vi.fn(), onEvent: vi.fn(), onError: vi.fn(), onUtteranceError: vi.fn(),
  };
  return { frames, getUserMedia, options, track, provider: new FasterWhisperSpeechProvider() };
}

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers(); });

it("finalizes a quiet synthetic signal after background noise and preserves unboosted mono PCM and pre-roll", async () => {
  const { frames, provider, options, getUserMedia } = microphone();
  const upload = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(
    async () => Response.json({ text: "test", latencyMs: 12 }),
  );
  vi.stubGlobal("fetch", upload);
  provider.setDeviceId("diagnostic");
  await provider.start(options);
  frames(0.003, 30);
  frames(0.009, 5); // RMS 0.00636, below M4.4's minimum onset
  frames(0, 15);
  await vi.waitFor(() => expect(upload).toHaveBeenCalledTimes(1));
  const wav = upload.mock.calls[0][1].body as Blob;
  const view = new DataView(await wav.arrayBuffer());
  expect(view.getUint16(22, true)).toBe(1);
  expect(view.getUint32(24, true)).toBe(16000);
  expect(view.getUint16(34, true)).toBe(16);
  expect(view.getUint32(40, true)).toBe(wav.size - 44);
  expect(view.getInt16(44 + 2 * 4, true)).toBeGreaterThan(20); // preceding background frame
  expect(provider.getDiagnostics().pcmPeak).toBeCloseTo(0.009, 3);
  expect(options.onEvent).toHaveBeenCalledTimes(1);
  expect(options.onEvent).toHaveBeenCalledWith(expect.objectContaining({ final: true, text: "test" }));
  expect(getUserMedia.mock.calls[0]).toEqual([{ audio: expect.objectContaining({ deviceId: { exact: "diagnostic" } }) }]);
  provider.dispose();
});

it("reports an HTTP error and continues FIFO capture with the next utterance", async () => {
  const { frames, provider, options } = microphone();
  const upload = vi.fn()
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ text: "next" }));
  vi.stubGlobal("fetch", upload);
  await provider.start(options);
  for (let i = 0; i < 2; i++) { frames(0.06, 6); frames(0, 15); }
  await vi.waitFor(() => expect(upload).toHaveBeenCalledTimes(2));
  expect(options.onUtteranceError).toHaveBeenCalledWith(expect.stringContaining("503"));
  expect(options.onEvent).toHaveBeenCalledTimes(1);
  expect(provider.getDiagnostics()).toMatchObject({ queueLength: 0, finalEventCount: 1, outcome: "transcribed" });
  provider.dispose();
});
