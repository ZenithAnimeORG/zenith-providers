package com.pilldev.zenith.providers.builtin.provider

import com.fleeksoft.ksoup.Ksoup
import com.pilldev.zenith.domain.model.toProviderMirrorSpec
import com.pilldev.zenith.provider.BaseZenithProvider
import com.pilldev.zenith.provider.MediaSourceProvider
import com.pilldev.zenith.provider.PosterSourceProvider
import com.pilldev.zenith.provider.context.ProviderContext
import com.pilldev.zenith.provider.matcher.AnimeTitleMatcher
import com.pilldev.zenith.provider.model.BuiltInProviders
import com.pilldev.zenith.provider.model.MediaRef
import com.pilldev.zenith.provider.model.ProviderCapability
import com.pilldev.zenith.provider.model.ProviderEpisode
import com.pilldev.zenith.provider.model.ProviderMediaStream
import com.pilldev.zenith.provider.model.PluginManifest
import com.pilldev.zenith.provider.model.ProviderResult
import com.pilldev.zenith.provider.model.ProviderSettingSpec
import com.pilldev.zenith.provider.model.ProviderTestResult
import com.pilldev.zenith.provider.model.ProviderVideoSource
import com.pilldev.zenith.provider.model.measureTest
import com.pilldev.zenith.provider.net.UrlNormalizer
import com.pilldev.zenith.providers.builtin.api.HdRezkaApi
import com.pilldev.zenith.providers.builtin.mapper.toProviderVideoSource
import com.pilldev.zenith.providers.builtin.parser.HdRezkaDecoder
import com.pilldev.zenith.providers.builtin.parser.HdRezkaParser

public open class HdRezkaProvider(
    private var hdRezkaParser: HdRezkaParser? = null,
    private val manifestOverride: PluginManifest? = null,
) : BaseZenithProvider(),
    MediaSourceProvider,
    PosterSourceProvider {

    constructor() : this(null)

    private fun ensureParser(): HdRezkaParser {
        val existing = hdRezkaParser
        if (existing != null) return existing
        val ctx = providerContext
        val client = ctx.httpClient
        val api = HdRezkaApi(client, ctx)
        val parser = HdRezkaParser(api)
        hdRezkaParser = parser
        return parser
    }
    override val manifest: PluginManifest =
        manifestOverride ?: PluginManifest(
            id = BuiltInProviders.HDREZKA,
            name = "HDRezka",
            version = "0.1.0",
            capabilities = setOf(ProviderCapability.MEDIA_SOURCE, ProviderCapability.POSTER_SOURCE),
            description = "Качественный стриминг с популярными озвучками",
            pros = listOf("Высокое качество видео (1080p / 4K)"),
            cons = listOf("На большинстве зеркал требуется авторизация или подписка"),
            settingsSchema =
                listOf(
                    ProviderSettingSpec(
                        key = "mirror",
                        label = "Зеркало HDRezka",
                        defaultValue = "hdrezka.me",
                        description = "Домен или IP-адрес рабочего зеркала",
                    ),
                ),
            mirrors = com.pilldev.zenith.domain.model.StandardMirrors.HDREZKA
                .map { it.toProviderMirrorSpec() },
        )

    override suspend fun test(context: ProviderContext): ProviderTestResult =
        measureTest {
            val mirror = effectiveMirror().ifBlank { context.getSetting("mirror") ?: "hdrezka.me" }
            val html = ensureParser().hdRezkaApi.search("Horimiya")
            if (html.isNotBlank()) {
                "Зеркало $mirror отвечает нормально"
            } else {
                error("Пустой ответ от зеркала $mirror")
            }
        }

    override suspend fun getSources(mediaRef: MediaRef): ProviderResult<List<ProviderVideoSource>> =
        ProviderResult.of {
            val result =
                ensureParser().getSources(
                    mediaRef.requireNumericId(),
                    mediaRef.primaryTitle(),
                    mediaRef.alternateTitle(),
                )
            result.sources.map { it.toProviderVideoSource() }
        }

    override suspend fun getPoster(mediaRef: MediaRef): ProviderResult<String?> =
        ProviderResult.of {
            val cleanName = AnimeTitleMatcher.cleanForSearch(mediaRef.primaryTitle())
            val html = ensureParser().hdRezkaApi.search(cleanName)
            val doc = Ksoup.parse(html)
            val img = doc.select(".b-content__inline_item img").firstOrNull()
                ?: doc.select(".b-sidecover img").firstOrNull()
            val src = img?.attr("src")?.takeIf { it.isNotBlank() } ?: img?.attr("data-src")
            src?.let { UrlNormalizer.resolve(it) }
        }

    override suspend fun resolveStream(
        episode: ProviderEpisode,
    ): ProviderResult<List<ProviderMediaStream>> =
        ProviderResult.of {
            val stream = ensureParser().resolve(episode.url) ?: error("HDRezka resolve failed")
            if (stream.qualities.isNotEmpty()) {
                stream.qualities
                    .filter { !HdRezkaDecoder.isPremiumQuality(it.key) }
                    .map { (q, u) ->
                        ProviderMediaStream(
                            url = u,
                            quality = q,
                            isHls = u.contains(".m3u8"),
                        )
                    }.sortedByDescending { HdRezkaDecoder.getQualityWeight(it.quality ?: "") }
            } else {
                listOf(
                    ProviderMediaStream(
                        url = stream.url,
                        quality = stream.resolution,
                        isHls = stream.url.contains(".m3u8"),
                    ),
                )
            }
        }
}

public class HdRezkaProviderFactory : com.pilldev.zenith.provider.ZenithProviderFactory {
    override fun create(manifest: com.pilldev.zenith.provider.model.PluginManifest): com.pilldev.zenith.provider.ZenithProvider =
        HdRezkaProvider(manifestOverride = manifest)
}
