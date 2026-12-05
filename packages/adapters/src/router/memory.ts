import { execFile } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { freemem, totalmem } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { z } from 'zod';
import { VeriWasteError } from '@veriwaste/contracts';

const execFileAsync = promisify(execFile);
const MODULE_DIR = dirname(fileURLToPath(import.meta.url));

export const LocalModelManifestSchema = z.object({
  manifest_version: z.string().min(1),
  hardware_target: z.object({
    architecture: z.string().min(1),
    platform: z.string().min(1),
    profile_name: z.string().min(1),
    total_ram_mb: z.number().int().positive(),
  }),
  runtime_guardrails: z.object({
    inference_concurrency: z.number().int().positive(),
    single_page_ocr_cap: z.boolean(),
    single_image_vision_cap: z.boolean(),
    max_image_dimension_px: z.number().int().positive(),
    downgraded_image_dimension_px: z.number().int().positive(),
    memory_pressure: z.object({
      min_free_ram_mb: z.number().int().positive(),
      warning_free_ram_mb: z.number().int().positive(),
      max_swap_used_mb: z.number().int().nonnegative(),
      sustained_pressure_checks: z.number().int().positive(),
    }),
    fallback_policy: z.array(z.string().min(1)),
    never_fabricate_latency_when_absent: z.literal(true),
  }),
  model_profiles: z.array(
    z.object({
      profile_id: z.string().min(1),
      role: z.string().min(1),
      provider: z.string().min(1),
      model_id: z.string().min(1),
      quantization: z.string().nullable(),
      estimated_ram_mb: z.number().nonnegative(),
      context_window: z.number().int().positive().nullable(),
      downgraded_context_window: z.number().int().positive().optional(),
      license: z.string().optional(),
      requires_site_authorization: z.boolean().optional(),
      cost_per_1k_tokens_usd: z.number().nonnegative(),
    })
  ),
});
export type LocalModelManifest = z.infer<typeof LocalModelManifestSchema>;

export function loadLocalModelManifest(customPath?: string): LocalModelManifest {
  const candidates: string[] = [];
  if (customPath) {
    candidates.push(resolve(customPath));
  }
  let dir = process.cwd();
  for (let i = 0; i < 8; i += 1) {
    candidates.push(join(dir, 'config', 'models', 'local-manifest.json'));
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  dir = MODULE_DIR;
  for (let i = 0; i < 8; i += 1) {
    candidates.push(join(dir, 'config', 'models', 'local-manifest.json'));
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }

  const found = candidates.find((p) => existsSync(p));
  if (!found) {
    throw new VeriWasteError('VW_NOT_FOUND', 'Could not locate config/models/local-manifest.json');
  }

  const parsed = LocalModelManifestSchema.safeParse(JSON.parse(readFileSync(found, 'utf8')));
  if (!parsed.success) {
    throw new VeriWasteError('VW_VALIDATION_ERROR', 'Invalid local-manifest.json schema', {
      issues: parsed.error.issues,
    });
  }
  return parsed.data;
}

export interface MemoryPressureSnapshot {
  readonly total_ram_mb: number;
  readonly os_free_ram_mb: number;
  readonly vm_stat_free_mb: number | null;
  readonly vm_stat_inactive_mb: number | null;
  readonly vm_stat_compressor_mb: number | null;
  readonly vm_stat_pageouts: number | null;
  readonly effective_free_mb: number;
  readonly pressure_level: 'normal' | 'warning' | 'critical';
  readonly page_size_bytes: number | null;
}

export interface MemoryThresholds {
  readonly min_free_ram_mb: number;
  readonly warning_free_ram_mb: number;
  readonly max_swap_used_mb: number;
}

export type VmStatRunner = () => Promise<string>;

async function defaultVmStatRunner(): Promise<string> {
  const { stdout } = await execFileAsync('vm_stat', [], { timeout: 2000 });
  return stdout;
}

export function parseVmStatOutput(stdout: string): {
  pageSizeBytes: number;
  freePages: number;
  inactivePages: number;
  speculativePages: number;
  compressorPages: number;
  pageouts: number;
} {
  const pageSizeMatch = /page size of (\d+) bytes/i.exec(stdout);
  const pageSizeBytes = pageSizeMatch ? parseInt(pageSizeMatch[1]!, 10) : 16384;

  const extractPages = (label: string): number => {
    const regex = new RegExp(`${label}:\\s*(\\d+)`, 'i');
    const m = regex.exec(stdout);
    return m ? parseInt(m[1]!, 10) : 0;
  };

  return {
    pageSizeBytes,
    freePages: extractPages('Pages free'),
    inactivePages: extractPages('Pages inactive'),
    speculativePages: extractPages('Pages speculative'),
    compressorPages: extractPages('Pages occupied by compressor'),
    pageouts: extractPages('Pageouts'),
  };
}

export async function inspectMacMemoryPressure(options?: {
  readonly thresholds?: MemoryThresholds;
  readonly osFreememFn?: () => number;
  readonly osTotalmemFn?: () => number;
  readonly vmStatRunner?: VmStatRunner;
}): Promise<MemoryPressureSnapshot> {
  const thresholds: MemoryThresholds = options?.thresholds ?? {
    min_free_ram_mb: 1024,
    warning_free_ram_mb: 1536,
    max_swap_used_mb: 2048,
  };

  const totalBytes = (options?.osTotalmemFn ?? totalmem)();
  const freeBytes = (options?.osFreememFn ?? freemem)();
  const totalMb = Math.round(totalBytes / (1024 * 1024));
  const osFreeMb = Math.round(freeBytes / (1024 * 1024));

  let vmFreeMb: number | null = null;
  let vmInactiveMb: number | null = null;
  let vmCompressorMb: number | null = null;
  let vmPageouts: number | null = null;
  let pageSizeBytes: number | null = null;

  try {
    const runner = options?.vmStatRunner ?? defaultVmStatRunner;
    const rawVmStat = await runner();
    const parsed = parseVmStatOutput(rawVmStat);
    pageSizeBytes = parsed.pageSizeBytes;
    const toMb = (pages: number) => Math.round((pages * parsed.pageSizeBytes) / (1024 * 1024));
    vmFreeMb = toMb(parsed.freePages + parsed.speculativePages);
    vmInactiveMb = toMb(parsed.inactivePages);
    vmCompressorMb = toMb(parsed.compressorPages);
    vmPageouts = parsed.pageouts;
  } catch {
    // Non-macOS or vm_stat unavailable: rely on os.freemem()
  }

  // On macOS, inactive pages are reclaimable alongside free pages
  const effectiveFreeMb =
    vmFreeMb !== null && vmInactiveMb !== null
      ? Math.max(osFreeMb, vmFreeMb + Math.round(vmInactiveMb * 0.5))
      : osFreeMb;

  let pressureLevel: 'normal' | 'warning' | 'critical' = 'normal';
  if (
    effectiveFreeMb < thresholds.min_free_ram_mb ||
    (vmCompressorMb !== null && vmCompressorMb > thresholds.max_swap_used_mb)
  ) {
    pressureLevel = 'critical';
  } else if (effectiveFreeMb < thresholds.warning_free_ram_mb) {
    pressureLevel = 'warning';
  }

  return {
    total_ram_mb: totalMb,
    os_free_ram_mb: osFreeMb,
    vm_stat_free_mb: vmFreeMb,
    vm_stat_inactive_mb: vmInactiveMb,
    vm_stat_compressor_mb: vmCompressorMb,
    vm_stat_pageouts: vmPageouts,
    effective_free_mb: effectiveFreeMb,
    pressure_level: pressureLevel,
    page_size_bytes: pageSizeBytes,
  };
}
