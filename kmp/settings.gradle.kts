pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}

dependencyResolutionManagement {
    repositories {
        google()
        mavenCentral()
    }
}

rootProject.name = "token-foundry-kmp"
include(
    ":core:model",
    ":core:platform",
    ":core:engine",
    ":core:designsystem",
    ":core:testing",
    ":feature:projects",
    ":feature:tokens",
    ":feature:variants",
    ":feature:workspace",
    ":feature:changes",
    ":feature:figma",
    ":app",
)
