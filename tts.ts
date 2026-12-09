import { getCode } from './util/language.js';
import { TranslateError } from './errors.js';
import { splitText } from './util/split.js';
import { validateGoogleTld } from './util/tld.js';

export interface TtsUrlOptions {
    /** Language to speak, as a name (`Khmer`) or code (`km`) */
    lang: string;
    /** Speaks slowly, like the turtle button on Google Translate */
    slow?: boolean;
    /**
     * Google domain suffix, such as `ca`, to send the request to `translate.google.<tld>`.
     * When omitted, requests go to `translate.googleapis.com`
     */
    tld?: string;
}

export interface TtsOptions extends TtsUrlOptions {
    /** Aborts the requests, e.g. `AbortSignal.timeout(10000)` */
    signal?: AbortSignal;
}

/**
 * Builds Google Translate text-to-speech URLs, one per chunk of at most 200 characters.
 * Each URL returns `audio/mpeg`. Google returns HTTP 404 when the request has a `Referer` header and sends no CORS headers,
 * so browsers must play the URLs through `<audio>` elements, in order, on a page with `<meta name="referrer" content="no-referrer">`
 *
 * @param text - The text to speak. Longer text is split at sentence punctuation, then clause punctuation, then whitespace, then word or grapheme boundaries
 * @param options - Language, speed, and regional domain
 * @returns The URLs in playback order, or an empty array when the text is blank
 * @throws `TranslateError` if the language or TLD is unsupported
 */
export const ttsUrls = (text: string, options: TtsUrlOptions): string[] => {
    const lang = getCode(options.lang);
    if (!lang || lang === 'auto') {
        throw new TranslateError(`The language '${options.lang}' is not supported`, 400);
    }
    const host = options.tld === undefined ? 'translate.googleapis.com' : `translate.google.${validateGoogleTld(options.tld)}`;

    return splitText(text).map(chunk => {
        const parameters = new URLSearchParams({ ie: 'UTF-8', tl: lang, client: 'tw-ob', q: chunk });
        if (options.slow) parameters.set('ttsspeed', '0.24');
        return `https://${host}/translate_tts?${parameters.toString()}`;
    });
};

/**
 * Downloads Google Translate text-to-speech audio. For Node.js and Bun: browsers cannot read the response, so use `ttsUrls` there.
 *
 * @param text - The text to speak. Longer text is fetched in chunks of at most 200 characters
 * @param options - Language, speed, regional domain, and abort signal
 * @returns MP3 audio for the whole text (the chunks' MP3 frames, concatenated), empty when the text is blank
 * @throws `TranslateError` if the language or TLD is unsupported, a request fails, or Google Translate returns an unsuccessful status or a non-audio response
 */
export const tts = async (text: string, options: TtsOptions): Promise<Uint8Array> => {
    const parts: Uint8Array[] = [];
    for (const url of ttsUrls(text, options)) {
        let response: Response;
        try {
            response = await fetch(url, { referrerPolicy: 'no-referrer', signal: options.signal ?? null });
        } catch (error) {
            if (options.signal?.aborted) throw options.signal.reason;
            throw new TranslateError('Unable to reach Google Translate', 'BAD_NETWORK', { cause: error });
        }

        const isAudio = response.headers.get('content-type')?.startsWith('audio/') ?? false;
        if (!isAudio || !response.ok) {
            // Release the connection: Node.js keeps an unread body's connection open until garbage collection
            try {
                await response.body?.cancel();
            } catch {
                // The BAD_RESPONSE error below matters more than a failed cancel
            }
            throw new TranslateError(
                response.ok ? 'Google Translate returned a non-audio response' : `Google Translate returned HTTP ${response.status}`,
                'BAD_RESPONSE'
            );
        }

        try {
            parts.push(new Uint8Array(await response.arrayBuffer()));
        } catch (error) {
            if (options.signal?.aborted) throw options.signal.reason;
            throw new TranslateError('Unable to read the Google Translate audio', 'BAD_NETWORK', { cause: error });
        }
    }

    const audio = new Uint8Array(parts.reduce((length, part) => length + part.length, 0));
    let offset = 0;
    for (const part of parts) {
        audio.set(part, offset);
        offset += part.length;
    }
    return audio;
};
