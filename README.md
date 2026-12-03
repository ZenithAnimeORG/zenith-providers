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

> **Runtime status:** Zenith currently keeps provider installation and execution disabled until native isolated workers and the host capability broker are available. The catalog is distributable, but its `.zpk` packages are not currently executable by Zenith.App. Catalog SHA-256 checksums detect content mismatches only and do not authenticate publishers.

---

## Included Providers

| Provider          | Type                     | Capabilities                |
|-------------------|--------------------------|-----------------------------|
| **AniLibria**     | Media Source             | `MEDIA_SOURCE`, `TRACKER`   |
| **AnimeGo**       | Media Source             | `MEDIA_SOURCE`              |
| **AnimeSkip**     | Timecodes                | `SKIP_TIMINGS`              |
| **AniSkip**       | Timecodes                | `SKIP_TIMINGS`              |
| **Anitype**       | Media Source             | `MEDIA_SOURCE`              |
| **HDRezka**       | Media Source             | `MEDIA_SOURCE`              |
| **Kodik**         | Media Source             | `MEDIA_SOURCE`              |
| **Lift**          | Media Source & Subtitles | `MEDIA_SOURCE`, `SUBTITLES` |
| **Nyaa**          | Torrent Tracker          | `TORRENT_SOURCE`            |
| **OpenSubtitles** | Subtitles                | `SUBTITLES`                 |
| **RuTor**         | Torrent Tracker          | `TORRENT_SOURCE`            |
| **RuTracker**     | Torrent Tracker          | `TORRENT_SOURCE`            |
| **TheIntroDb**    | Timecodes                | `SKIP_TIMINGS`              |
| **YummyAnime**    | Media Source             | `MEDIA_SOURCE`              |

---

## Packaging & Building

The providers compile against the separately maintained SDK. For a reproducible local build, publish the CI-pinned SDK revision to Maven Local first:

```bash
git -C ../zenith-provider-sdk checkout 31352b446253ce2aaa657f5cfe5b3f176d66b572
./gradlew -p ../zenith-provider-sdk publishToMavenLocal
```

Update the pinned revision in this repository's workflow when deliberately adopting a newer SDK contract.

To package all provider `.zpk` bundles and build the repository `index.json`:
```bash
./gradlew check assembleAllZpk generateRepoIndex
```
The output files will be generated in `build/distributions/`.

---

## Contributing

To create a new provider, use the official starter template:
[ZenithAnimeSDK template](https://github.com/ineedmypills/ZenithAnimeSDK/tree/main/template)

---

## License

MIT License. See [LICENSE](LICENSE) for details.
