import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { GlobalFonts } from "@napi-rs/canvas";

let initialized = false;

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
 * Registers system sans, serif, and monospace fonts with @napi-rs/canvas once per process.
 * Works cleanly on Linux/NixOS, macOS, and CI without bundling proprietary font binaries.
 */
export function ensureFontsRegistered(): void {
  if (initialized) return;
  initialized = true;

  const families: ReadonlyArray<{ alias: string; candidates: readonly string[] }> = [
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

  for (const fam of families) {
    const file = findFontPath(fam.candidates);
    if (file) {
      GlobalFonts.registerFromPath(file, fam.alias);
    }
  }
}
