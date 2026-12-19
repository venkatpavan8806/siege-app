// app/api/cron/scan-assets/route.ts
//
// Scans every asset with scanEnabled: true. Called on a schedule by
// local/start.mjs (local runs) or .github/workflows/scan-cron.yml
// (deployed site). Requires CRON_SECRET; if it isn't configured, every
// call is rejected rather than falling back to a guessable value.

import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { scanAsset } from "@/lib/scan-asset";

export const dynamic = "force-dynamic";

function isAuthorized(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const hash = (s: string) => crypto.createHash("sha256").update(s).digest();
  return crypto.timingSafeEqual(
    hash(req.headers.get("authorization") ?? ""),
    hash(`Bearer ${secret}`)
  );
}

// Scans can outlast the schedule interval; don't let runs pile up.
let running = false;

export async function GET(req: Request) {
  if (!isAuthorized(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (running) {
    return NextResponse.json({ error: "Scan already running" }, { status: 409 });
  }

  running = true;
  try {
    const assets = await prisma.asset.findMany({ where: { scanEnabled: true } });
    let failed = 0;
    for (const asset of assets) {
      try {
        const result = await scanAsset(asset);
        if ("error" in result) failed += 1;
      } catch (err) {
        console.error(`Scheduled scan failed for asset ${asset.id}:`, err);
        failed += 1;
      }
    }
    return NextResponse.json({ scanned: assets.length, failed });
  } finally {
    running = false;
  }
}
