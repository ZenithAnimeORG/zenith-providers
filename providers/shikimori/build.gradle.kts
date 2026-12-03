plugins {
    alias(libs.plugins.kotlin.jvm)
    alias(libs.plugins.kotlin.serialization)
    alias(libs.plugins.ksp)
    alias(libs.plugins.ktorfit)
}

dependencies {
    implementation(project(":providers:common"))
    testImplementation(libs.kotlin.test)
    testImplementation(libs.zenith.provider.sdk.testkit)
    testImplementation(libs.ktor.client.mock)
}
