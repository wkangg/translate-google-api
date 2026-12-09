import { afterEach, describe, expect, mock, test } from 'bun:test';

import { translate, TranslateError } from '../index.js';

const originalFetch = globalThis.fetch;
const responseBody = [
    [['Bonjour', 'Hello', null, null, 1]],
    null,
    'en',
    null,
    null,
    null,
    null,
    ['<b><i>Hello</i></b>', null, null, null, null, true],
    [['fr']]
];

const installFetch = (translationResponse: Response) => {
    const fetchMock = mock((input: string | URL | Request, init?: RequestInit) => {
        void input;
        void init;
        return Promise.resolve(translationResponse);
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    return fetchMock;
};

const getRejection = async (promise: Promise<unknown>): Promise<unknown> => {
    try {
        await promise;
    } catch (error) {
        return error;
    }
    throw new Error('Expected promise to reject');
};

afterEach(() => {
    globalThis.fetch = originalFetch;
});

describe('translate', () => {
    test('rejects unsupported Google TLDs before making a request', async () => {
        const fetchMock = mock(() => Promise.resolve(new Response()));
        globalThis.fetch = fetchMock as unknown as typeof fetch;

        const error = await getRejection(translate('Hello', { tld: 'attacker.example' }));
        expect(error).toEqual(
            expect.objectContaining({ code: 400, name: 'TranslateError' })
        );
        expect(fetchMock).not.toHaveBeenCalled();
    });

    test('translates text and parses correction metadata', async () => {
        const fetchMock = installFetch(Response.json(responseBody));
        const options = { from: 'English', to: 'French', tld: 'ca' };

        const result = await translate('Hello', options);

        expect(result).toEqual({
            text: 'Bonjour',
            from: {
                language: { iso: 'en', didYouMean: 'fr' },
                text: { value: '[Hello]', autoCorrected: true }
            }
        });
        expect(options).toEqual({ from: 'English', to: 'French', tld: 'ca' });

        const request = fetchMock.mock.calls
            .map(([input]) => new URL(input instanceof Request ? input.url : input))
            .find(url => url.pathname.endsWith('/translate_a/single'));
        expect(request?.hostname).toBe('translate.google.ca');
        expect(request?.searchParams.get('sl')).toBe('en');
        expect(request?.searchParams.get('tl')).toBe('fr');
        expect(request?.searchParams.has('q')).toBe(false);
        expect(request?.searchParams.has('tk')).toBe(false);
        expect(request?.searchParams.getAll('dt')).toHaveLength(10);
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    test('returns the untouched response in raw mode', async () => {
        const raw = { arbitrary: ['response'] };
        installFetch(Response.json(raw));

        const result = await translate('Hello', { raw: true });
        expect(result).toEqual(raw);
    });

    test('rejects unsupported languages before making a request', async () => {
        const fetchMock = mock(() => Promise.resolve(new Response()));
        globalThis.fetch = fetchMock as unknown as typeof fetch;

        const error = await getRejection(translate('nuqneH', { to: 'Klingon' }));
        expect(error).toEqual(
            expect.objectContaining({ code: 400, name: 'TranslateError' })
        );
        expect(fetchMock).not.toHaveBeenCalled();
    });

    test('reports HTTP failures with a typed error and cancels the body', async () => {
        let wasCancelled = false;
        const body = new ReadableStream({
            cancel: () => {
                wasCancelled = true;
            }
        });
        installFetch(new Response(body, { status: 503 }));

        const error = await getRejection(translate('Hello'));
        expect(error).toEqual(
            expect.objectContaining({ code: 'BAD_RESPONSE', name: 'TranslateError' })
        );
        expect(wasCancelled).toBe(true);
    });

    test('reports JSON decoding failures with a typed error', async () => {
        installFetch(new Response('{', { headers: { 'content-type': 'application/json' } }));

        const error = await getRejection(translate('Hello'));
        expect(error).toEqual(
            expect.objectContaining({ code: 'BAD_RESPONSE', name: 'TranslateError' })
        );
    });

    test('rejects responses without translation segments', async () => {
        installFetch(Response.json([[]]));

        const error = await getRejection(translate('Hello'));
        expect(error).toEqual(
            expect.objectContaining({ code: 'BAD_RESPONSE', name: 'TranslateError' })
        );
    });

    test('reports network failures with a typed error', async () => {
        globalThis.fetch = mock(() => Promise.reject(new Error('offline'))) as unknown as typeof fetch;

        try {
            await translate('Hello');
            throw new Error('Expected translate to reject');
        } catch (error) {
            expect(error).toBeInstanceOf(TranslateError);
            expect((error as TranslateError).code).toBe('BAD_NETWORK');
        }
    });

    test('uses default options when none are provided', async () => {
        const fetchMock = installFetch(Response.json(responseBody));

        await translate('Hello');

        const request = fetchMock.mock.calls
            .map(([input]) => new URL(input instanceof Request ? input.url : input))
            .find(url => url.pathname.endsWith('/translate_a/single'));
        expect(request?.hostname).toBe('translate.googleapis.com');
        expect(request?.searchParams.get('sl')).toBe('auto');
        expect(request?.searchParams.get('tl')).toBe('en');
        expect(request?.searchParams.get('hl')).toBe('en');
        expect(request?.searchParams.get('client')).toBe('gtx');
    });

    test('forwards a custom client option', async () => {
        const fetchMock = installFetch(Response.json(responseBody));

        await translate('Hello', { client: 'te' });

        const request = fetchMock.mock.calls
            .map(([input]) => new URL(input instanceof Request ? input.url : input))
            .find(url => url.pathname.endsWith('/translate_a/single'));
        expect(request?.searchParams.get('client')).toBe('te');
    });

    test('rejects unsupported source languages before making a request', async () => {
        const fetchMock = mock(() => Promise.resolve(new Response()));
        globalThis.fetch = fetchMock as unknown as typeof fetch;

        const error = await getRejection(translate('Hello', { from: 'Klingon' }));
        expect(error).toEqual(
            expect.objectContaining({ code: 400, name: 'TranslateError' })
        );
        expect(fetchMock).not.toHaveBeenCalled();
    });

    test('omits optional correction fields when there is no suggestion', async () => {
        const body = [
            [['Bonjour']],
            null,
            'fr',
            null,
            null,
            null,
            null,
            null,
            [['fr']]
        ];
        installFetch(Response.json(body));

        const result = await translate('Bonjour', { to: 'French' });

        expect(result).toEqual({
            text: 'Bonjour',
            from: {
                language: { iso: 'fr' },
                text: { value: '' }
            }
        });
    });

    test('flags a spelling suggestion that was not auto-corrected', async () => {
        const body = [
            [['Hello']],
            null,
            'en',
            null,
            null,
            null,
            null,
            ['<b><i>Hello</i></b>', null, null, null, null, false],
            [['en']]
        ];
        installFetch(Response.json(body));

        const result = await translate('Helo');

        expect(result.from.text).toEqual({ value: '[Hello]', didYouMean: true });
    });

    test('throws a typed error when the parsed response is not an array', async () => {
        installFetch(Response.json({ unexpected: true }));

        const error = await getRejection(translate('Hello'));
        expect(error).toEqual(
            expect.objectContaining({ code: 'BAD_RESPONSE', name: 'TranslateError' })
        );
    });

    test('sends the text in a form-encoded body so long input is not limited by URL length', async () => {
        const fetchMock = installFetch(Response.json(responseBody));
        const text = '你好世界。'.repeat(2000);

        await translate(text);

        const init = fetchMock.mock.calls[0]?.[1];
        expect(init?.method).toBe('POST');
        expect(init?.body).toBeInstanceOf(URLSearchParams);
        expect((init?.body as URLSearchParams).get('q')).toBe(text);
    });

    test('rejects an automatic target language before making a request', async () => {
        const fetchMock = mock(() => Promise.resolve(new Response()));
        globalThis.fetch = fetchMock as unknown as typeof fetch;

        const error = await getRejection(translate('Hello', { to: 'auto' }));
        expect(error).toEqual(
            expect.objectContaining({ code: 400, name: 'TranslateError' })
        );
        expect(fetchMock).not.toHaveBeenCalled();
    });

    test('passes the abort signal through and rethrows the abort reason', async () => {
        const controller = new AbortController();
        const reason = new DOMException('Timed out', 'TimeoutError');
        const fetchMock = mock((_input: string | URL | Request, init?: RequestInit) => {
            expect(init?.signal).toBe(controller.signal);
            controller.abort(reason);
            return Promise.reject(new DOMException('The operation was aborted.', 'AbortError'));
        });
        globalThis.fetch = fetchMock as unknown as typeof fetch;

        const error = await getRejection(translate('Hello', { signal: controller.signal }));
        expect(error).toBe(reason);
    });

    test('returns the raw response even when the body is malformed', async () => {
        const malformed = { unexpected: true };
        installFetch(Response.json(malformed));

        const result = await translate('Hello', { raw: true });
        expect(result).toEqual(malformed);
    });

    test('joins sentence segments and skips the transliteration segment', async () => {
        const body = [
            [
                ['Hello. ', '你好。', null, null, 10],
                ['World.', '世界。', null, null, 10],
                [],
                [null, null, null, 'Nǐ hǎo. Shìjiè.']
            ],
            null,
            'zh-CN'
        ];
        installFetch(Response.json(body));

        const result = await translate('你好。世界。');

        expect(result.text).toBe('Hello. World.');
        expect(result.from.language.iso).toBe('zh-CN');
        expect(result.pronunciation).toBeUndefined();
        expect(result.from.pronunciation).toBe('Nǐ hǎo. Shìjiè.');
    });

    test('rethrows the abort reason when the signal aborts while reading the body', async () => {
        const controller = new AbortController();
        const reason = new DOMException('Timed out', 'TimeoutError');
        const response = {
            ok: true,
            json: () => {
                controller.abort(reason);
                return Promise.reject(new DOMException('The operation was aborted.', 'AbortError'));
            }
        } as unknown as Response;
        installFetch(response);

        const error = await getRejection(translate('Hello', { signal: controller.signal }));
        expect(error).toBe(reason);
    });

    test('accepts multi-part TLDs regardless of case', async () => {
        const fetchMock = installFetch(Response.json(responseBody));

        await translate('Hello', { tld: 'CO.UK' });

        const [input] = fetchMock.mock.calls[0]!;
        expect(new URL(input instanceof Request ? input.url : input).hostname).toBe('translate.google.co.uk');
    });

    test('parses romanizations, dictionary entries, definitions, and examples', async () => {
        const body = [
            [['រាំ', 'dance', null, null, 3], [null, null, 'roam', 'dans']],
            [
                ['verb', ['រាម'], [['រាម', ['dance'], null, 0.08]], 'dance', 2],
                ['noun', ['ការរាម'], [['ការរាម', ['dance']]], 'dance', 1]
            ],
            'en',
            null, null, null, null, null, null, null, null, null,
            [['verb', [
                ['move rhythmically to music.', 'id.1', 'they danced'],
                ['move in a quick and lively way.', 'id.2']
            ], 'dance', 2]],
            [[['she met her husband at a <b>dance</b>', null, null, null, null, 'id.3']]]
        ];
        const fetchMock = installFetch(Response.json(body));

        const result = await translate('dance', { to: 'km', hl: 'English' });

        expect(result).toEqual({
            text: 'រាំ',
            pronunciation: 'roam',
            dictionary: [
                { partOfSpeech: 'verb', baseForm: 'dance', entries: [{ word: 'រាម', reverseTranslations: ['dance'], score: 0.08 }] },
                { partOfSpeech: 'noun', baseForm: 'dance', entries: [{ word: 'ការរាម', reverseTranslations: ['dance'] }] }
            ],
            definitions: [{
                partOfSpeech: 'verb',
                baseForm: 'dance',
                definitions: [
                    { text: 'move rhythmically to music.', example: 'they danced' },
                    { text: 'move in a quick and lively way.' }
                ]
            }],
            examples: ['she met her husband at a dance'],
            from: {
                pronunciation: 'dans',
                language: { iso: 'en' },
                text: { value: '' }
            }
        });

        const [input] = fetchMock.mock.calls[0]!;
        const url = new URL(input instanceof Request ? input.url : input);
        expect(url.searchParams.get('tl')).toBe('km');
        expect(url.searchParams.get('hl')).toBe('en');
    });

    test('rejects an unsupported label language before making a request', async () => {
        const fetchMock = mock(() => Promise.resolve(new Response()));
        globalThis.fetch = fetchMock as unknown as typeof fetch;

        const error = await getRejection(translate('Hello', { hl: 'Klingon' }));
        expect(error).toEqual(
            expect.objectContaining({ code: 400, name: 'TranslateError' })
        );
        expect(fetchMock).not.toHaveBeenCalled();
    });

    test('omits dictionary data that is empty or malformed', async () => {
        const body = [
            [['Bonjour', 'Hello'], [null, null, '', '']],
            [[null], ['verb', null, [[1], ['', ['x']]]], ['noun', null, null]],
            'en',
            null, null, null, null, null, null, null, null, null,
            [['verb', null], ['noun', [[null], ['', 'id', 'example']]]],
            [[null, [42], ['<b></b>']]]
        ];
        installFetch(Response.json(body));

        const result = await translate('Hello', { to: 'fr' });

        expect(result).toEqual({
            text: 'Bonjour',
            from: { language: { iso: 'en' }, text: { value: '' } }
        });
    });

    test('defaults the label language to the target language', async () => {
        const fetchMock = installFetch(Response.json(responseBody));

        await translate('Hello', { to: 'fr' });

        const [input] = fetchMock.mock.calls[0]!;
        expect(new URL(input instanceof Request ? input.url : input).searchParams.get('hl')).toBe('fr');
    });

    test('rejects an automatic label language before making a request', async () => {
        const fetchMock = mock(() => Promise.resolve(new Response()));
        globalThis.fetch = fetchMock as unknown as typeof fetch;

        const error = await getRejection(translate('Hello', { hl: 'auto' }));
        expect(error).toEqual(
            expect.objectContaining({ code: 400, name: 'TranslateError' })
        );
        expect(fetchMock).not.toHaveBeenCalled();
    });

    test('uses the regional Google domain when a TLD is given, including com', async () => {
        const fetchMock = installFetch(Response.json(responseBody));

        await translate('Hello', { tld: 'com' });

        const [input] = fetchMock.mock.calls[0]!;
        expect(new URL(input instanceof Request ? input.url : input).hostname).toBe('translate.google.com');
    });

    test('sends only CORS-safelisted headers so browsers skip the preflight', async () => {
        const fetchMock = installFetch(Response.json(responseBody));

        await translate('Hello');

        const init = fetchMock.mock.calls[0]?.[1];
        const headers = new Headers(init?.headers);
        expect(Object.fromEntries(headers)).toEqual({ accept: 'application/json, text/plain, */*' });
        expect(init?.method).toBe('POST');
        // URLSearchParams bodies are sent as application/x-www-form-urlencoded, a safelisted content type
        expect(init?.body).toBeInstanceOf(URLSearchParams);
        expect(init?.credentials).toBeUndefined();
    });
});
