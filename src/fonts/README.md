Small cuts of Anek Latin and Anek Devanagari by Ek Type (SIL Open Font License 1.1, https://openfontlicense.org), taken from the Google Fonts files.

| File | Letters | Weight | Width |
|---|---|---|---|
| `anek-latin.woff2` | ASCII and `× ’ ‘ “ ” … – — − • ° ·` | 400 to 800 | 80 to 125 |
| `anek-rupee.woff2` | `₹` | 400 to 800 | 80 to 125 |
| `anek-hindi-headline.woff2` | the landing page headline only | 400 to 800 | normal |

Any other letter, such as é or Hindi in a chat, comes from the full Google files, which load only when such a letter is on the page.
To make them again, run `python scripts/fonts.py <Anek Latin latin file> <Anek Latin latin-ext file> <Anek Devanagari file>` with `fonttools` and `brotli` installed.
