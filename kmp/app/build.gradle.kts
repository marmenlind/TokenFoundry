import org.jetbrains.compose.desktop.application.dsl.TargetFormat
import org.jetbrains.kotlin.gradle.ExperimentalWasmDsl

plugins {
    kotlin("multiplatform")
    kotlin("plugin.serialization")
    id("org.jetbrains.compose")
    id("org.jetbrains.kotlin.plugin.compose")
}

kotlin {
    jvm("desktop")
    @OptIn(ExperimentalWasmDsl::class)
    wasmJs {
        outputModuleName = "foundry"
        browser {
            testTask {
                useKarma {
                    useChromeHeadless()
                    useConfigDirectory(project.file("karma.config.d"))
                }
            }
            commonWebpackConfig {
                outputFileName = "foundry.js"
                devServer = (
                    devServer ?: org.jetbrains.kotlin.gradle.targets.js.webpack.KotlinWebpackConfig.DevServer()
                    ).apply {
                    port = 8081
                }
            }
        }
        binaries.executable()
    }
    sourceSets {
        commonMain.dependencies {
            implementation(project(":core:model"))
            implementation(project(":core:platform"))
            implementation(project(":core:engine"))
            implementation(project(":core:designsystem"))
            implementation(project(":feature:projects"))
            implementation(project(":feature:tokens"))
            implementation(project(":feature:variants"))
            implementation(project(":feature:workspace"))
            implementation(project(":feature:changes"))
            implementation(project(":feature:figma"))
            implementation(compose.runtime)
            implementation(compose.foundation)
            implementation("org.jetbrains.compose.material3:material3:1.13.0")
            implementation(compose.ui)
            implementation("org.jetbrains.kotlinx:kotlinx-serialization-json:1.13.0")
            implementation("org.jetbrains.kotlinx:kotlinx-coroutines-core:1.11.0")
        }
        commonTest.dependencies {
            implementation(project(":core:testing"))
            implementation(kotlin("test"))
            implementation("org.jetbrains.kotlinx:kotlinx-coroutines-test:1.11.0")
        }
        val desktopMain by getting {
            dependencies {
                implementation(compose.desktop.currentOs)
                implementation("org.jetbrains.kotlinx:kotlinx-coroutines-swing:1.11.0")
            }
        }
        val desktopTest by getting {
            dependencies {
                implementation(compose.desktop.uiTestJUnit4)
                implementation("junit:junit:4.13.2")
            }
        }
    }
}

compose.desktop {
    application {
        mainClass = "com.lindstruct.foundry.MainKt"
        nativeDistributions {
            providers.gradleProperty("foundry.packageOutput").orNull?.let { outputBaseDir.set(file(it)) }
            targetFormats(TargetFormat.Msi, TargetFormat.Dmg, TargetFormat.Deb)
            packageName = "TokenFoundry"
            packageVersion = providers.gradleProperty("foundry.version").orElse("0.1.0").get()
            description = "DTCG design token editor with Figma and GitHub sync"
            vendor = "Lindstruct"
            licenseFile.set(rootProject.file("../LICENSE"))
            modules(
                "java.net.http",
                "jdk.httpserver",
                "java.prefs",
                "jdk.accessibility",
                "jdk.unsupported",
                "java.management",
            )
            windows {
                upgradeUuid = "9a3c7e41-6b2d-4f88-a1e5-7c4d2b9e3f10"
                menuGroup = "TokenFoundry"
                perUserInstall = true
                shortcut = true
                dirChooser = true
                iconFile.set(project.file("src/desktopMain/resources/icons/icon.ico"))
            }
            macOS {
                bundleID = "com.lindstruct.foundry"
                iconFile.set(project.file("src/desktopMain/resources/icons/icon.icns"))
            }
            linux {
                iconFile.set(project.file("src/desktopMain/resources/icons/icon.png"))
            }
        }
    }
}
