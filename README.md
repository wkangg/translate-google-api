# @william5553/translate-google-api

A dependency-free, fully typed client for the same translation endpoint used by
[Google Translate](https://translate.google.com/). It supports automatic language detection,
spelling corrections, romanizations, dictionary lookups, custom Google domains, and raw responses.

> This is an unofficial client. For applications that require a supported service-level
> agreement, use the official Google Cloud Translation API.

## Requirements

- Node.js 22 or newer, Bun, a modern browser, or another runtime with the Fetch API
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

## Errors

`translate()` rejects with a `TranslateError` when an input is unsupported or the request fails.
Its `code` is:

- `400`: an unsupported language or Google domain, checked before any request is sent.
- `'BAD_NETWORK'`: Google Translate could not be reached. The original error is in `cause`.
- `'BAD_RESPONSE'`: Google returned an HTTP error (for example when rate limited), invalid JSON,
  or a response that could not be parsed.

If `options.signal` aborts, `translate()` rejects with the signal's reason instead, which is not a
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
