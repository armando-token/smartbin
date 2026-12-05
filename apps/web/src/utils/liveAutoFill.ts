import type { FillBand, Site, WasteStream } from '@veriwaste/contracts';

export interface LiveAutoFillCommand {
  readonly nonce: number;
  readonly sourceText: string;
  readonly selectedItemId?: 'empty_glass_bottle' | 'greasy_pizza_box' | 'other_unclear';
  readonly intendedStream?: WasteStream;
  readonly binId?: string;
  readonly binStream?: WasteStream;
  readonly fillBand?: FillBand;
  readonly materialCodes?: string[];
  readonly triggerScanCamera?: boolean;
  readonly triggerConfirmSave?: boolean;
}

function normalizeText(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

/**
 * Extracts structured capture form values and camera/save actions from
 * real-time English or Spanish spoken utterances in ChatGPT LIVE.
 */
export function extractLiveCaptureAutoFill(
  rawText: string,
  site: Site | null
): Omit<LiveAutoFillCommand, 'nonce'> | null {
  const clean = rawText.trim();
  if (!clean) return null;
  const norm = normalizeText(clean);

  const triggerScanCamera =
    /\b(scan(\s+the)?\s*(camera|bin|this|it|frame)?|what\s+do\s+you\s+see|look\s+at\s+(the\s+)?(camera|this|bin)|escanea(\s+la)?\s*(camara|tacho)?|mira\s+(la\s+)?(camara|foto)|que\s+ves|analiza\s+(la\s+)?(foto|camara|imagen))\b/.test(
      norm
    );

  const triggerConfirmSave =
    /\b(save\s+(this\s+)?(evidence|capture|observation|it)|confirm\s+(and\s+)?save|submit\s+evidence|guarda\s+(la\s+)?(evidencia|captura|foto)|confirma\s+(y\s+guarda|la\s+captura|evidencia)|registralo|guardalo)\b/.test(
      norm
    );

  let binStream: WasteStream | undefined;
  let intendedStream: WasteStream | undefined;
  if (/\b(compost|composta|organics?|organico|verde)\b/.test(norm)) {
    binStream = 'compost';
    intendedStream = 'compost';
  } else if (/\b(recycl\w*|reciclaj\w*|azul|blue\s+bin)\b/.test(norm)) {
    binStream = 'recycling';
    intendedStream = 'recycling';
  } else if (/\b(trash|landfill|garbage|basura|negro|black\s+bin)\b/.test(norm)) {
    binStream = 'trash';
    intendedStream = 'trash';
  }

  let matchedBinId: string | undefined;
  if (site && Array.isArray(site.bins_config)) {
    const byExplicitCode = site.bins_config.find((b) =>
      norm.includes(normalizeText(b.bin_id))
    );
    if (byExplicitCode) {
      matchedBinId = byExplicitCode.bin_id;
      if (!binStream) binStream = byExplicitCode.stream;
    } else if (binStream) {
      const byStream = site.bins_config.find((b) => b.stream === binStream);
      if (byStream) matchedBinId = byStream.bin_id;
    }
  }

  let selectedItemId: 'empty_glass_bottle' | 'greasy_pizza_box' | 'other_unclear' | undefined;
  const materialCodes: string[] = [];

  if (/\b(glass\s*bottle|botella\s*(de\s*)?vidrio|empty\s*glass|vidrio|glass)\b/.test(norm)) {
    selectedItemId = 'empty_glass_bottle';
    if (binStream === 'compost') {
      materialCodes.push('CONTAM_GLASS_IN_COMPOST');
    } else {
      materialCodes.push('GLASS_BOTTLE_CLEAN');
    }
  }
  if (/\b(pizza\s*box|caja\s*(de\s*)?pizza|greasy\s*pizza|pizza\s*grasosa)\b/.test(norm)) {
    selectedItemId = 'greasy_pizza_box';
    materialCodes.push('COMPOST_FOOD_SCRAPS');
  }
  if (/\b(cardboard|carton|corrugated)\b/.test(norm)) {
    materialCodes.push('CARDBOARD_CLEAN');
  }
  if (/\b(food\s*scraps|restos\s*(de\s*)?comida|compostabl\w*)\b/.test(norm)) {
    materialCodes.push('COMPOST_FOOD_SCRAPS');
  }
  if (/\b(aluminum|aluminium|metal\s*can|lata|latas|soda\s*can)\b/.test(norm)) {
    materialCodes.push('METAL_ALUMINUM_STEEL');
  }
  if (/\b(plastic\s*bottle|botella\s*(de\s*)?plastico|rigid\s*plastic|envase\s*plastico)\b/.test(norm)) {
    materialCodes.push('PLASTIC_RIGID_RECYCLING');
  }
  if (/\b(plastic\s*(bag|film|wrap)|bolsa\s*(de\s*)?plastico|tanglers?|film)\b/.test(norm)) {
    materialCodes.push('PLASTIC_FILM_TANGLE');
  }
  if (/\b(battery|batteries|bateria|e-waste|electronico)\b/.test(norm)) {
    materialCodes.push('EWASTE_BATTERY');
  }

  let fillBand: FillBand | undefined;
  if (/\b(overflow\w*|desbordad\w*|rebals\w*)\b/.test(norm)) {
    fillBand = 'overflow';
  } else if (/\b(half|medio\s+llen[oa]|mitad|50%)\b/.test(norm)) {
    fillBand = '50_75';
  } else if (/\b(full|lleno|llena|80%|90%|75%|three\s*quarters)\b/.test(norm)) {
    fillBand = '75_100';
  } else if (/\b(quarter|poco|cuarto|25%)\b/.test(norm)) {
    fillBand = '25_50';
  } else if (/\b(almost\s*empty|nearly\s*empty|casi\s*vacio)\b/.test(norm)) {
    fillBand = '0_25';
  }

  const dedupedCodes = Array.from(new Set(materialCodes));
  const hasAny =
    triggerScanCamera ||
    triggerConfirmSave ||
    Boolean(selectedItemId) ||
    Boolean(intendedStream) ||
    Boolean(matchedBinId) ||
    Boolean(binStream) ||
    Boolean(fillBand) ||
    dedupedCodes.length > 0;

  if (!hasAny) return null;

  return {
    sourceText: clean,
    ...(selectedItemId ? { selectedItemId } : {}),
    ...(intendedStream ? { intendedStream } : {}),
    ...(matchedBinId ? { binId: matchedBinId } : {}),
    ...(binStream ? { binStream } : {}),
    ...(fillBand ? { fillBand } : {}),
    ...(dedupedCodes.length > 0 ? { materialCodes: dedupedCodes } : {}),
    ...(triggerScanCamera ? { triggerScanCamera: true } : {}),
    ...(triggerConfirmSave ? { triggerConfirmSave: true } : {}),
  };
}
