import { NextRequest } from "next/server";
import { assertLocalRequest, loadFarmEngine } from "@/lib/farm-local";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 3600;

let activeRun = false;

/**
 * Streams a full local Farm cycle (scan -> unlock -> convert -> consolidate -> report) as SSE.
 * Keys live only in this local Node process memory for the duration of the run.
 */
export async function POST(req: NextRequest) {
  const denied = assertLocalRequest(req);
  if (denied) return Response.json({ error: denied }, { status: 403 });

  let body: {
    keysText?: string;
    config?: Record<string, unknown>;
    mode?: string;
    confirm?: string;
  };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const mode = body.mode === "execute" ? "execute" : body.mode === "dry-run" ? "dry-run" : "scan";
  const keysText = typeof body.keysText === "string" ? body.keysText : "";
  if (!keysText.trim()) {
    return Response.json({ error: "Vault is empty" }, { status: 400 });
  }
  if (mode === "execute" && body.confirm !== "SWEEP") {
    return Response.json({ error: "Type SWEEP to confirm real transactions." }, { status: 400 });
  }
  if (activeRun) {
    return Response.json({ error: "Another Farm run is already in progress." }, { status: 409 });
  }

  let engine;
  try {
    engine = await loadFarmEngine();
  } catch (e) {
    return Response.json(
      { error: `Farm engine failed to load: ${e instanceof Error ? e.message : String(e)}` },
      { status: 500 }
    );
  }

  const encoder = new TextEncoder();
  const abort = new AbortController();
  req.signal.addEventListener("abort", () => abort.abort());

  const stream = new ReadableStream({
    async start(controller) {
      activeRun = true;
      const send = (payload: unknown) => {
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`));
        } catch {
          // client disconnected
        }
      };
      const heartbeat = setInterval(() => send({ type: "ping", t: Date.now() }), 15_000);

      try {
        send({ type: "start", mode });
        const report = await engine.runFarm({
          keysText,
          config: body.config || {},
          mode,
          signal: abort.signal,
          onEvent: (evt) => send(evt),
        });
        send({ type: "complete", report });
      } catch (e) {
        send({ type: "error", error: e instanceof Error ? e.message : "Farm run failed" });
      } finally {
        clearInterval(heartbeat);
        activeRun = false;
        try {
          controller.close();
        } catch {
          // already closed
        }
      }
    },
    cancel() {
      abort.abort();
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
    },
  });
}
