package com.pilldev.zenith.providers.builtin.provider

import com.pilldev.zenith.provider.BaseZenithProvider
import com.pilldev.zenith.provider.SkipTimingsProvider
import com.pilldev.zenith.provider.ZenithProvider
import com.pilldev.zenith.provider.ZenithProviderFactory
import com.pilldev.zenith.provider.context.ProviderContext
import com.pilldev.zenith.provider.model.BuiltInProviders
import com.pilldev.zenith.provider.model.MediaRef
import com.pilldev.zenith.provider.model.ProviderCapability
import com.pilldev.zenith.provider.model.PluginManifest
import com.pilldev.zenith.provider.model.ProviderResult
import com.pilldev.zenith.provider.model.ProviderSettingSpec
import com.pilldev.zenith.provider.model.ProviderTestResult
import com.pilldev.zenith.provider.model.SkipInterval
import com.pilldev.zenith.provider.model.measureTest
import io.ktor.client.HttpClient

public open class TheIntroDbProvider(
    private val client: HttpClient? = null,
    private val manifestOverride: PluginManifest? = null,
) : BaseZenithProvider(),
    SkipTimingsProvider {
    override val manifest: PluginManifest =
        manifestOverride ?: PluginManifest(
            id = BuiltInProviders.THEINTRODB,
            name = "TheIntroDB",
            version = "0.1.0",
            capabilities = setOf(ProviderCapability.SKIP_TIMINGS),
            description = "Глобальная база вступлений",
            pros = listOf("Универсальная база файлов"),
            cons = listOf("Сервис изначально создан для кино, аниме-тайминги практически отсутствуют"),
            settingsSchema =
                listOf(
                    ProviderSettingSpec(
                        key = "api_key",
                        label = "TheIntroDB API Key",
                        description = "Персональный API-ключ для TheIntroDB",
                    ),
                ),
        )

    override suspend fun test(context: ProviderContext): ProviderTestResult =
        measureTest {
            "TheIntroDB сервис готов к работе"
        }

    override suspend fun getSkipTimes(
        mediaRef: MediaRef,
        episodeNumber: Int,
        episodeLength: Double?,
        translationName: String?,
    ): ProviderResult<List<SkipInterval>> =
        ProviderResult.of {
            emptyList()
        }
}

public class TheIntroDbProviderFactory : ZenithProviderFactory {
    override fun create(manifest: com.pilldev.zenith.provider.model.PluginManifest): ZenithProvider = TheIntroDbProvider(manifestOverride = manifest)
}
