import fs from "node:fs";
import path from "node:path";
import { NextRequest, NextResponse } from "next/server";
import { VAULT_FILE, assertLocalRequest, loadFarmEngine } from "@/lib/farm-local";
import { checkRateLimit, extractClientIp } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET: does an encrypted vault exist on this computer? */
export async function GET(req: NextRequest) {
  const denied = assertLocalRequest(req);
  if (denied) return NextResponse.json({ error: denied }, { status: 403 });
  return NextResponse.json({ exists: fs.existsSync(VAULT_FILE) });
}

/**
 * POST { action: 'save', keysText, password } -> encrypts with AES-256-GCM + scrypt into ./vault/farm-vault.enc
 * POST { action: 'unlock', password }        -> returns decrypted keysText to the local UI only
 * POST { action: 'delete' }                   -> removes the encrypted vault file
 */
export async function POST(req: NextRequest) {
  const denied = assertLocalRequest(req);
  if (denied) return NextResponse.json({ error: denied }, { status: 403 });

  let body: { action?: string; keysText?: string; password?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  try {
    const engine = await loadFarmEngine();

    if (body.action === "save") {
      const keysText = String(body.keysText || "");
      const password = String(body.password || "");
      if (!keysText.trim()) return NextResponse.json({ error: "Vault is empty" }, { status: 400 });
      if (password.length < 8) {
        return NextResponse.json({ error: "Use a password with at least 8 characters" }, { status: 400 });
      }
      fs.mkdirSync(path.dirname(VAULT_FILE), { recursive: true });
      const encrypted = engine.encryptVault(keysText, password);
      if (typeof engine.writeVaultFileAtomic === "function") {
        engine.writeVaultFileAtomic(VAULT_FILE, encrypted);
      } else {
        fs.writeFileSync(VAULT_FILE, encrypted, { mode: 0o600 });
      }
      return NextResponse.json({ ok: true });
    }

    if (body.action === "unlock") {
      const ip = extractClientIp(req.headers);
      const rl = await checkRateLimit(`farm-vault-unlock:${ip}`, 5);
      if (!rl.allowed) {
        return NextResponse.json(
          { error: `Too many unlock attempts. Please wait ${rl.retryAfterSec}s before retrying.` },
          { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } }
        );
      }
      if (!fs.existsSync(VAULT_FILE)) {
        return NextResponse.json({ error: "No saved vault on this computer" }, { status: 404 });
      }
      try {
        const keysText = engine.decryptVault(fs.readFileSync(VAULT_FILE, "utf8"), String(body.password || ""));
        return NextResponse.json({ keysText });
      } catch {
        return NextResponse.json({ error: "Wrong password" }, { status: 401 });
      }
    }

    if (body.action === "delete") {
      if (fs.existsSync(VAULT_FILE)) fs.unlinkSync(VAULT_FILE);
      return NextResponse.json({ ok: true });
    }

    return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Vault operation failed" },
      { status: 500 }
    );
  }
}
