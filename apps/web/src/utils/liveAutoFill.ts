import type { FillBand, Site, WasteStream } from '@veriwaste/contracts';
import type { SortingItemId } from './sortGuidance';

export interface LiveAutoFillCommand {
  readonly nonce: number;
  readonly sourceText: string;
  readonly selectedItemId?: SortingItemId | 'other_unclear';
  readonly intendedStream?: WasteStream;
  readonly binId?: string;
  readonly binStream?: WasteStream;
  readonly fillBand?: FillBand;
  readonly materialCodes?: string[];
  readonly triggerStartCamera?: boolean;
  readonly triggerScanCamera?: boolean;
  readonly triggerConfirmSave?: boolean;
  readonly triggerMovedToRightBin?: boolean;
}

function normalizeText(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

/**
 * Extracts structured capture form values and camera/save/move actions from
 * real-time English or Spanish spoken utterances in ChatGPT LIVE.
 */
export function extractLiveCaptureAutoFill(
  rawText: string,
  site: Site | null
): Omit<LiveAutoFillCommand, 'nonce'> | null {
  const clean = rawText.trim();
  if (!clean) return null;
  const norm = normalizeText(clean);

  const triggerStartCamera =
    /\b((start|open|turn\s+on|activate|enable)\s+(the\s+)?(live\s+)?camera|(abre|prende|activa|enciende|inicia)\s+(la\s+)?camara)\b/.test(
      norm
    );

  const triggerScanCamera =
    /\b(scan(\s+the)?\s*(camera|bin|this|it|frame)?|what\s+(do\s+you\s+see|is\s+this|bin\s+is\s+this)|where\s+does\s+(this|it)\s+go|which\s+bin|check\s+(this|the\s+camera)|look\s+at\s+(the\s+)?(camera|this|bin)|escanea(\s+la)?\s*(camara|tacho)?|mira\s+(la\s+)?(camara|foto|esto)|que\s+(ves|es\s+esto|tengo)|donde\s+(va|tiro|boto|pongo)\s+(esto|eso)|en\s+que\s+(tacho|contenedor|basurero)|esto\s+se\s+recicla|analiza\s+(la\s+)?(foto|camara|imagen))\b/.test(
      norm
    );

  const triggerConfirmSave =
    /\b(save\s+(this\s+)?(evidence|capture|observation|it)|confirm\s+(and\s+)?save|submit\s+evidence|guarda\s+(la\s+)?(evidencia|captura|foto)|confirma\s+(y\s+guarda|la\s+captura|evidencia)|registralo|guardalo)\b/.test(
      norm
    );

  const triggerMovedToRightBin =
    /\b(i\s+moved\s+it|moved\s+(it\s+)?to\s+(the\s+)?(right|correct|recommended)\s+bin|already\s+moved|ya\s+lo\s+movi|lo\s+movi|lo\s+cambie|lo\s+puse\s+en\s+el\s+(correcto|indicado))\b/.test(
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

  let selectedItemId: SortingItemId | 'other_unclear' | undefined;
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
    if (!selectedItemId) selectedItemId = 'clean_cardboard';
    materialCodes.push('CARDBOARD_CLEAN');
  }
  if (/\b(food\s*scraps|coffee\s*grounds|restos\s*(de\s*)?comida|compostabl\w*)\b/.test(norm)) {
    if (!selectedItemId) selectedItemId = 'food_scraps';
    materialCodes.push('COMPOST_FOOD_SCRAPS');
  }
  if (/\b(aluminum|aluminium|metal\s*can|lata|latas|soda\s*can)\b/.test(norm)) {
    if (!selectedItemId) selectedItemId = 'aluminum_can';
    materialCodes.push('METAL_ALUMINUM_STEEL');
  }
  if (/\b(coffee\s*cup|vaso\s*(de\s*)?cafe|paper\s*cup)\b/.test(norm)) {
    if (!selectedItemId) selectedItemId = 'lined_coffee_cup';
    materialCodes.push('TRASH_RESIDUAL');
  }
  if (/\b(plastic\s*bottle|botella\s*(de\s*)?plastico|rigid\s*plastic|envase\s*plastico)\b/.test(norm)) {
    materialCodes.push('PLASTIC_RIGID_RECYCLING');
  }
  if (/\b(plastic\s*(bag|film|wrap)|bolsa\s*(de\s*)?plastico|tanglers?|film)\b/.test(norm)) {
    if (!selectedItemId) selectedItemId = 'dirty_plastic_film';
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
    triggerStartCamera ||
    triggerScanCamera ||
    triggerConfirmSave ||
    triggerMovedToRightBin ||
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
    ...(triggerStartCamera ? { triggerStartCamera: true } : {}),
    ...(triggerScanCamera ? { triggerScanCamera: true } : {}),
    ...(triggerConfirmSave ? { triggerConfirmSave: true } : {}),
    ...(triggerMovedToRightBin ? { triggerMovedToRightBin: true } : {}),
  };
}
