/**
 * Phase 3.2: Non-blocking Equipment Rating-Plate, Brand/Model/Serial & Error-Code OCR via Gemini Vision.
 */

import { createCompletion, isGeminiReady, getGeminiChatModel } from '../providers/gemini.js';
import { traceSpan } from '../observability/langsmith.js';

const OCR_SYSTEM_PROMPT = `Extract visible manufacturer rating-plate details and digital error codes from repair photos.
Return ONLY valid JSON:
{
  "brand": "string|null",
  "model_number": "string|null",
  "serial_number": "string|null",
  "voltage_or_capacity": "string|null",
  "error_codes": ["string"],
  "label_readable": true,
  "raw_text": "short summary of visible label text"
}
Rules:
- Never guess or invent numbers that are blurry or not clearly readable.
- If no equipment rating plate or display code is visible, set fields to null/empty and label_readable=false.`;

export async function extractEquipmentLabelOcr(imageDataUrls = [], { timeoutMs = 9000 } = {}) {
  const images = (Array.isArray(imageDataUrls) ? imageDataUrls : [])
    .filter((url) => typeof url === 'string' && url.startsWith('data:image/'))
    .slice(0, 3);
  if (!images.length || !isGeminiReady()) return null;

  const messages = [
      { role: 'system', content: OCR_SYSTEM_PROMPT },
      {
        role: 'user',
        content: [
          { type: 'text', text: 'Read any brand name, model number, serial number, rating plate, or digital error code visible in these images.' },
          ...images.map((url) => ({ type: 'image_url', image_url: { url } })),
        ],
      },
    ];
  // Traced as an LLM run (photos are redacted by the trace sanitizer before upload).
  const res = await traceSpan('Gemini · read label text', () => createCompletion({
    messages,
    temperature: 0,
    maxTokens: 1024,
    responseFormat: { type: 'json_object' },
    timeoutMs,
  }), {
    runType: 'chain', // the model attempt inside is the LLM run (real model + tokens)
    tags: ['gemini', 'vision', 'ocr'],
    metadata: { provider: 'gemini', model: getGeminiChatModel(), imageCount: images.length },
    inputs: { messages },
    getInvocationParams: () => ({ ls_provider: 'gemini', ls_model_name: getGeminiChatModel(), ls_temperature: 0 }),
  });

  if (!res?.ok || !res.text) return null;
  try {
    const parsed = JSON.parse(res.text);
    const brand = typeof parsed?.brand === 'string' ? parsed.brand.trim().slice(0, 80) : null;
    const modelNumber = typeof parsed?.model_number === 'string' ? parsed.model_number.trim().slice(0, 80) : null;
    const serialNumber = typeof parsed?.serial_number === 'string' ? parsed.serial_number.trim().slice(0, 80) : null;
    const errorCodes = Array.isArray(parsed?.error_codes)
      ? parsed.error_codes.map((c) => String(c || '').trim().slice(0, 30)).filter(Boolean).slice(0, 8)
      : [];
    if (!brand && !modelNumber && !serialNumber && !errorCodes.length) return null;
    return {
      brand,
      modelNumber,
      serialNumber,
      voltageOrCapacity: typeof parsed?.voltage_or_capacity === 'string' ? parsed.voltage_or_capacity.trim().slice(0, 80) : null,
      errorCodes,
      labelReadable: parsed?.label_readable !== false,
      rawText: typeof parsed?.raw_text === 'string' ? parsed.raw_text.trim().slice(0, 300) : null,
      source: 'OCR_EXTRACTED',
    };
  } catch {
    return null;
  }
}

