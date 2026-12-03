package com.pilldev.zenith.providers.builtin.provider

import com.pilldev.zenith.provider.model.MediaRef

public fun MediaRef.requireNumericId(): Int =
    id.value.toIntOrNull() ?: error("Media reference '${id.value}' has no numeric provider ID")

public fun MediaRef.primaryTitle(): String =
    title.ifBlank { alternateTitles.firstOrNull().orEmpty() }

public fun MediaRef.alternateTitle(): String? =
    alternateTitles.firstOrNull()
