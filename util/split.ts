/** Google's TTS endpoint rejects `q` longer than 200 UTF-16 code units with HTTP 400 */
export const TTS_MAX_LENGTH = 200;

// Punctuation that ends a sentence or clause. Scripts without spaces (CJK, Khmer) can break right after it
const sentenceEnds = new Set(['.', '!', '?', '…', '؟', '۔', '।', '॥', '\n']);
const clauseEnds = new Set([',', ';', ':', '—', '،', '؛']);
const unspacedSentenceEnds = new Set(['。', '！', '？', '។', '៕', '៚']);
const unspacedClauseEnds = new Set(['、', '，', '；', '：', '៖']);
const whitespace = /\s/;

const segmentBoundaries = (text: string, granularity: 'grapheme' | 'word'): Set<number> | undefined => {
    if (typeof Intl.Segmenter !== 'function') return;
    const segments = new Intl.Segmenter(undefined, { granularity }).segment(text);
    return new Set([...segments].map(({ index }) => index)).add(text.length);
};

// Approximates grapheme clusters without Intl.Segmenter: never split surrogate pairs, before a combining mark,
// or around a joiner (U+200D) or the Khmer subscript sign (U+17D2), which joins the next consonant
const isFallbackBoundary = (text: string, index: number): boolean => {
    const before = text.charCodeAt(index - 1);
    const after = text.charCodeAt(index);
    if (before >= 0xD8_00 && before <= 0xDB_FF && after >= 0xDC_00 && after <= 0xDF_FF) return false;
    if (before === 0x20_0D || before === 0x17_D2 || after === 0x20_0D) return false;
    return !/^\p{M}/u.test(text.slice(index, index + 2));
};

/**
 * Splits text into chunks of at most `maxLength` UTF-16 code units.
 * Cuts after sentence punctuation if possible, then after clause punctuation, then at whitespace,
 * then at a word boundary (which handles unspaced scripts such as Khmer when `Intl.Segmenter` is available),
 * and finally at any grapheme boundary. Chunks are trimmed and empty chunks are dropped
 */
export const splitText = (text: string, maxLength = TTS_MAX_LENGTH): string[] => {
    const graphemes = segmentBoundaries(text, 'grapheme');
    const words = segmentBoundaries(text, 'word');
    const isGrapheme = (index: number) => graphemes ? graphemes.has(index) : isFallbackBoundary(text, index);

    const isAfterPunctuation = (index: number, spaced: Set<string>, unspaced: Set<string>): boolean => {
        const previous = text[index - 1] ?? '';
        return unspaced.has(previous) || spaced.has(previous) && whitespace.test(text[index] ?? '');
    };
    const rules: ((index: number) => boolean)[] = [
        index => isAfterPunctuation(index, sentenceEnds, unspacedSentenceEnds),
        index => isAfterPunctuation(index, clauseEnds, unspacedClauseEnds),
        index => whitespace.test(text[index] ?? ''),
        index => words?.has(index) ?? false,
        () => true
    ];

    // The last position in (start, end] that is a grapheme boundary allowed by the highest-priority rule
    const findCut = (start: number, end: number): number | undefined => {
        for (const rule of rules) {
            for (let index = end; index > start; index--) {
                if (rule(index) && isGrapheme(index)) return index;
            }
        }
    };

    const chunks: string[] = [];
    let start = 0;
    while (start < text.length) {
        while (whitespace.test(text[start] ?? '')) start++;
        if (text.length - start <= maxLength) {
            chunks.push(text.slice(start));
            break;
        }

        const end = start + maxLength;
        // A single grapheme cluster longer than maxLength is cut anyway, but not between a surrogate pair
        const cut = findCut(start, end) ?? (isFallbackBoundary(text, end) || maxLength < 2 ? end : end - 1);

        chunks.push(text.slice(start, cut));
        start = cut;
    }

    return chunks.map(chunk => chunk.trim()).filter(chunk => chunk !== '');
};
