import org.jetbrains.kotlin.gradle.ExperimentalWasmDsl

plugins {
    kotlin("multiplatform")
    id("org.jetbrains.compose")
    id("org.jetbrains.kotlin.plugin.compose")
}

compose.resources {
    publicResClass = true
    packageOfResClass = "com.lindstruct.foundry.designsystem.resources"
}

kotlin {
    jvm("desktop")
    @OptIn(ExperimentalWasmDsl::class)
    wasmJs {
        browser {
            testTask {
                useKarma {
                    useChromeHeadless()
                    useConfigDirectory(rootProject.file("app/karma.config.d"))
                }
            }
        }
        binaries.executable()
    }
    sourceSets {
        commonMain {
            kotlin.srcDir(layout.buildDirectory.dir("generated/brand"))
            dependencies {
                implementation(project(":core:model"))
                implementation(compose.runtime)
                implementation(compose.foundation)
                implementation("org.jetbrains.compose.material3:material3:1.13.0")
                implementation(compose.ui)
                implementation(compose.components.resources)
            }
        }
        commonTest.dependencies {
            implementation(kotlin("test"))
            implementation("org.jetbrains.kotlinx:kotlinx-serialization-json:1.13.0")
        }
        val desktopMain by getting {
            dependencies {
                implementation(compose.desktop.currentOs)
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

val generateBrand by tasks.registering(Exec::class) {
    workingDir(rootDir)
    commandLine("node", "scripts/generate-brand.mjs")
    inputs.files(
        rootProject.file("../brand/color-theme.css"),
        rootProject.file("scripts/generate-brand.mjs"),
    )
    outputs.file(layout.buildDirectory.file("generated/brand/com/lindstruct/foundry/designsystem/BrandTheme.kt"))
}

tasks.matching { it.name.startsWith("compileKotlin") }.configureEach {
    dependsOn(generateBrand)
}
