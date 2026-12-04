# Bundled Preview Font (`server/assets/fonts`)

- **File**: `NotoSansSC-Subset.otf` (~2.0 MB)
- **Source**: [notofonts/noto-cjk](https://github.com/notofonts/noto-cjk) (`Sans/SubsetOTF/SC/NotoSansSC-Regular.otf`)
- **License**: SIL Open Font License 1.1 (`OFL.txt`, no Reserved Font Name)
- **Coverage**: 9,071 codepoints — Basic Latin, Latin-1 Supplement, Latin Extended-A, General Punctuation, Currency, Arrows, Mathematical/Geometric/Misc Symbols, CJK Symbols & Punctuation, Fullwidth Forms, all 6,763 GB2312 Simplified Chinese characters, and common Traditional Chinese UI/architecture characters.
- **Purpose**: Ensures `@resvg/resvg-js` renders both Latin and CJK text deterministically with `loadSystemFonts: false` inside minimal container images (`oven/bun:1.4.5-slim`) that ship without system fonts.
