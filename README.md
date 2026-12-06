# Zenith Providers Repository

Official community media provider repository and distribution catalog for the [Zenith](https://github.com/ZenithAnimeORG) application ecosystem.

---

## Catalog URL

To add this repository to Zenith:
1. Open **Zenith** -> **Settings** -> **Extensions & Providers** (or follow the Onboarding wizard).
2. Add repository:
   ```
   https://zenithanimeorg.github.io/zenith-providers/index.json
   ```
   Or open via deep link on your device:
   ```
   zenith://repo/add?url=https%3A%2F%2Fzenithanimeorg.github.io%2Fzenith-providers%2Findex.json
   ```

---

## Included Providers

| Provider | Role | Capabilities |
|---|---|---|
| **Shikimori** | Anime Metadata & Tracker | `CATALOG`, `TRACKER`, `POSTER_SOURCE` |
| **AniList** | Anime Metadata & Tracker | `CATALOG`, `TRACKER`, `POSTER_SOURCE` |
| **YummyAnime** | Anime Metadata & Media Source | `CATALOG`, `MEDIA_SOURCE`, `POSTER_SOURCE` |
| **AnimeGO** | Anime Catalog & Media Source | `CATALOG`, `MEDIA_SOURCE`, `POSTER_SOURCE` |
| **AniLibria** | Anime Catalog, Streaming & Torrents | `CATALOG`, `MEDIA_SOURCE`, `TORRENT_SOURCE`, `POSTER_SOURCE` |
| **Kodik** | Video Balancer & Extractor | `MEDIA_SOURCE`, `STREAM_EXTRACTOR`, `POSTER_SOURCE` |
| **HDRezka** | Media Source | `MEDIA_SOURCE`, `POSTER_SOURCE` |
| **Lift** | Media Source & Subtitles | `MEDIA_SOURCE`, `SUBTITLES`, `POSTER_SOURCE` |
| **Anitype** | Media Source & Skip Timings | `MEDIA_SOURCE`, `SKIP_TIMINGS` |
| **Nyaa** | Torrent Tracker | `TORRENT_SOURCE` |
| **RuTor** | Torrent Tracker | `TORRENT_SOURCE` |
| **RuTracker** | Torrent Tracker | `TORRENT_SOURCE` |
| **OpenSubtitles** | Subtitles | `SUBTITLES` |
| **AniSkip** | Skip Timings | `SKIP_TIMINGS` |
| **AnimeSkip** | Skip Timings | `SKIP_TIMINGS` |
| **TheIntroDB** | Skip Timings | `SKIP_TIMINGS` |
| **Anixart** | Watchlist Importer | `IMPORT` |
| **Zenith Balancer** | Translation Normalizer & Studio Logos | `BALANCER` |

---

## Building, Testing & Packaging

All providers are authored in TypeScript and bundled for QuickJS into portable `.zpk` archives.

```bash
npm ci
npm run typecheck
npm test
npm run package
npm run verify
npm run index
```

Or run the full CI pipeline in one command:
```bash
npm run ci
```

To run live network smoke checks against real upstream mirrors and APIs (not executed in CI):
```bash
npm run smoke
```

The packaged `.zpk` archives and `index.json` are generated in `build/distributions/`.

---

## License

MIT License. See [LICENSE](LICENSE) for details.
