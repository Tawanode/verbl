export interface AudioDeviceInfo {
  deviceId: string;
  label: string;
  isDefault: boolean;
}

export interface AudioSignalSnapshot {
  active: boolean;
  permission: "unknown" | "granted" | "denied" | "prompt" | "unsupported";
  audioCaptureSupported: boolean;
  devices: AudioDeviceInfo[];
  selectedDeviceId: string;
  rms: number;
  peak: number;
  dbFs: number;
  lowSignal: boolean;
  clipping: boolean;
  supportedConstraints: Record<string, boolean>;
  appliedConstraints: {
    echoCancellation?: boolean;
    noiseSuppression?: boolean;
    autoGainControl?: boolean;
    sampleRate?: number;
  };
  error: string | null;
}

export class MicrophoneDiagnosticsMonitor {
  private generation = 0;
  private stream: MediaStream | null = null;
  private audioCtx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private rafId: number | null = null;
  private smoothedRms = 0;
  private peakHold = 0;
  private activeSince = 0;
  private maxObservedRms = 0;

  private snapshot: AudioSignalSnapshot = {
    active: false,
    permission: "unknown",
    audioCaptureSupported:
      typeof navigator !== "undefined" && Boolean(navigator.mediaDevices?.getUserMedia),
    devices: [],
    selectedDeviceId: "",
    rms: 0,
    peak: 0,
    dbFs: -96,
    lowSignal: false,
    clipping: false,
    supportedConstraints: {},
    appliedConstraints: {},
    error: null,
  };

  private readonly onChange: (snapshot: AudioSignalSnapshot) => void;
  private deviceChangeListener: (() => void) | null = null;

  constructor(onChange: (snapshot: AudioSignalSnapshot) => void) {
    this.onChange = onChange;
    if (typeof navigator !== "undefined" && navigator.mediaDevices?.addEventListener) {
      this.deviceChangeListener = () => {
        void this.refreshCapabilities();
      };
      navigator.mediaDevices.addEventListener("devicechange", this.deviceChangeListener);
    }
  }

  getSnapshot(): AudioSignalSnapshot {
    return this.snapshot;
  }

  private emit(patch: Partial<AudioSignalSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    this.onChange(this.snapshot);
  }

  async refreshCapabilities(): Promise<void> {
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      this.emit({
        audioCaptureSupported: false,
        permission: "unsupported",
      });
      return;
    }

    const rawConstraints = navigator.mediaDevices.getSupportedConstraints?.() ?? {};
    const supportedConstraints: Record<string, boolean> = {
      echoCancellation: Boolean(rawConstraints.echoCancellation),
      noiseSuppression: Boolean(rawConstraints.noiseSuppression),
      autoGainControl: Boolean(rawConstraints.autoGainControl),
      deviceId: Boolean(rawConstraints.deviceId),
    };

    let permission: AudioSignalSnapshot["permission"] = this.snapshot.permission;
    if (navigator.permissions?.query) {
      try {
        const res = await navigator.permissions.query({
          name: "microphone" as PermissionName,
        });
        if (res.state === "granted" || res.state === "denied" || res.state === "prompt") {
          permission = res.state;
        }
      } catch {
        // Firefox / Safari may throw on microphone permission query.
      }
    }

    const devices = await this.readDevices();
    this.emit({
      audioCaptureSupported: true,
      supportedConstraints,
      permission,
      devices,
    });
  }

  private async readDevices(): Promise<AudioDeviceInfo[]> {
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.enumerateDevices) {
      return [];
    }
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      const inputs = list.filter((d) => d.kind === "audioinput");
      return inputs.map((d, idx) => ({
        deviceId: d.deviceId,
        label: d.label || `Microphone ${idx + 1}`,
        isDefault: d.deviceId === "default" || idx === 0,
      }));
    } catch {
      return [];
    }
  }

  setSelectedDeviceId(deviceId: string): void {
    const wasActive = this.snapshot.active;
    this.emit({ selectedDeviceId: deviceId });
    if (wasActive) {
      void this.startTest(deviceId);
    }
  }

  async startTest(deviceIdOverride?: string): Promise<void> {
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      this.emit({
        active: false,
        audioCaptureSupported: false,
        permission: "unsupported",
        error: "Audio capture diagnostics are unavailable in this browser.",
      });
      return;
    }

    this.stopTest();
    const generation = this.generation;
    const targetDevice = deviceIdOverride ?? this.snapshot.selectedDeviceId;
    const supported = navigator.mediaDevices.getSupportedConstraints?.() ?? {};

    const audioConstraints: MediaTrackConstraints = {};
    if (supported.echoCancellation) audioConstraints.echoCancellation = true;
    if (supported.noiseSuppression) audioConstraints.noiseSuppression = true;
    if (supported.autoGainControl) audioConstraints.autoGainControl = true;
    if (targetDevice && supported.deviceId) {
      audioConstraints.deviceId = { exact: targetDevice };
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: Object.keys(audioConstraints).length > 0 ? audioConstraints : true,
      });
      if (generation !== this.generation) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      this.stream = stream;

      const track = stream.getAudioTracks()[0];
      const settings = track?.getSettings?.() ?? {};
      const devices = await this.readDevices();
      if (generation !== this.generation) return;

      const Ctx =
        typeof window !== "undefined"
          ? window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
          : undefined;

      if (Ctx) {
        const ctx = new Ctx();
        this.audioCtx = ctx;
        if (ctx.state === "suspended") {
          await ctx.resume();
        }
        if (generation !== this.generation) return;
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 1024;
        analyser.smoothingTimeConstant = 0.7;
        source.connect(analyser);
        this.analyser = analyser;
      }

      this.smoothedRms = 0;
      this.peakHold = 0;
      this.maxObservedRms = 0;
      this.activeSince = performance.now();

      this.emit({
        active: true,
        permission: "granted",
        devices,
        selectedDeviceId: targetDevice,
        appliedConstraints: {
          echoCancellation:
            typeof settings.echoCancellation === "boolean" ? settings.echoCancellation : undefined,
          noiseSuppression:
            typeof settings.noiseSuppression === "boolean" ? settings.noiseSuppression : undefined,
          autoGainControl:
            typeof settings.autoGainControl === "boolean" ? settings.autoGainControl : undefined,
          sampleRate: typeof settings.sampleRate === "number" ? settings.sampleRate : undefined,
        },
        lowSignal: false,
        clipping: false,
        error: null,
      });

      this.scheduleMeterLoop();
    } catch (err) {
      if (generation !== this.generation) return;
      const name = err instanceof Error ? err.name : "";
      const denied = name === "NotAllowedError" || name === "PermissionDeniedError";
      const missingDevice = name === "NotFoundError" || name === "OverconstrainedError";
      this.stopTest();
      this.emit({
        active: false,
        permission: denied ? "denied" : this.snapshot.permission,
        error: denied
          ? "Microphone permission was denied. Allow microphone access in browser site settings."
          : missingDevice
            ? "Selected microphone is unavailable or disconnected (e.g. Bluetooth headset offline). Choose System default or reconnect."
            : "Unable to open microphone audio stream for diagnostics.",
      });
    }
  }

  private scheduleMeterLoop(): void {
    if (!this.analyser || !this.snapshot.active) return;
    const buffer = new Float32Array(this.analyser.fftSize);

    const tick = () => {
      if (!this.analyser || !this.snapshot.active) return;
      this.analyser.getFloatTimeDomainData(buffer);

      let sumSq = 0;
      let peak = 0;
      for (let i = 0; i < buffer.length; i += 1) {
        const sample = buffer[i];
        sumSq += sample * sample;
        const abs = Math.abs(sample);
        if (abs > peak) peak = abs;
      }
      const rms = Math.sqrt(sumSq / buffer.length);
      this.smoothedRms = this.smoothedRms * 0.65 + rms * 0.35;
      this.peakHold = Math.max(peak, this.peakHold * 0.92);
      if (this.smoothedRms > this.maxObservedRms) {
        this.maxObservedRms = this.smoothedRms;
      }

      const dbFs =
        this.smoothedRms > 0.000015
          ? Math.max(-96, Math.round(20 * Math.log10(this.smoothedRms)))
          : -96;
      const elapsed = performance.now() - this.activeSince;
      const lowSignal = elapsed > 1800 && this.maxObservedRms < 0.008;
      const clipping = this.peakHold >= 0.98;

      this.emit({
        rms: Number(this.smoothedRms.toFixed(4)),
        peak: Number(this.peakHold.toFixed(4)),
        dbFs,
        lowSignal,
        clipping,
      });

      this.rafId = requestAnimationFrame(tick);
    };

    this.rafId = requestAnimationFrame(tick);
  }

  stopTest(): void {
    this.generation++;
    if (this.rafId !== null && typeof cancelAnimationFrame !== "undefined") {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.analyser?.disconnect();
    this.analyser = null;
    if (this.audioCtx) {
      void this.audioCtx.close().catch(() => undefined);
      this.audioCtx = null;
    }
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        track.stop();
      }
      this.stream = null;
    }
    if (this.snapshot.active) {
      this.emit({
        active: false,
        rms: 0,
        peak: 0,
        dbFs: -96,
        lowSignal: false,
        clipping: false,
      });
    }
  }

  dispose(): void {
    this.stopTest();
    if (
      this.deviceChangeListener &&
      typeof navigator !== "undefined" &&
      navigator.mediaDevices?.removeEventListener
    ) {
      navigator.mediaDevices.removeEventListener("devicechange", this.deviceChangeListener);
      this.deviceChangeListener = null;
    }
  }
}
