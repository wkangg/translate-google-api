import { afterEach, describe, expect, mock, test } from 'bun:test';

import { tts, ttsUrls, TranslateError } from '../index.js';
import { splitText, TTS_MAX_LENGTH } from '../util/split.js';

const originalFetch = globalThis.fetch;
afterEach(() => {
    globalThis.fetch = originalFetch;
});

const khmerSentence = 'ខ្ញុំស្រឡាញ់អ្នកណាស់។ ';
// Khmer without any spaces or punctuation: only word boundaries are available
const khmerRunOn = 'ថ្ងៃនេះអាកាសធាតុល្អណាស់ខ្ញុំចង់ទៅលេងសមុទ្រជាមួយគ្រួសាររបស់ខ្ញុំ'.repeat(8);
const graphemes = (text: string) => [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text)].map(({ segment }) => segment);
const words = (text: string) => [...new Intl.Segmenter(undefined, { granularity: 'word' }).segment(text)].map(({ segment }) => segment);

const getRejection = async (promise: Promise<unknown>): Promise<unknown> => {
    try {
        await promise;
    } catch (error) {
        return error;
    }
    throw new Error('Expected promise to reject');
};

describe('splitText', () => {
    test('keeps short text as one trimmed chunk and drops blank text', () => {
        expect(splitText('  Hello there.  ')).toEqual(['Hello there.']);
        expect(splitText('')).toEqual([]);
        expect(splitText(' '.repeat(3) + '\n')).toEqual([]);
    });

    test('allows exactly the maximum length', () => {
        expect(splitText('a'.repeat(TTS_MAX_LENGTH))).toEqual(['a'.repeat(TTS_MAX_LENGTH)]);
        expect(splitText('a'.repeat(TTS_MAX_LENGTH + 1))).toHaveLength(2);
    });

    test('prefers sentence punctuation over commas and spaces', () => {
        const text = 'One two three. Four, five six seven eight';
        expect(splitText(text, 30)).toEqual(['One two three.', 'Four, five six seven eight']);
    });

    test('does not cut after a period that is not followed by whitespace', () => {
        expect(splitText('Pi is 3.14159 and e is 2.71828 ok', 20)).toEqual(['Pi is 3.14159 and e', 'is 2.71828 ok']);
    });

    test('falls back to clause punctuation, then whitespace', () => {
        expect(splitText('alpha beta, gamma delta epsilon', 20)).toEqual(['alpha beta,', 'gamma delta epsilon']);
        expect(splitText('alpha beta gamma delta epsilon', 20)).toEqual(['alpha beta gamma', 'delta epsilon']);
    });

    test('hard-cuts text with no break opportunities', () => {
        expect(splitText('x'.repeat(450))).toEqual(['x'.repeat(200), 'x'.repeat(200), 'x'.repeat(50)]);
    });

    test('never splits a surrogate pair or an emoji grapheme', () => {
        const family = '👨‍👩‍👧‍👦';
        const chunks = splitText(family.repeat(30), 50);
        for (const chunk of chunks) {
            expect(chunk.length).toBeLessThanOrEqual(50);
            expect(graphemes(chunk).every(segment => segment === family)).toBe(true);
        }
        expect(chunks.join('')).toBe(family.repeat(30));
    });

    test('cuts a cluster longer than the limit without splitting a surrogate pair', () => {
        // One grapheme (a letter and combining marks outside the BMP) with a high surrogate at index 199
        const cluster = 'a' + '\u{1D167}'.repeat(150);
        const chunks = splitText(cluster);
        expect(chunks.join('')).toBe(cluster);
        for (const chunk of chunks) {
            expect(chunk.length).toBeLessThanOrEqual(TTS_MAX_LENGTH);
            expect(chunk).not.toMatch(/[\uD800-\uDBFF]$|^[\uDC00-\uDFFF]/);
        }
    });

    test('drops whitespace between chunks without detaching a combining mark', () => {
        expect(splitText('a'.repeat(199) + ' \u{301}b')).toEqual(['a'.repeat(199), ' \u{301}b']);
        expect(splitText('a'.repeat(199) + '\r\n\r\nb')).toEqual(['a'.repeat(199), 'b']);
        // U+0600 joins the following space into one grapheme, so that space stays
        expect(splitText('a'.repeat(198) + '\u{600} b')).toEqual(['a'.repeat(198) + '\u{600} ', 'b']);
    });

    test('cuts after a line break even when the next line has no space before it', () => {
        const text = Array.from({ length: 30 }, (_, index) => `line number ${index} without punctuation`).join('\n');
        const chunks = splitText(text);
        expect(chunks.length).toBeGreaterThan(1);
        for (const chunk of chunks) expect(chunk).toMatch(/^line number \d+ .*without punctuation$/s);
    });

    test('splits Khmer at the khan (។) without needing a space', () => {
        const text = 'ខ្ញុំស្រឡាញ់អ្នកណាស់។ថ្ងៃនេះអាកាសធាតុល្អណាស់។';
        expect(splitText(text, 30)).toEqual(['ខ្ញុំស្រឡាញ់អ្នកណាស់។', 'ថ្ងៃនេះអាកាសធាតុល្អណាស់។']);
    });

    test('splits long Khmer sentences at sentence ends', () => {
        const chunks = splitText(khmerSentence.repeat(20));
        expect(chunks.length).toBeGreaterThan(1);
        for (const chunk of chunks) {
            expect(chunk.length).toBeLessThanOrEqual(TTS_MAX_LENGTH);
            expect(chunk.endsWith('។')).toBe(true);
        }
    });

    test('splits unspaced Khmer at word boundaries, never inside a cluster', () => {
        const chunks = splitText(khmerRunOn);
        expect(chunks.length).toBeGreaterThan(1);
        expect(chunks.join('')).toBe(khmerRunOn);

        const allWords = new Set(words(khmerRunOn));
        for (const chunk of chunks) {
            expect(chunk.length).toBeLessThanOrEqual(TTS_MAX_LENGTH);
            // Each chunk is made of whole words of the original text
            expect(words(chunk).every(word => allWords.has(word))).toBe(true);
        }
        // Every chunk but the last is nearly full
        const fullChunks = chunks.slice(0, -1);
        for (const chunk of fullChunks) expect(chunk.length).toBeGreaterThan(TTS_MAX_LENGTH * 0.8);
        // The cut never lands before a combining mark or after the subscript sign
        for (const chunk of chunks.slice(1)) expect(chunk).not.toMatch(/^\p{M}/u);
        for (const chunk of chunks) expect(chunk).not.toMatch(/្$/);
    });

    test('respects the limit for arbitrary mixed text', () => {
        const text = 'Hello world. សួស្តី។ 你好，世界。 مرحبا بالعالم؟ '.repeat(40);
        const chunks = splitText(text);
        for (const chunk of chunks) expect(chunk.length).toBeLessThanOrEqual(TTS_MAX_LENGTH);
        expect(chunks.join('').replaceAll(/\s/g, '')).toBe(text.replaceAll(/\s/g, ''));
    });
});

describe('ttsUrls', () => {
    test('builds a translate.googleapis.com URL by default', () => {
        const urls = ttsUrls('ខ្ញុំស្រឡាញ់អ្នក', { lang: 'km' });
        expect(urls).toHaveLength(1);
        const parsed = new URL(urls[0]!);
        expect(parsed.origin + parsed.pathname).toBe('https://translate.googleapis.com/translate_tts');
        expect(Object.fromEntries(parsed.searchParams)).toEqual({ ie: 'UTF-8', tl: 'km', client: 'tw-ob', q: 'ខ្ញុំស្រឡាញ់អ្នក' });
    });

    test('accepts language names, a regional TLD, and slow speed', () => {
        const parsed = new URL(ttsUrls('Hello', { lang: 'English', tld: 'CA', slow: true })[0]!);
        expect(parsed.host).toBe('translate.google.ca');
        expect(parsed.searchParams.get('tl')).toBe('en');
        expect(parsed.searchParams.get('ttsspeed')).toBe('0.24');
        expect(new URL(ttsUrls('Hello', { lang: 'en', slow: false })[0]!).searchParams.has('ttsspeed')).toBe(false);
    });

    test('returns one URL per chunk, in order', () => {
        const text = khmerSentence.repeat(20);
        const urls = ttsUrls(text, { lang: 'km' });
        expect(urls.map(url => new URL(url).searchParams.get('q'))).toEqual(splitText(text));
    });

    test('returns no URLs for blank text', () => {
        expect(ttsUrls(' '.repeat(3), { lang: 'km' })).toEqual([]);
    });

    test('rejects unsupported and automatic languages, and unsupported TLDs', () => {
        for (const options of [{ lang: 'xx' }, { lang: 'auto' }, { lang: 'Automatic' }, { lang: 'km', tld: 'attacker.example' }]) {
            expect(() => ttsUrls('Hello', options)).toThrow(TranslateError);
        }
    });
});

const audio = (bytes: number[]) => new Response(new Uint8Array(bytes), { headers: { 'content-type': 'audio/mpeg' } });

describe('tts', () => {
    test('fetches every chunk in order and concatenates the audio', async () => {
        let call = 0;
        const fetchMock = mock((input: string | URL | Request, init?: RequestInit) => {
            void input;
            void init;
            call++;
            return Promise.resolve(audio([call, call]));
        });
        globalThis.fetch = fetchMock as unknown as typeof fetch;

        const text = khmerSentence.repeat(20);
        const result = await tts(text, { lang: 'km' });

        const urls = ttsUrls(text, { lang: 'km' });
        expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(urls);
        expect(fetchMock.mock.calls[0]?.[1]?.referrerPolicy).toBe('no-referrer');
        expect([...result]).toEqual(urls.flatMap((_, index) => [index + 1, index + 1]));
    });

    test('returns empty audio for blank text without fetching', async () => {
        const fetchMock = mock(() => Promise.resolve(audio([1])));
        globalThis.fetch = fetchMock as unknown as typeof fetch;

        expect(await tts(' ', { lang: 'km' })).toEqual(new Uint8Array());
        expect(fetchMock).not.toHaveBeenCalled();
    });

    test('throws BAD_RESPONSE for HTTP errors and non-audio responses, cancelling the body', async () => {
        let cancelled = 0;
        const respond = (init: ResponseInit) => {
            const body = new ReadableStream({
                cancel: () => {
                    cancelled++;
                }
            });
            globalThis.fetch = mock(() => Promise.resolve(new Response(body, init))) as unknown as typeof fetch;
        };

        respond({ status: 404 });
        expect(await getRejection(tts('Hello', { lang: 'en' }))).toEqual(
            expect.objectContaining({ name: 'TranslateError', code: 'BAD_RESPONSE', message: 'Google Translate returned HTTP 404' })
        );

        respond({ headers: { 'content-type': 'text/html' } });
        expect(await getRejection(tts('Hello', { lang: 'en' }))).toEqual(
            expect.objectContaining({ name: 'TranslateError', code: 'BAD_RESPONSE', message: 'Google Translate returned a non-audio response' })
        );
        expect(cancelled).toBe(2);
    });

    test('throws BAD_NETWORK when fetch fails', async () => {
        const cause = new TypeError('fetch failed');
        globalThis.fetch = mock(() => Promise.reject(cause)) as unknown as typeof fetch;

        const error = await getRejection(tts('Hello', { lang: 'en' }));
        expect(error).toBeInstanceOf(TranslateError);
        expect(error).toEqual(expect.objectContaining({ code: 'BAD_NETWORK', cause }));
    });

    test('rethrows the abort reason', async () => {
        const controller = new AbortController();
        const reason = new Error('stop');
        globalThis.fetch = mock(() => {
            controller.abort(reason);
            return Promise.reject(new DOMException('aborted', 'AbortError'));
        }) as unknown as typeof fetch;

        expect(await getRejection(tts('Hello', { lang: 'en', signal: controller.signal }))).toBe(reason);
    });
});
