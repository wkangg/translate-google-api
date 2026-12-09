/** Google's TTS endpoint rejects `q` longer than 200 UTF-16 code units with HTTP 400 */
export const TTS_MAX_LENGTH = 200;

// Punctuation that ends a sentence or clause. Scripts without spaces (CJK, Khmer) and line breaks can break right after it
const sentenceEnds = new Set(['.', '!', '?', '…', '؟', '۔', '।', '॥']);
const clauseEnds = new Set([',', ';', ':', '—', '،', '؛']);
const unspacedSentenceEnds = new Set(['\n', '。', '！', '？', '។', '៕', '៚']);
const unspacedClauseEnds = new Set(['、', '，', '；', '：', '៖']);
const whitespace = /\s/;

const segmentBoundaries = (text: string, granularity: 'grapheme' | 'word'): Set<number> => {
    const segments = new Intl.Segmenter(undefined, { granularity }).segment(text);
    return new Set([...segments].map(({ index }) => index)).add(text.length);
};

const isSurrogatePair = (text: string, index: number): boolean => /^[\uD800-\uDBFF][\uDC00-\uDFFF]$/.test(text.slice(index, index + 2));

/**
 * Splits text into chunks of at most `maxLength` UTF-16 code units.
 * Cuts after sentence punctuation if possible, then after clause punctuation, then at whitespace,
 * then at a word boundary (which handles unspaced scripts such as Khmer), and finally at any grapheme boundary.
 * Whitespace between chunks is dropped, as are empty chunks. Requires `Intl.Segmenter`
 */
export const splitText = (text: string, maxLength = TTS_MAX_LENGTH): string[] => {
    const graphemes = segmentBoundaries(text, 'grapheme');
    const words = segmentBoundaries(text, 'word');

    const isAfterPunctuation = (index: number, spaced: Set<string>, unspaced: Set<string>): boolean => {
        const previous = text[index - 1] ?? '';
        return unspaced.has(previous) || spaced.has(previous) && whitespace.test(text[index] ?? '');
    };
    const rules: ((index: number) => boolean)[] = [
        index => isAfterPunctuation(index, sentenceEnds, unspacedSentenceEnds),
        index => isAfterPunctuation(index, clauseEnds, unspacedClauseEnds),
        index => whitespace.test(text[index] ?? ''),
        index => words.has(index),
        () => true
    ];

    // The last position in (start, end] that is a grapheme boundary allowed by the highest-priority rule
    const findCut = (start: number, end: number): number | undefined => {
        for (const rule of rules) {
            for (let index = end; index > start; index--) {
                if (rule(index) && graphemes.has(index)) return index;
            }
        }
    };

    // The first position at or after `start` that doesn't begin a whitespace-only grapheme, such as ' ' or '\r\n'.
    // A space that a combining mark attaches to is kept
    const skipWhitespace = (start: number): number => {
        // A whitespace-only grapheme starts and ends with whitespace, so most positions return at once
        while (start < text.length && whitespace.test(text[start] ?? '')) {
            let next = start + 1;
            while (!graphemes.has(next)) next++;
            if (!/^\s+$/.test(text.slice(start, next))) return start;
            start = next;
        }
        return start;
    };
    // The same, backwards from `end`: the end of the chunk without trailing whitespace graphemes
    const trimWhitespace = (start: number, end: number): number => {
        while (end > start && whitespace.test(text[end - 1] ?? '')) {
            let previous = end - 1;
            while (!graphemes.has(previous)) previous--;
            if (!/^\s+$/.test(text.slice(previous, end))) return end;
            end = previous;
        }
        return end;
    };

    const chunks: string[] = [];
    let start = 0;
    while (start < text.length) {
        start = skipWhitespace(start);
        if (text.length - start <= maxLength) {
            chunks.push(text.slice(start, trimWhitespace(start, text.length)));
            break;
        }

        const end = start + maxLength;
        // A single grapheme cluster longer than maxLength is cut anyway, but not inside a surrogate pair
        const cut = findCut(start, end) ?? (isSurrogatePair(text, end - 1) && maxLength > 1 ? end - 1 : end);

        chunks.push(text.slice(start, trimWhitespace(start, cut)));
        start = cut;
    }

    return chunks.filter(chunk => chunk !== '');
};
