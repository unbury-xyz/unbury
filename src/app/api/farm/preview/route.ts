import { NextRequest, NextResponse } from "next/server";
import { assertLocalRequest, loadFarmEngine } from "@/lib/farm-local";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Derives PUBLIC addresses from pasted seeds/keys (keys stay in this local process memory only). */
export async function POST(req: NextRequest) {
  const denied = assertLocalRequest(req);
  if (denied) return NextResponse.json({ error: denied }, { status: 403 });

  let body: { keysText?: string; derivation?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const keysText = typeof body.keysText === "string" ? body.keysText : "";
  if (!keysText.trim()) {
    return NextResponse.json({ error: "Paste at least one seed phrase or private key." }, { status: 400 });
  }

  try {
    const engine = await loadFarmEngine();
    const preview = engine.previewVault(keysText, body.derivation);
    return NextResponse.json(preview);
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Failed to parse vault" },
      { status: 500 }
    );
  }
}
