package com.pilldev.zenith.providers.builtin.net

public object BuiltInSecrets {
    public val YUMMY_PUBLIC_TOKEN: String get() = System.getenv("YUMMY_PUBLIC_TOKEN").orEmpty()
    public val YUMMY_PRIVATE_TOKEN: String get() = System.getenv("YUMMY_PRIVATE_TOKEN").orEmpty()
    public val KODIK_TOKEN: String get() = System.getenv("KODIK_TOKEN").orEmpty()
    public val ANIME_SKIP_CLIENT_ID: String get() = System.getenv("ANIME_SKIP_CLIENT_ID").orEmpty()
}
