export type VoiceLangCode = 'zh-CN' | 'en-US' | 'pt-BR';

export interface VoiceSubtitleEntry {
  readonly id: string;
  readonly speakerUid: number;
  readonly sourceLang: string;
  readonly targetLang: VoiceLangCode;
  readonly text: string;
  readonly originalText: string;
  readonly isFinal: boolean;
  readonly timestamp: number;
}

export function normalizeViewerLang(i18nLang: string): VoiceLangCode {
  const v = String(i18nLang || '').trim().toLowerCase().replace(/_/g, '-');
  if (v === 'en' || v.startsWith('en-')) return 'en-US';
  if (v === 'pt' || v === 'br' || v.startsWith('pt-')) return 'pt-BR';
  return 'zh-CN';
}

export function normalizeSourceLang(raw?: string): string {
  const v = String(raw || '').trim().toLowerCase().replace(/_/g, '-');
  if (!v) return '';
  if (v === 'cn' || v === 'zh' || v === 'tw' || v === 'hk' || v.startsWith('zh-')) return 'zh-CN';
  if (v === 'en' || v.startsWith('en-')) return 'en-US';
  if (v === 'pt' || v === 'br' || v.startsWith('pt-')) return 'pt-BR';
  return raw || '';
}

export function shortLangTag(lang: string): string {
  const norm = normalizeSourceLang(lang);
  if (norm === 'zh-CN') return 'ZH';
  if (norm === 'en-US') return 'EN';
  if (norm === 'pt-BR') return 'PT';
  return lang ? lang.slice(0, 2).toUpperCase() : '?';
}

async function decodePayloadToText(payload: Uint8Array): Promise<string> {
  let bytes = payload;
  if (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b && typeof DecompressionStream !== 'undefined') {
    const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'));
    const buffer = await new Response(stream).arrayBuffer();
    bytes = new Uint8Array(buffer);
  }
  return new TextDecoder('utf-8').decode(bytes);
}

interface RawSegment {
  text?: string;
  isFinal?: boolean;
  is_final?: boolean;
}

interface RawTranslationItem {
  lang?: string;
  language?: string;
  text?: string;
  isFinal?: boolean;
  is_final?: boolean;
}

interface RawSttMessage {
  data_type?: string;
  uid?: number | string;
  language?: string;
  source_lang?: string;
  text?: string;
  textTs?: number;
  sentenceId?: number;
  isFinal?: boolean;
  is_final?: boolean;
  translations?: Record<string, string> | RawTranslationItem[];
  transcript?: {
    uid?: number | string;
    language?: string;
    text?: string;
    textTs?: number;
    sentenceId?: number;
    isFinal?: boolean;
    results?: RawSegment[];
  };
  translate?: {
    uid?: number | string;
    sourceLang?: string;
    source_lang?: string;
    textTs?: number;
    sentenceId?: number;
    translations?: Record<string, string> | RawTranslationItem[];
    results?: RawTranslationItem[];
  };
}

function pickTranslation(
  translations: Record<string, string> | RawTranslationItem[] | undefined,
  viewerLang: VoiceLangCode,
): { text: string; isFinal?: boolean } | undefined {
  if (!translations) return undefined;
  if (Array.isArray(translations)) {
    for (const item of translations) {
      const lang = normalizeSourceLang(item.lang || item.language);
      if (lang === viewerLang && item.text?.trim()) {
        return { text: item.text.trim(), isFinal: item.isFinal ?? item.is_final };
      }
    }
    return undefined;
  }
  for (const [k, v] of Object.entries(translations)) {
    if (normalizeSourceLang(k) === viewerLang && typeof v === 'string' && v.trim()) {
      return { text: v.trim() };
    }
  }
  return undefined;
}

/**
 * Parses an Agora STT JSON stream-message payload into a viewer-targeted subtitle entry.
 * Returns null if the message is not a valid STT payload, is spoken by self, or has no text for viewerLang.
 */
export async function parseAgoraVoiceSubtitle(
  payload: Uint8Array,
  myUid: number,
  viewerI18nLang: string,
  now = Date.now(),
): Promise<VoiceSubtitleEntry | null> {
  if (!payload || payload.length === 0) return null;
  let rawText: string;
  try {
    rawText = await decodePayloadToText(payload);
  } catch {
    return null;
  }
  let msg: RawSttMessage;
  try {
    msg = JSON.parse(rawText) as RawSttMessage;
  } catch {
    return null;
  }
  if (!msg || typeof msg !== 'object') return null;

  const viewerLang = normalizeViewerLang(viewerI18nLang);

  // Format 1: nested translate object
  if (msg.translate) {
    const t = msg.translate;
    const speakerUid = Number(t.uid ?? msg.uid ?? 0);
    if (!speakerUid || speakerUid === myUid) return null;
    const picked = pickTranslation(t.translations ?? t.results, viewerLang);
    if (!picked) return null;
    const sourceLang = normalizeSourceLang(t.sourceLang || t.source_lang || msg.language);
    const sentenceId = t.sentenceId ?? t.textTs ?? now;
    return {
      id: `${speakerUid}:${sentenceId}`,
      speakerUid,
      sourceLang,
      targetLang: viewerLang,
      text: picked.text,
      originalText: '',
      isFinal: picked.isFinal ?? true,
      timestamp: now,
    };
  }

  // Format 2: top-level data_type === 'translate'
  if (msg.data_type === 'translate' || msg.translations) {
    const speakerUid = Number(msg.uid ?? 0);
    if (!speakerUid || speakerUid === myUid) return null;
    const picked = pickTranslation(msg.translations, viewerLang);
    if (!picked) return null;
    const sourceLang = normalizeSourceLang(msg.source_lang || msg.language);
    const sentenceId = msg.sentenceId ?? msg.textTs ?? now;
    return {
      id: `${speakerUid}:${sentenceId}`,
      speakerUid,
      sourceLang,
      targetLang: viewerLang,
      text: picked.text,
      originalText: (msg.text || '').trim(),
      isFinal: picked.isFinal ?? msg.isFinal ?? msg.is_final ?? true,
      timestamp: now,
    };
  }

  // Format 3: nested transcript object (same-language fallback or original text update)
  if (msg.transcript) {
    const t = msg.transcript;
    const speakerUid = Number(t.uid ?? 0);
    if (!speakerUid || speakerUid === myUid) return null;
    const sourceLang = normalizeSourceLang(t.language);
    const parts = Array.isArray(t.results) && t.results.length > 0 ? t.results : [{ text: t.text, isFinal: t.isFinal }];
    const text = parts.map(p => (p.text || '').trim()).filter(Boolean).join(' ').trim();
    if (!text) return null;
    const isFinal = parts.some(p => p.isFinal || p.is_final);
    const sentenceId = t.sentenceId ?? t.textTs ?? now;
    return {
      id: `${speakerUid}:${sentenceId}`,
      speakerUid,
      sourceLang,
      targetLang: viewerLang,
      text: sourceLang === viewerLang ? text : '',
      originalText: text,
      isFinal,
      timestamp: now,
    };
  }

  // Format 4: flat transcribe packet
  if (msg.data_type === 'transcribe' && msg.text?.trim()) {
    const speakerUid = Number(msg.uid ?? 0);
    if (!speakerUid || speakerUid === myUid) return null;
    const sourceLang = normalizeSourceLang(msg.language);
    const text = msg.text.trim();
    const sentenceId = msg.sentenceId ?? msg.textTs ?? now;
    return {
      id: `${speakerUid}:${sentenceId}`,
      speakerUid,
      sourceLang,
      targetLang: viewerLang,
      text: sourceLang === viewerLang ? text : '',
      originalText: text,
      isFinal: msg.isFinal ?? msg.is_final ?? false,
      timestamp: now,
    };
  }

  return null;
}
