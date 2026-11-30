import { NextResponse } from "next/server";

const MAX_AUDIO_BYTES = 5 * 1024 * 1024;

function getAsrEndpoint(): string | null {
  const raw = process.env.VERBL_ASR_ENDPOINT?.trim();
  if (!raw) return null;
  return raw.replace(/\/+$/, "");
}

export async function GET() {
  const endpoint = getAsrEndpoint();
  if (!endpoint) {
    return NextResponse.json(
      { configured: false, available: false, provider: "faster-whisper" },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  try {
    const res = await fetch(`${endpoint}/health`, {
      signal: AbortSignal.timeout(2000),
      cache: "no-store",
    });
    if (!res.ok) {
      return NextResponse.json(
        { configured: true, available: false, provider: "faster-whisper" },
        { headers: { "Cache-Control": "no-store" } },
      );
    }
    const info = (await res.json()) as {
      model?: string;
      device?: string;
      computeType?: string;
      modelLoaded?: boolean;
      contextualPrompting?: boolean;
      promptMode?: string;
      secondaryDecoding?: boolean;
    };
    return NextResponse.json(
      {
        configured: true,
        available: true,
        provider: "faster-whisper",
        model: info.model,
        device: info.device,
        computeType: info.computeType,
        modelLoaded: info.modelLoaded,
        contextualPrompting: info.contextualPrompting,
        promptMode: info.promptMode,
        secondaryDecoding: info.secondaryDecoding,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return NextResponse.json(
      { configured: true, available: false, provider: "faster-whisper" },
      { headers: { "Cache-Control": "no-store" } },
    );
  }
}

export async function POST(request: Request) {
  const endpoint = getAsrEndpoint();
  if (!endpoint) {
    return NextResponse.json(
      { error: { code: "ASR_PROVIDER_NOT_CONFIGURED", message: "Local Whisper sidecar is not configured." } },
      { status: 503 },
    );
  }

  const contentLength = Number(request.headers.get("content-length") ?? "0");
  if (contentLength > MAX_AUDIO_BYTES) {
    return NextResponse.json(
      { error: { code: "PAYLOAD_TOO_LARGE", message: "Audio buffer exceeds 5 MB limit." } },
      { status: 413 },
    );
  }

  const audioBuffer = await request.arrayBuffer();
  if (audioBuffer.byteLength === 0 || audioBuffer.byteLength > MAX_AUDIO_BYTES) {
    return NextResponse.json(
      { error: { code: "INVALID_AUDIO", message: "Audio buffer must be between 1 byte and 5 MB." } },
      { status: 400 },
    );
  }

function decodeBoundedHeader(raw: string | null, fallbackQuery: string | null, maxLen: number): string {
  const src = raw ?? fallbackQuery ?? "";
  if (!src) return "";
  try {
    return decodeURIComponent(src).slice(0, maxLen);
  } catch {
    return src.slice(0, maxLen);
  }
}

  const url = new URL(request.url);
  const rawLang = url.searchParams.get("language");
  const language = rawLang === "en" ? "en" : rawLang === "auto" ? "auto" : "hi";
  const langMode =
    request.headers.get("x-verbl-lang-mode") ??
    url.searchParams.get("mode") ??
    (language === "en" ? "en" : "hinglish");
  const prompt = decodeBoundedHeader(request.headers.get("x-verbl-prompt"), url.searchParams.get("prompt"), 400);
  const hotwords = decodeBoundedHeader(request.headers.get("x-verbl-hotwords"), url.searchParams.get("hotwords"), 400);

  const forwardUrl = new URL(`${endpoint}/transcribe`);
  forwardUrl.searchParams.set("language", language);

  try {
    const forwardHeaders: Record<string, string> = {
      "Content-Type": "audio/wav",
      "X-Verbl-Locale": request.headers.get("x-verbl-locale") ?? "hi-IN",
      "X-Verbl-Lang-Mode": langMode,
    };
    const utteranceId = request.headers.get("x-verbl-utterance-id");
    if (utteranceId) forwardHeaders["X-Verbl-Utterance-Id"] = utteranceId.slice(0, 100);
    if (prompt) forwardHeaders["X-Verbl-Prompt"] = encodeURIComponent(prompt);
    if (hotwords) forwardHeaders["X-Verbl-Hotwords"] = encodeURIComponent(hotwords);

    const res = await fetch(forwardUrl, {
      method: "POST",
      headers: forwardHeaders,
      body: audioBuffer,
      signal: AbortSignal.timeout(25_000),
    });

    const data = (await res.json()) as Record<string, unknown>;
    return NextResponse.json(data, { status: res.status });
  } catch {
    return NextResponse.json(
      { error: { code: "ASR_UNAVAILABLE", message: "Local Whisper service did not respond in time." } },
      { status: 502 },
    );
  }
}
