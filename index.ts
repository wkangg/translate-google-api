import { getCode } from './util/language.js';
import { TranslateError } from './errors.js';
import { validateGoogleTld } from './util/tld.js';

export interface TranslateOptions {
    client?: string;
    from?: string;
    /** Language for part-of-speech labels in `dictionary` and `definitions` (default: the target language) */
    hl?: string;
    raw?: boolean;
    /** Aborts the request, e.g. `AbortSignal.timeout(5000)` */
    signal?: AbortSignal;
    tld?: string;
    to?: string;
}

export interface DictionaryEntry {
    /** A translation of the source word */
    word: string;
    /** Source-language words that also translate to `word` */
    reverseTranslations: string[];
    /** How common this translation is, from 0 to 1 */
    score?: number;
}

export interface DictionaryGroup {
    /** Part of speech, in the `hl` language */
    partOfSpeech: string;
    entries: DictionaryEntry[];
}

export interface Definition {
    text: string;
    example?: string;
}

export interface DefinitionGroup {
    /** Part of speech, in the `hl` language */
    partOfSpeech: string;
    definitions: Definition[];
}

export interface TranslationResult {
    text: string;
    /** Romanization of the translation, when Google provides one */
    pronunciation?: string;
    /** Alternative translations grouped by part of speech (single words and short phrases) */
    dictionary?: DictionaryGroup[];
    /** Source-language definitions grouped by part of speech */
    definitions?: DefinitionGroup[];
    /** Source-language example sentences */
    examples?: string[];
    from: {
        /** Romanization of the source text, when Google provides one */
        pronunciation?: string;
        language: {
            iso: string;
            didYouMean?: string;
        };
        text: {
            value: string;
            autoCorrected?: boolean;
            didYouMean?: boolean;
        };
    };
}

const getArray = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const isString = (value: unknown): value is string => typeof value === 'string';
const getText = (value: unknown): string | undefined => value !== '' && isString(value) ? value : undefined;
const stripTags = (value: string): string => value.replaceAll(/<\/?b>/g, '');

const parseDictionary = (value: unknown): DictionaryGroup[] => getArray(value)
    .map(item => getArray(item))
    .filter(group => isString(group[0]))
    .map(group => ({
        partOfSpeech: group[0] as string,
        entries: getArray(group[2])
            .map(item => getArray(item))
            .filter(entry => isString(entry[0]))
            .map(entry => {
                const result: DictionaryEntry = {
                    word: entry[0] as string,
                    reverseTranslations: getArray(entry[1]).filter(isString)
                };
                if (typeof entry[3] === 'number') result.score = entry[3];
                return result;
            })
    }));

const parseDefinitions = (value: unknown): DefinitionGroup[] => getArray(value)
    .map(item => getArray(item))
    .filter(group => isString(group[0]))
    .map(group => ({
        partOfSpeech: group[0] as string,
        definitions: getArray(group[1])
            .map(item => getArray(item))
            .filter(definition => isString(definition[0]))
            .map(definition => {
                const result: Definition = { text: definition[0] as string };
                if (isString(definition[2])) result.example = definition[2];
                return result;
            })
    }));

const parseExamples = (value: unknown): string[] => getArray(getArray(value)[0])
    .map(example => getArray(example)[0])
    .filter(isString)
    .map(example => stripTags(example));

const hasValidTranslationSegments = (body: unknown[]): boolean => {
    const segments = body[0];
    return Array.isArray(segments)
        && segments.length > 0
        && segments.every(segment => Array.isArray(segment))
        && segments.some(segment => typeof segment[0] === 'string');
};

const resolveLanguage = (language: string | undefined, fallback: string): string => {
    if (!language) return fallback;
    const code = getCode(language);
    if (!code) throw new TranslateError(`The language '${language}' is not supported`, 400);
    return code;
};

const parseResponse = (body: unknown[]): TranslationResult => {
    const segments = getArray(body[0]);
    const detectedLanguage = typeof body[2] === 'string' ? body[2] : '';
    const correction = getArray(body[7]);
    const suggestedLanguages = getArray(getArray(body[8])[0]);
    const suggestedLanguage = suggestedLanguages[0];
    const result: TranslationResult = {
        text: segments
            .map(segment => getArray(segment)[0])
            .filter((value): value is string => typeof value === 'string')
            .join(''),
        from: {
            language: { iso: detectedLanguage },
            text: { value: '' }
        }
    };

    // The romanization segment has no translated text and comes after the sentence segments
    const romanization = getArray(segments.find(segment => !isString(getArray(segment)[0])));
    const pronunciation = getText(romanization[2]);
    const sourcePronunciation = getText(romanization[3]);
    if (pronunciation) result.pronunciation = pronunciation;
    if (sourcePronunciation) result.from.pronunciation = sourcePronunciation;

    const dictionary = parseDictionary(body[1]);
    const definitions = parseDefinitions(body[12]);
    const examples = parseExamples(body[13]);
    if (dictionary.length > 0) result.dictionary = dictionary;
    if (definitions.length > 0) result.definitions = definitions;
    if (examples.length > 0) result.examples = examples;

    if (typeof suggestedLanguage === 'string' && detectedLanguage !== suggestedLanguage) {
        result.from.language.didYouMean = suggestedLanguage;
    }

    if (typeof correction[0] === 'string') {
        result.from.text.value = correction[0]
            .replaceAll('<b><i>', '[')
            .replaceAll('</i></b>', ']');
        if (correction[5] === true) result.from.text.autoCorrected = true;
        else result.from.text.didYouMean = true;
    }

    return result;
};

export async function translate(text: string): Promise<TranslationResult>;
export async function translate(text: string, options: TranslateOptions & { raw: true }): Promise<unknown>;
export async function translate(text: string, options: TranslateOptions & { raw?: false }): Promise<TranslationResult>;
export async function translate(text: string, options: TranslateOptions): Promise<unknown>;
/**
 * Translates text using Google Translate.
 *
 * @param text - The text to translate
 * @param options - Translation settings, including source, target, and label languages, regional domain, client, abort signal, and raw response mode
 * @returns The structured translation result, or the unprocessed response when `options.raw` is `true`
 * @throws `TranslateError` if a language is unsupported, the request fails, Google Translate returns an unsuccessful status, or the response has an invalid format
 */
export async function translate(text: string, options: TranslateOptions = {}): Promise<unknown> {
    const from = resolveLanguage(options.from, 'auto');
    const to = resolveLanguage(options.to, 'en');
    if (to === 'auto') {
        throw new TranslateError('The target language cannot be automatic', 400);
    }

    const hl = resolveLanguage(options.hl, to);
    const tld = validateGoogleTld(options.tld);
    const parameters = new URLSearchParams({
        client: options.client ?? 'gtx',
        sl: from,
        tl: to,
        hl,
        ie: 'UTF-8',
        oe: 'UTF-8',
        otf: '1',
        ssel: '0',
        tsel: '0',
        kc: '7'
    });

    for (const parameter of ['at', 'bd', 'ex', 'ld', 'md', 'qca', 'rw', 'rm', 'ss', 't']) {
        parameters.append('dt', parameter);
    }

    const url = new URL(`https://translate.google.${tld}/translate_a/single`);
    url.search = parameters.toString();

    // The text goes in the body: Google rejects long query strings and body-less POSTs
    let response: Response;
    try {
        response = await fetch(url, {
            method: 'POST',
            headers: {
                accept: 'application/json, text/plain, */*',
                'x-requested-with': 'XMLHttpRequest'
            },
            body: new URLSearchParams({ q: text }),
            signal: options.signal ?? null
        });
    } catch (error) {
        if (options.signal?.aborted) throw options.signal.reason;
        throw new TranslateError('Unable to reach Google Translate', 'BAD_NETWORK', { cause: error });
    }

    if (!response.ok) {
        throw new TranslateError(`Google Translate returned HTTP ${response.status}`, 'BAD_RESPONSE');
    }

    let body: unknown;
    try {
        body = await response.json();
    } catch (error) {
        if (options.signal?.aborted) throw options.signal.reason;
        throw new TranslateError('Google Translate returned invalid JSON', 'BAD_RESPONSE', { cause: error });
    }
    if (options.raw) return body;
    if (!Array.isArray(body) || !hasValidTranslationSegments(body)) {
        throw new TranslateError('Google Translate returned an invalid response', 'BAD_RESPONSE');
    }

    return parseResponse(body);
}

export { getCode, isSupported, langs } from './util/language.js';
export { TranslateError, type TranslateErrorCode } from './errors.js';
