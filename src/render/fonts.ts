import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { GlobalFonts } from "@napi-rs/canvas";

let initialized = false;
const warnedAliases = new Set<string>();
/** Initial backoff before retrying a failed registration attempt (doubles per failure, capped). */
const RETRY_BASE_DELAY_MS = 30_000;
const RETRY_MAX_DELAY_MS = 5 * 60_000;
let nextRetryAtMs = 0;
let retryDelayMs = RETRY_BASE_DELAY_MS;

interface FontFamilySpec {
  alias: string;
  candidates: readonly string[];
}

function findFontPath(patterns: readonly string[]): string | null {
  for (const pattern of patterns) {
    if (pattern.startsWith("/") && existsSync(pattern)) {
      return pattern;
    }
    try {
      const out = execFileSync("fc-match", ["-f", "%{file}", pattern], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim();
      if (out && existsSync(out)) {
        return out;
      }
    } catch {
      // fc-match unavailable or font missing; try next candidate
    }
  }
  return null;
}

/**
 * Candidate order intentionally matches the original registration so rendered output
 * (and the host font selected for each alias) stays stable.
 */
const FAMILIES: readonly FontFamilySpec[] = [
  {
    alias: "MonopolymonSans",
    candidates: [
      "DejaVu Sans:style=Book",
      "Liberation Sans:style=Regular",
      "FreeSans:style=Regular",
      "Arial:style=Regular",
    ],
  },
  {
    alias: "MonopolymonSansBold",
    candidates: [
      "DejaVu Sans:style=Bold",
      "Liberation Sans:style=Bold",
      "FreeSans:style=Bold",
      "Arial:style=Bold",
    ],
  },
  {
    alias: "MonopolymonSerif",
    candidates: [
      "Georgia:style=Regular",
      "Liberation Serif:style=Regular",
      "DejaVu Serif:style=Book",
      "FreeSerif:style=Regular",
    ],
  },
  {
    alias: "MonopolymonSerifBold",
    candidates: [
      "Georgia:style=Bold",
      "Liberation Serif:style=Bold",
      "DejaVu Serif:style=Bold",
      "FreeSerif:style=Bold",
    ],
  },
  {
    alias: "MonopolymonMono",
    candidates: [
      "DejaVu Sans Mono:style=Bold",
      "Liberation Mono:style=Bold",
      "FreeMono:style=Bold",
      "JetBrainsMono Nerd Font:style=Bold",
    ],
  },
];

function warnFontFailure(alias: string, reason: string): void {
  // Warn once per alias so repeated render retries cannot spam the logs.
  if (warnedAliases.has(alias)) return;
  warnedAliases.add(alias);
  console.warn(`[render] Font alias "${alias}" was not registered: ${reason}`);
}

function registerFamily(family: FontFamilySpec): boolean {
  // Already registered (for example on an earlier partially successful attempt).
  if (GlobalFonts.has(family.alias)) return true;

  const file = findFontPath(family.candidates);
  if (!file) {
    warnFontFailure(family.alias, "no matching font file found (fc-match may be unavailable)");
    return false;
  }

  try {
    const registered = GlobalFonts.registerFromPath(file, family.alias);
    if (!registered || !GlobalFonts.has(family.alias)) {
      warnFontFailure(family.alias, `registerFromPath failed for ${file}`);
      return false;
    }
    return true;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    warnFontFailure(family.alias, `registerFromPath threw for ${file}: ${message}`);
    return false;
  }
}

/**
 * Registers system sans, serif, and monospace fonts with @napi-rs/canvas once per process.
 * Works cleanly on Linux/NixOS, macOS, and CI without bundling proprietary font binaries.
 *
 * Idempotent and retry-safe: `initialized` is only set after every alias registers. Failed
 * attempts back off exponentially (30s, 60s, ... capped at 5 min) so a permanently missing
 * `fc-match` costs one probe burst per window instead of spawns on every render, while a
 * later render can still recover if fonts become available.
 */
export function ensureFontsRegistered(): void {
  if (initialized) return;

  const now = Date.now();
  if (now < nextRetryAtMs) return;

  let allRegistered = true;
  for (const family of FAMILIES) {
    if (!registerFamily(family)) {
      allRegistered = false;
    }
  }

  if (allRegistered) {
    initialized = true;
    nextRetryAtMs = 0;
    return;
  }

  nextRetryAtMs = now + retryDelayMs;
  retryDelayMs = Math.min(retryDelayMs * 2, RETRY_MAX_DELAY_MS);
}
