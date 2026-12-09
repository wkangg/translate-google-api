# @william5553/translate-google-api

A dependency-free, fully typed client for the same translation endpoint used by
[Google Translate](https://translate.google.com/). It supports automatic language detection,
spelling corrections, romanizations, dictionary lookups, text-to-speech, custom Google domains,
and raw responses.

> This is an unofficial client. For applications that require a supported service-level
> agreement, use the official Google Cloud Translation API.

## Requirements

- Node.js 22 or newer, Bun, a modern browser, or another runtime with the Fetch API
- Text-to-speech also needs `Intl.Segmenter`, which all of the above have
- ESM

## Install

```shell
npm install @william5553/translate-google-api
```

## Usage

```ts
import { translate } from '@william5553/translate-google-api';

const result = await translate('What time is it?', { to: 'fr' });
console.log(result.text); // Quelle heure est-il ?
```

`translate()` returns:

```ts
interface TranslationResult {
    text: string;
    pronunciation?: string; // romanization or phonetic spelling of the translation
    dictionary?: {
        partOfSpeech: string;
        baseForm?: string; // the word Google looked up, e.g. 'run' for 'ran'
        entries: { word: string; reverseTranslations: string[]; score?: number }[];
    }[];
    definitions?: {
        partOfSpeech: string;
        baseForm?: string;
        definitions: { text: string; example?: string }[];
    }[];
    examples?: string[];
    from: {
        pronunciation?: string; // romanization or phonetic spelling of the source text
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
```

Each optional field is present only when Google returns it. Pronunciations are romanizations for
non-Latin scripts and can be phonetic spellings for English. Dictionary entries, definitions, and
examples are available for single words and short phrases in languages Google has dictionary data for:

```ts
const result = await translate('dance', { to: 'km', hl: 'en' });
result.pronunciation; // 'roam'
result.from.pronunciation; // 'dans'
result.dictionary?.[0];
// { partOfSpeech: 'verb', baseForm: 'dance',
//   entries: [{ word: 'រាម', reverseTranslations: ['dance'], score: 0.082085 }] }
result.definitions?.[0]?.definitions[0];
// { text: 'move rhythmically to music, typically following a set sequence of steps.',
//   example: 'their cheeks were pressed together as they danced' }
```

## API

### `translate(text, options?)`

- `text` (`string`): text to translate.
- `options.from` (`string`, default `auto`): source language name or code.
- `options.to` (`string`, default `en`): target language name or code.
- `options.hl` (`string`, default the target language): language for the part-of-speech labels in
  `dictionary` and `definitions`, such as `en` for `verb` and `noun`.
- `options.tld` (`string`): Google Translate domain suffix, such as `ca`, to send requests to
  `translate.google.<tld>`. When omitted, requests go to `translate.googleapis.com`, which returns
  the same data and also works in browsers.
- `options.client` (`string`, default `gtx`): Google Translate client identifier.
- `options.raw` (`boolean`, default `false`): return Google's response without parsing it.
- `options.signal` (`AbortSignal`): cancels the request. If it aborts, `translate()` rejects
  with the signal's reason, for example `AbortSignal.timeout(5000)`.

Language names and codes are case-insensitive. The package also exports `langs`, `getCode`,
`isSupported`, and `TranslateError`.

```ts
import { getCode, isSupported, langs } from '@william5553/translate-google-api';

getCode('French'); // 'fr'
isSupported('fr'); // true
console.log(langs);
```

## Using in the browser

`translate()` works in browsers, web workers, and PWAs with no extra setup. By default it calls
`translate.googleapis.com`, which allows cross-origin requests, and it sends only CORS-safelisted
headers, so no preflight request is needed.

Setting `tld` sends requests to `translate.google.<tld>` instead. Those domains send no CORS
headers, so browsers block the response and `translate()` rejects with `'BAD_NETWORK'`.
Leave `tld` unset in browser code.

## Text-to-speech

`ttsUrls(text, options)` builds Google Translate text-to-speech URLs. Each URL returns MP3 audio
(`audio/mpeg`). Google accepts at most 200 characters per request, so longer text is split into
several URLs. It splits after sentence punctuation where it can (including the Khmer `។`), then
after commas, then at spaces, then at word boundaries, and never inside a grapheme cluster. Word
boundaries come from `Intl.Segmenter`, so text without spaces, such as Khmer, Thai, or Chinese,
still splits between words.

```ts
import { ttsUrls } from '@william5553/translate-google-api';

const urls = ttsUrls('ខ្ញុំស្រឡាញ់អ្នក', { lang: 'km' });
// ['https://translate.googleapis.com/translate_tts?ie=UTF-8&tl=km&client=tw-ob&q=...']
```

- `options.lang` (required): the language to speak, as a name or code. `auto` is rejected.
- `options.slow` (`boolean`, default `false`): speak slowly, like the turtle button on Google Translate.
- `options.tld` (`string`): send requests to `translate.google.<tld>` instead of
  `translate.googleapis.com`. Text-to-speech doesn't work on `translate.google.cn`.

Blank text returns an empty array. `ttsUrls()` makes no requests. It throws a `TranslateError`
with code `400` for an unsupported language or domain. Google has voices for only some
languages: for the others (for example Abkhaz, `ab`), the URL fails when it is requested, so
`<audio>` fires `error` and `tts()` rejects with `'BAD_RESPONSE'`.

In Node.js and Bun, `tts(text, options)` downloads the audio for you. It fetches every chunk in
order and resolves to one `Uint8Array` of MP3 audio. Google's MP3 responses can be concatenated
directly. It also takes `options.signal`.

```ts
import { writeFile } from 'node:fs/promises';
import { tts } from '@william5553/translate-google-api';

await writeFile('hello.mp3', await tts('Hello, how are you?', { lang: 'en' }));
```

### Playing speech in the browser

The text-to-speech endpoint sends no CORS headers, so browsers can't `fetch()` the audio, and
`tts()` doesn't work there. Instead, play the URLs from `ttsUrls()` with `<audio>` elements, one
after another.

Google returns **404 when the request has a `Referer` header**, so the page must not send one. Add
this to the page's `<head>`, or send the `Referrer-Policy: no-referrer` response header:

```html
<meta name="referrer" content="no-referrer">
```

`<audio>` elements have no `referrerPolicy` attribute of their own, so the page-wide policy is
required. If the PWA has a service worker that fetches these URLs itself, it must pass
`event.request` through unchanged, because a new request made from just the URL can send a `Referer`.
Then play the chunks in order:

```ts
import { ttsUrls } from '@william5553/translate-google-api';

// One element for every chunk: once a tap has started it, mobile browsers let it keep playing
const audio = new Audio();
let interrupt = () => {};

export const speak = async (text: string, lang: string) => {
    // Stop the call that is playing: it resolves and returns
    interrupt();
    // `as boolean`: `interrupt` sets it, which TypeScript can't see here
    let stopped = false as boolean;
    for (const url of ttsUrls(text, { lang })) {
        if (stopped) return;
        audio.src = url;
        await new Promise<void>((resolve, reject) => {
            interrupt = () => {
                stopped = true;
                // Resolving doesn't stop the sound, e.g. when the new call has blank text
                audio.pause();
                resolve();
            };
            audio.onended = () => resolve();
            audio.onerror = () => reject(new Error(`Could not play ${url}`));
            audio.play().catch(reject);
        });
    }
};
```

Call `speak()` from a user gesture, such as a click, because browsers block audio autoplay.

Text-to-speech uses an unofficial, undocumented Google endpoint, so it can change, break, or be
rate-limited without notice. It only works online: every chunk is generated by Google when it is
requested.

## Errors

`translate()` and `tts()` reject with a `TranslateError` when an input is unsupported or a request
fails (`ttsUrls()` throws one for an unsupported input).
Its `code` is:

- `400`: an unsupported language or Google domain, checked before any request is sent.
- `'BAD_NETWORK'`: Google Translate could not be reached. The original error is in `cause`.
- `'BAD_RESPONSE'`: Google returned an HTTP error (for example when rate limited), invalid JSON,
  a response that could not be parsed, or (for `tts()`) a response that isn't audio.

If `options.signal` aborts, `translate()` or `tts()` rejects with the signal's reason instead, which is not a
`TranslateError`. For example, `AbortSignal.timeout()` rejects with a `TimeoutError` `DOMException`.

```ts
import { translate, TranslateError } from '@william5553/translate-google-api';

try {
    await translate('Hello', { to: 'es', signal: AbortSignal.timeout(5000) });
} catch (error) {
    if (error instanceof TranslateError) console.error(error.code, error.message);
    else throw error;
}
```
